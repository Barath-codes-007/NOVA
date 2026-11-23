"""NOVA Host as an Internet receiver, tested against a real running relay (the 'website')."""
import asyncio
import json
import socket
import threading
import time
import pytest
import uvicorn
import websockets
from host.bluetooth.peripheral import FakePeripheral
from host.input.backend import FakeBackend
from host.relay.host_bridge import HostRelayBridge
from host.server.app import create_app
from host.server.state import HostState
from shared.protocol.framing import Reassembler, encode


@pytest.fixture
def website(tmp_path):
    state = HostState(tmp_path / "web", demo=True)
    s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
    server = uvicorn.Server(uvicorn.Config(create_app(state), host="127.0.0.1", port=port, log_level="error"))
    t = threading.Thread(target=server.run, daemon=True); t.start()
    while not server.started:
        time.sleep(0.02)
    yield f"http://127.0.0.1:{port}"
    server.should_exit = True; t.join(5)


async def until(cond, timeout=5):
    end = time.time() + timeout
    while time.time() < end:
        if cond():
            return True
        await asyncio.sleep(0.02)
    raise AssertionError("timed out")


def make_host(tmp_path, url, approve=True):
    backend = FakeBackend()
    state = HostState(tmp_path / "host", backend)
    asked = []

    async def approver(text):
        asked.append(text)
        return approve
    state.request_approval = approver
    return state, backend, HostRelayBridge(state, url), asked


def ws_url(url): return url.replace("http", "ws") + "/relay/ws"


def test_phone_controls_the_real_host_through_the_website(tmp_path, website):
    async def go():
        state, backend, bridge, asked = make_host(tmp_path, website)
        task = asyncio.create_task(bridge.run())
        await until(lambda: bridge.code)
        async with websockets.connect(ws_url(website)) as ph:
            await ph.send(json.dumps({"type": "join", "code": bridge.code, "name": "Pixel"}))
            assert json.loads(await ph.recv())["type"] == "waiting"
            assert json.loads(await ph.recv())["type"] == "approved"
            assert "Pixel" in asked[0]                                       # the owner is told WHO asks
            await ph.send(json.dumps({"type": "action", "id": 5, "action": {"type": "combo", "keys": ["ctrl", "c"]}}))
            assert json.loads(await ph.recv()) == {"type": "result", "id": 5, "ok": True}
            assert backend.events[:2] == [("key_down", "ctrl"), ("key_down", "c")]
            await ph.send(json.dumps({"type": "ping", "t": 3.0}))
            assert json.loads(await ph.recv()) == {"type": "pong", "t": 3.0}
            await ph.send(json.dumps({"type": "key_down", "key": "shift"}))
            await until(lambda: state.controller.held_keys)
        await until(lambda: not state.controller.held_keys and not state.connections.conns)   # phone left: keys released
        task.cancel()
    asyncio.run(go())


def test_owner_can_deny(tmp_path, website):
    async def go():
        state, backend, bridge, asked = make_host(tmp_path, website, approve=False)
        task = asyncio.create_task(bridge.run())
        await until(lambda: bridge.code)
        async with websockets.connect(ws_url(website)) as ph:
            await ph.send(json.dumps({"type": "join", "code": bridge.code, "name": "Stranger"}))
            assert json.loads(await ph.recv())["type"] == "waiting"
            assert json.loads(await ph.recv())["type"] == "denied"
        assert backend.events == []
        task.cancel()
    asyncio.run(go())


def test_host_permissions_and_pause_apply_over_internet(tmp_path, website):
    async def go():
        state, backend, bridge, _ = make_host(tmp_path, website)
        state.update_settings({"permissions": {**state.settings.permissions.model_dump(), "text": False}})
        task = asyncio.create_task(bridge.run())
        await until(lambda: bridge.code)
        async with websockets.connect(ws_url(website)) as ph:
            await ph.send(json.dumps({"type": "join", "code": bridge.code, "name": "P"}))
            await ph.recv(); await ph.recv()
            await ph.send(json.dumps({"type": "action", "id": 1, "action": {"type": "text", "text": "hi"}}))
            assert json.loads(await ph.recv())["code"] == "permission_denied"
            state.input_enabled = False
            await ph.send(json.dumps({"type": "action", "id": 2, "action": {"type": "key", "key": "a"}}))
            assert json.loads(await ph.recv())["code"] == "input_paused"
        assert backend.events == []
        task.cancel()
    asyncio.run(go())


def test_internet_session_offers_a_bluetooth_upgrade_ticket(tmp_path, website):
    async def go():
        state, backend, bridge, _ = make_host(tmp_path, website)
        state.services.peripheral_factory = FakePeripheral
        state.settings = state.settings.model_copy(update={"bluetooth_enabled": True})
        await state.services.apply()
        assert state.services.status()["bluetooth"]["running"]
        task = asyncio.create_task(bridge.run())
        await until(lambda: bridge.code)
        async with websockets.connect(ws_url(website)) as ph:
            await ph.send(json.dumps({"type": "join", "code": bridge.code, "name": "P"}))
            await ph.recv(); await ph.recv()
            offer = json.loads(await ph.recv())
            assert offer["type"] == "transport_offer" and len(offer["ticket"]) == 9
        # the ticket pairs a Bluetooth link without typing anything
        per = state.services.ble.peripheral
        r = Reassembler()
        for pkt in encode(json.dumps({"type": "pair", "code": offer["ticket"], "name": "P"}).encode()):
            await per.central_write("AA", pkt)
        data = None
        for pkt in per.sent["AA"]:
            data = r.feed(pkt) or data
        reply = json.loads(data)
        assert reply["type"] == "authed" and reply["transport"] == "bluetooth"
        task.cancel(); await state.services.stop()
    asyncio.run(go())


def test_services_follow_settings_and_report_honestly(tmp_path):
    async def go():
        state = HostState(tmp_path, FakeBackend())
        await state.services.apply()
        st = state.services.status()
        assert st["bluetooth"]["running"] is False and st["internet"]["running"] is False
        state.settings = state.settings.model_copy(update={"bluetooth_enabled": True})
        await state.services.apply()                              # Linux: no Windows Bluetooth -> says why, doesn't pretend
        st = state.services.status()["bluetooth"]
        assert st["running"] is False and "Windows" in st["note"] and st["supported"] is False
        state.services.peripheral_factory = FakePeripheral
        await state.services.apply()
        assert state.services.status()["bluetooth"]["running"] is True
        state.settings = state.settings.model_copy(update={"bluetooth_enabled": False})
        await state.services.apply()
        assert state.services.status()["bluetooth"]["running"] is False
    asyncio.run(go())


def test_settings_validation_and_transport_endpoint(env, token):
    from conftest import hdr
    local = env.local.post("/api/local-session", json={}).json()["token"]
    assert env.local.put("/api/settings", json={"internet_url": "ftp://x"}, headers=hdr(local)).status_code == 422
    ok = env.local.put("/api/settings", json={"internet_url": "https://nova.onrender.com/", "internet_enabled": False}, headers=hdr(local))
    assert ok.status_code == 200 and ok.json()["internet_url"] == "https://nova.onrender.com"
    t = env.remote.get("/api/transports", headers=hdr(token)).json()
    assert {x["id"] for x in t["transports"]} == {"lan", "bluetooth", "internet"}
    assert t["bluetooth"]["supported"] is False and t["internet"]["running"] is False
