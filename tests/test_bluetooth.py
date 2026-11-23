import asyncio
import json
import time
import pytest
from host.bluetooth.bridge import BleBridge
from host.bluetooth.peripheral import FakePeripheral
from host.input.backend import FakeBackend
from host.server.state import HostState
from shared.protocol.framing import FramingError, Reassembler, encode


def run(coro):
    return asyncio.run(coro)


# ---- framing (same vectors are checked in the JS tests) ------------------------------------------------------
def test_framing_vectors():
    assert encode(b'{"a":1}') == [b"\x00" + b'{"a":1}']
    assert encode(b"abcdefghij", chunk=4) == [b"\x01abcd", b"\x02efgh", b"\x03ij"]


def test_framing_roundtrip_and_errors():
    big = json.dumps({"type": "macro_run", "x": "é" * 900}).encode()
    r, out = Reassembler(), None
    for p in encode(big):
        out = r.feed(p)
    assert out == big
    with pytest.raises(FramingError):
        Reassembler().feed(b"\x02orphan")
    with pytest.raises(FramingError):
        Reassembler().feed(b"\x09junk")
    with pytest.raises(FramingError):
        encode(b"x" * 9000)


# ---- bridge ----------------------------------------------------------------------------------------------------
class Phone:
    def __init__(self, per, cid="AA:BB"):
        self.per, self.cid, self.r = per, cid, Reassembler()
        self.cursor = 0

    async def connect(self):
        await self.per.central_connect(self.cid)

    async def send(self, obj):
        for pkt in encode(json.dumps(obj).encode()):
            await self.per.central_write(self.cid, pkt)

    def received(self):
        out = []
        for pkt in self.per.sent.get(self.cid, [])[self.cursor:]:
            m = self.r.feed(pkt)
            if m is not None:
                out.append(json.loads(m))
        self.cursor = len(self.per.sent.get(self.cid, []))
        return out


def setup(tmp_path):
    backend = FakeBackend()
    state = HostState(tmp_path, backend)
    per = FakePeripheral()
    return state, backend, per, BleBridge(state, per)


def test_pair_with_code_then_reconnect_with_token(tmp_path):
    async def go():
        state, backend, per, bridge = setup(tmp_path)
        await bridge.start()
        code = state.pairing.new_code()
        p = Phone(per); await p.connect()
        await p.send({"type": "pair", "code": code[:4] + "-" + code[4:].lower(), "name": "Pixel"})
        a = p.received()[0]
        assert a["type"] == "authed" and a["transport"] == "bluetooth" and a["device"]["name"] == "Pixel" and len(a["token"]) > 20
        await p.send({"type": "action", "id": 1, "action": {"type": "key", "key": "a"}})
        assert p.received() == [{"type": "result", "id": 1, "ok": True}]
        assert backend.events == [("key_down", "a"), ("key_up", "a")]
        await per.central_disconnect(p.cid)
        p2 = Phone(per, "CC:DD"); await p2.connect()
        await p2.send({"type": "auth", "token": a["token"]})
        m = p2.received()[0]
        assert m["type"] == "authed" and "token" not in m          # token is only issued when newly paired
        await bridge.stop()
    run(go())


def test_wrong_code_ticket_and_single_use(tmp_path):
    async def go():
        state, backend, per, bridge = setup(tmp_path)
        await bridge.start()
        state.pairing.new_code()
        p = Phone(per); await p.connect()
        await p.send({"type": "pair", "code": "ZZZZZZZZ"})
        assert p.received()[0]["code"] == "auth_failed"
        ticket = bridge.issue_ticket()
        await p.send({"type": "pair", "code": ticket, "name": "Via ticket"})
        assert p.received()[0]["type"] == "authed"
        p2 = Phone(per, "EE:FF"); await p2.connect()
        await p2.send({"type": "pair", "code": ticket})              # tickets are single use
        assert p2.received()[0]["code"] == "auth_failed"
        await bridge.stop()
    run(go())


def test_nothing_runs_before_auth_and_bad_token_rejected(tmp_path):
    async def go():
        state, backend, per, bridge = setup(tmp_path)
        await bridge.start()
        p = Phone(per); await p.connect()
        await p.send({"type": "action", "id": 1, "action": {"type": "key", "key": "a"}})
        assert p.received()[0]["code"] == "auth_required"
        await p.send({"type": "auth", "token": "x" * 30})
        assert p.received()[0]["code"] == "auth_failed"
        assert backend.events == []
        await bridge.stop()
    run(go())


def test_pairing_attempts_are_rate_limited(tmp_path):
    async def go():
        state, backend, per, bridge = setup(tmp_path)
        await bridge.start()
        p = Phone(per); await p.connect()
        for _ in range(12):
            await p.send({"type": "pair", "code": "ZZZZZZZZ"})
        assert "rate_limited" in [m["code"] for m in p.received()]
        await bridge.stop()
    run(go())


def test_large_messages_are_chunked_both_ways(tmp_path):
    async def go():
        state, backend, per, bridge = setup(tmp_path)
        await bridge.start()
        code = state.pairing.new_code()
        p = Phone(per); await p.connect()
        await p.send({"type": "pair", "code": code}); p.received()
        macro = {"id": "m", "name": "M", "steps": [{"type": "text", "text": "x" * 400}, {"type": "key", "key": "a"}]}
        await p.send({"type": "macro_run", "macro": macro})
        await asyncio.sleep(0.2)
        msgs = p.received()
        assert msgs[-1]["state"] == "done" and ("text", "x" * 400) in backend.events
        assert any(len(pkt) <= 101 for pkt in per.sent[p.cid])        # notifications really are small packets
        await bridge.stop()
    run(go())


def test_keys_released_when_phone_disconnects_or_goes_silent(tmp_path):
    async def go():
        state, backend, per, bridge = setup(tmp_path)
        await bridge.start()
        code = state.pairing.new_code()
        p = Phone(per); await p.connect()
        await p.send({"type": "pair", "code": code}); p.received()
        await p.send({"type": "key_down", "key": "shift"})
        await p.send({"type": "tp_click", "button": "left", "kind": "down"})
        assert state.controller.held_keys and state.controller.held_buttons
        await per.central_disconnect(p.cid)
        assert not state.controller.held_keys and not state.controller.held_buttons and not state.connections.conns
        # silent phone (out of range): the watchdog drops it and releases keys
        p2 = Phone(per, "11:22"); await p2.connect()
        await p2.send({"type": "pair", "code": state.pairing.new_code()}); p2.received()
        await p2.send({"type": "key_down", "key": "ctrl"})
        bridge.clients["11:22"].last = time.time() - 60
        await bridge.sweep()
        assert not state.controller.held_keys and "11:22" not in bridge.clients
        await bridge.stop()
    run(go())


def test_revoked_device_is_dropped(tmp_path):
    async def go():
        state, backend, per, bridge = setup(tmp_path)
        await bridge.start()
        code = state.pairing.new_code()
        p = Phone(per); await p.connect()
        await p.send({"type": "pair", "code": code}); a = p.received()[0]
        state.sessions.revoke(a["device"]["id"])
        bridge.clients[p.cid].checked = 0
        await bridge.sweep()
        assert p.received()[0]["type"] == "revoked" and not state.connections.conns
        await bridge.stop()
    run(go())


def test_trackpad_and_validation_over_bluetooth(tmp_path):
    async def go():
        state, backend, per, bridge = setup(tmp_path)
        await bridge.start()
        p = Phone(per); await p.connect()
        await p.send({"type": "pair", "code": state.pairing.new_code()}); p.received()
        await p.send({"type": "tp_config", "settings": {"acceleration": False, "cursor_speed": 2.0}})
        await p.send({"type": "tp_move", "dx": 3, "dy": 1})
        await p.send({"type": "action", "id": 2, "action": {"type": "shell", "command": "calc"}})
        assert ("move", 6, 2) in backend.events
        assert p.received()[-1]["code"] == "invalid_message"
        await bridge.stop()
    run(go())
