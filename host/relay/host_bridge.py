"""NOVA Host as an INTERNET receiver: connects OUT to your NOVA website, shows a code, and (after the owner approves)
executes the phone's input on this laptop through the same dispatcher as every other transport."""
import asyncio
import json
import secrets
import time

import websockets
from pydantic import ValidationError

from host.connection.manager import Connection
from host.security.sessions import Device
from host.server.relay_ws import FORWARD_DOWN, FORWARD_UP
from host.server.ws import dispatch
from shared.protocol.messages import client_adapter


def to_ws_url(base: str) -> str:
    base = base.strip().rstrip("/")
    return base.replace("https://", "wss://", 1).replace("http://", "ws://", 1) + "/relay/ws"


class RelayHostSocket:
    def __init__(self, bridge):
        self.bridge = bridge

    async def send_json(self, obj):
        if obj.get("type") in FORWARD_DOWN:
            await self.bridge.send(obj)

    async def close(self, code=1000):
        await self.bridge.detach()


class HostRelayBridge:
    def __init__(self, state, url: str):
        self.state, self.url = state, url
        self.ws_url = to_ws_url(url)
        self.code = self.secret = None
        self.status = "starting"
        self.tx_name = ""
        self.conn = None
        self.ws = None
        self._ask_task = None

    async def send(self, obj):
        if self.ws:
            try:
                await self.ws.send(json.dumps(obj, separators=(",", ":")))
            except Exception:  # noqa: BLE001
                pass

    # ---- lifecycle -------------------------------------------------------------------------------------------
    async def run(self):
        backoff = 1
        while True:
            try:
                await self._session()
                backoff = 1
            except asyncio.CancelledError:
                await self.detach()
                raise
            except Exception as e:  # noqa: BLE001
                self.status = f"offline ({type(e).__name__}) - retrying"
            await self.detach()
            await asyncio.sleep(backoff)
            backoff = min(30, backoff * 2)

    async def _session(self):
        async with websockets.connect(self.ws_url, max_size=65536, open_timeout=15) as ws:
            self.ws = ws
            await self.send({"type": "reclaim", "code": self.code, "secret": self.secret} if self.secret
                            else {"type": "create", "name": self.state.settings.host_name})
            ka = asyncio.create_task(self._keepalive())
            try:
                async for raw in ws:
                    await self._on(json.loads(raw))
            finally:
                ka.cancel()
                self.ws = None

    async def _keepalive(self):
        while True:
            await asyncio.sleep(15)
            await self.send({"type": "keepalive"})

    # ---- messages --------------------------------------------------------------------------------------------
    async def _on(self, m: dict):
        t = m.get("type")
        if t == "created":
            self.code, self.secret = m["code"], m["secret"]
            self.status = "waiting for a phone"
            if m.get("state") == "pending":
                self._ask(m.get("tx_name", "A phone"))
            elif m.get("state") == "active":
                self.attach(m.get("tx_name", "Phone"))
        elif t == "error":
            self.secret = None                       # room gone: next attempt creates a fresh code
            raise RuntimeError(m.get("message", "relay error"))
        elif t in ("expired", "ended"):
            self.code = self.secret = None
            await self.detach()
            raise RuntimeError("code expired" if t == "expired" else "session ended")
        elif t == "request":
            self._ask(m.get("name", "A phone"))
        elif t == "request_cancelled":
            if self._ask_task:
                self._ask_task.cancel()
        elif t in ("active", "peer_back"):
            self.attach(m.get("tx_name") or self.tx_name or "Phone")
            await self._offer_bluetooth()
        elif t == "peer_left":
            await self.detach()
            self.status = "phone disconnected"
        elif self.conn and t in FORWARD_UP:
            try:
                msg = client_adapter.validate_python(m)
            except ValidationError:
                return
            await dispatch(self.state, self.conn, msg)

    def _ask(self, name: str):
        self.tx_name = name
        self.status = f"{name} is asking to connect"
        if self._ask_task:
            self._ask_task.cancel()
        self._ask_task = asyncio.create_task(self._ask_owner(name))

    async def _ask_owner(self, name: str):
        ok = await self.state.request_approval(f"“{name}” wants to control this computer over the Internet.\nAllow?")
        await self.send({"type": "approve" if ok else "deny"})
        if not ok:
            self.status = "waiting for a phone"

    def attach(self, name: str):
        self.tx_name = name
        if self.conn:
            return
        now = time.time()
        dev = Device("net-" + secrets.token_hex(4), name, now, now + 86400, False, now, False)
        self.conn = self.state.connections.add(Connection(RelayHostSocket(self), dev, self.state.controller))
        self.status = f"controlled by {name}"

    async def detach(self):
        c, self.conn = self.conn, None
        if c:
            if c.macro_task and not c.macro_task.done():
                c.macro_task.cancel()
            self.state.controller.release_owner(c.id)       # never leave keys stuck
            self.state.connections.remove(c)

    async def _offer_bluetooth(self):
        offer = self.state.services.ble_offer() if self.state.services else None
        if offer:
            await self.send({"type": "transport_offer", **offer})
