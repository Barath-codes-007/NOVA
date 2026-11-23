import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
from conftest import hdr
from host.input.backend import DemoBackend
from host.server.app import create_app
from host.server.state import HostState


def online(tmp_path, ip="203.0.113.9"):
    state = HostState(tmp_path, demo=True)
    return state, TestClient(create_app(state), client=(ip, 5000), base_url="https://nova-demo.onrender.com")


def test_online_mode_is_open_to_the_internet_but_not_to_owner_powers(tmp_path):
    state, c = online(tmp_path)
    assert isinstance(state.backend, DemoBackend) and state.settings.lan_only is False
    assert c.get("/api/whoami").json() == {"local": False, "demo": True}
    tok = c.post("/api/demo-session").json()["token"]
    assert c.get("/api/bootstrap", headers=hdr(tok)).json()["demo"] is True
    assert c.put("/api/settings", json={"lan_only": True}, headers=hdr(tok)).status_code == 403
    assert c.post("/api/local/pairing").status_code == 403
    assert c.post("/api/local-session", json={}).status_code == 403


def test_direct_host_control_is_disabled_online(tmp_path):
    state, c = online(tmp_path)
    tok = c.post("/api/demo-session").json()["token"]
    with pytest.raises(WebSocketDisconnect):
        with c.websocket_connect("/ws") as ws:
            ws.send_json({"type": "auth", "token": tok})
    assert list(state.backend.events) == []


def test_visitors_have_private_profiles_and_see_only_themselves(tmp_path):
    state, c = online(tmp_path)
    a, b = (c.post("/api/demo-session").json()["token"] for _ in range(2))
    p = c.get("/api/profiles/general", headers=hdr(a)).json()
    p["pages"][5]["buttons"].append({"id": "x", "label": "A only", "x": 0, "y": 0, "action": None})
    assert c.put("/api/profiles/general", json=p, headers=hdr(a)).status_code == 200
    assert c.get("/api/profiles/general", headers=hdr(b)).json()["pages"][5]["buttons"] == []
    assert len(c.get("/api/devices", headers=hdr(a)).json()["devices"]) == 1
    assert c.get("/api/bootstrap", headers=hdr(a)).json()["apps"] == []        # a web page can't launch programs


def test_normal_mode_has_no_online_endpoints(env):
    assert env.remote.post("/api/demo-session").status_code == 404
    assert env.remote.get("/api/whoami").json()["demo"] is False
    with pytest.raises(WebSocketDisconnect):
        with env.remote.websocket_connect("/relay/ws"):
            pass
