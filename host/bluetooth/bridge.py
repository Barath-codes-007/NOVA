"""Bluetooth bridge: frames <-> JSON, pairing/auth, and the SAME dispatcher the WebSocket path uses."""
import asyncio
import json
import time
from pydantic import ValidationError
from host.bluetooth.peripheral import BlePeripheral
from host.connection.manager import Connection
from host.profiles.store import first_error
from host.relay.hub import display, new_code, normalize
from host.security.ratelimit import RateLimiter
from host.server.rest import PAIR_FAIL
from host.server.ws import dispatch
from shared.protocol.framing import FramingError, Reassembler, encode
from shared.protocol.messages import PROTOCOL_VERSION, client_adapter

IDLE_TIMEOUT = 15
TICKET_TTL = 600
MAX_MESSAGE = 8192


class _Client:
    def __init__(self, cid):
        self.id, self.reasm, self.device, self.conn = cid, Reassembler(), None, None
        self.last = time.time()
        self.checked = time.time()


class BleSocket:
    """Looks like a WebSocket to Connection/dispatch, but writes notifications."""
    def __init__(self, bridge, cid):
        self.bridge, self.cid = bridge, cid

    async def send_json(self, obj):
        await self.bridge.send(self.cid, obj)

    async def close(self, code=1000):
        await self.bridge.drop(self.cid)


class BleBridge:
    def __init__(self, state, peripheral: BlePeripheral):
        self.state, self.peripheral = state, peripheral
        self.clients: dict[str, _Client] = {}
        self.tickets: dict[str, float] = {}
        self.limiter = RateLimiter(rate=0.5, burst=8)      # pairing attempts per central
        self._lock = asyncio.Lock()
        self._wd = None

    # ---- lifecycle -----------------------------------------------------------------------------------------
    async def start(self):
        await self.peripheral.start(self.on_write, self.on_state)
        self._wd = asyncio.create_task(self._watchdog())

    async def stop(self):
        if self._wd:
            self._wd.cancel()
        for cid in list(self.clients):
            await self.drop(cid)
        await self.peripheral.stop()

    def status(self) -> dict:
        return {"state": self.peripheral.state, "backend": self.peripheral.name,
                "connected": [c.device.name for c in self.clients.values() if c.device]}

    # ---- one-time tickets: lets an already-approved Internet session offer a Bluetooth upgrade --------------
    def issue_ticket(self) -> str:
        now = time.time()
        self.tickets = {k: v for k, v in self.tickets.items() if v > now}
        code = new_code()
        self.tickets[code] = now + TICKET_TTL
        return display(code)

    def _use_ticket(self, code: str) -> bool:
        exp = self.tickets.pop(normalize(code), 0)
        return exp > time.time()

    # ---- peripheral callbacks ------------------------------------------------------------------------------
    async def on_state(self, cid, connected):
        if not connected:
            await self.drop(cid)

    async def on_write(self, cid, packet: bytes):
        c = self.clients.setdefault(cid, _Client(cid))
        c.last = time.time()
        try:
            data = c.reasm.feed(packet)
        except FramingError:
            return
        if data is None:
            return
        try:
            raw = data.decode("utf-8")
            obj = json.loads(raw)
            if not isinstance(obj, dict):
                raise ValueError
        except ValueError:
            await self.send(cid, {"type": "error", "code": "invalid_message", "message": "Invalid message"})
            return
        if c.device is None:
            await self._authenticate(c, obj)
            return
        try:
            msg = client_adapter.validate_python(obj)
        except ValidationError as e:
            await self.send(cid, {"type": "error", "code": "invalid_message", "message": f"Invalid message: {first_error(e)}"[:200]})
            return
        await dispatch(self.state, c.conn, msg)

    # ---- auth ----------------------------------------------------------------------------------------------
    async def _authenticate(self, c: _Client, m: dict):
        s, t = self.state, m.get("type")
        dev, token = None, None
        if t == "pair":
            if not self.limiter.allow(c.id):
                return await self._fail(c, "rate_limited", "Too many attempts. Wait a moment.")
            code = str(m.get("code", ""))
            if self._use_ticket(code):
                ok, why = True, "ok"
            else:
                ok, why = s.pairing.verify(code)
            if not ok:
                return await self._fail(c, "auth_failed", PAIR_FAIL[why])
            dev, token = s.sessions.create(str(m.get("name") or "Phone"))
        elif t == "auth":
            dev = s.sessions.verify(str(m.get("token") or ""))
            if not dev:
                return await self._fail(c, "auth_failed", "Session expired or invalid. Pair this device again.")
        else:
            return await self._fail(c, "auth_required", "Pair or authenticate first.")
        c.device = dev
        c.conn = s.connections.add(Connection(BleSocket(self, c.id), dev, s.controller))
        reply = {"type": "authed", "device": dev.public(), "host": s.settings.host_name, "protocol": PROTOCOL_VERSION,
                 "input_enabled": s.input_enabled, "transport": "bluetooth"}
        if token:
            reply["token"] = token                      # only when newly paired
        await self.send(c.id, reply)

    async def _fail(self, c, code, msg):
        await self.send(c.id, {"type": "error", "code": code, "message": msg})

    # ---- output --------------------------------------------------------------------------------------------
    async def send(self, cid, obj):
        data = json.dumps(obj, separators=(",", ":")).encode()
        async with self._lock:                           # notifications must not interleave
            for pkt in encode(data):
                try:
                    await self.peripheral.notify(cid, pkt)
                except Exception:  # noqa: BLE001 - phone went away mid-message
                    return

    # ---- cleanup / safety ----------------------------------------------------------------------------------
    async def drop(self, cid):
        c = self.clients.pop(cid, None)
        if not c or not c.conn:
            return
        if c.conn.macro_task and not c.conn.macro_task.done():
            c.conn.macro_task.cancel()
        self.state.controller.release_owner(c.conn.id)   # never leave keys stuck
        self.state.connections.remove(c.conn)

    async def sweep(self):
        now = time.time()
        for cid, c in list(self.clients.items()):
            if c.device is None and now - c.last > IDLE_TIMEOUT:
                self.clients.pop(cid, None)
            elif c.device is not None:
                if now - c.last > IDLE_TIMEOUT:
                    await self.drop(cid)                 # phones ping every 3 s; silence = gone
                elif now - c.checked > 30:
                    c.checked = now
                    if not self.state.sessions.verify_id(c.device.id):
                        await self.send(cid, {"type": "revoked", "message": "This device was removed."})
                        await self.drop(cid)

    async def _watchdog(self):
        while True:
            await asyncio.sleep(2)
            try:
                await self.sweep()
            except Exception:  # noqa: BLE001
                pass
