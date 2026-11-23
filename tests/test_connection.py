import time
from conftest import hdr, pair, wait_for, ws_session


def test_handshake_and_ping_pong(env, token):
    with env.remote.websocket_connect("/ws") as ws:
        ws.send_json({"type": "auth", "token": token})
        a = ws.receive_json()
        assert a["type"] == "authed" and a["device"]["name"] == "Pixel" and a["protocol"] == 2
        ws.send_json({"type": "ping", "t": 12.5, "rtt": 8.0})
        assert ws.receive_json() == {"type": "pong", "t": 12.5}


def test_dashboard_reports_measured_latency_only(env, token):
    h = hdr(token)
    with ws_session(env.remote, token) as ws:
        ws.send_json({"type": "ping", "t": 1})            # no rtt reported yet
        ws.receive_json()
        c = env.remote.get("/api/dashboard", headers=h).json()["connections"][0]
        assert c["latency"] is None                         # nothing fabricated
        for r in (10, 20, 30):
            ws.send_json({"type": "ping", "t": 1, "rtt": r}); ws.receive_json()
        ws.send_json({"type": "state", "profile_id": "coding", "page_id": "code"})
        ws.send_json({"type": "ping", "t": 2}); ws.receive_json()
        c = env.remote.get("/api/dashboard", headers=h).json()["connections"][0]
        assert c["latency"]["avg_ms"] == 20.0 and c["latency"]["samples"] == 3
        assert (c["profile_id"], c["page_id"], c["device_name"]) == ("coding", "code", "Pixel")


def test_disconnect_and_reconnect_with_same_token(env, token):
    h = hdr(token)
    with ws_session(env.remote, token):
        assert len(env.remote.get("/api/dashboard", headers=h).json()["connections"]) == 1
    assert wait_for(lambda: not env.state.connections.conns)
    with ws_session(env.remote, token) as ws:               # reconnect without re-pairing
        ws.send_json({"type": "ping", "t": 1}); assert ws.receive_json()["type"] == "pong"
    assert len(env.state.sessions.list()) == 1


def test_two_phones_at_once(env):
    t1, t2 = pair(env.remote, env.state, "A"), pair(env.remote, env.state, "B")
    with ws_session(env.remote, t1), ws_session(env.remote, t2):
        names = {c["device_name"] for c in env.state.connections.snapshot()}
        assert names == {"A", "B"}


def test_bootstrap_lists_transports_honestly(env, token):
    t = {x["id"]: x for x in env.remote.get("/api/bootstrap", headers=hdr(token)).json()["transports"]}
    assert t["lan"]["supported"] is True and t["bluetooth"]["supported"] is False


def test_device_list_shows_online_and_current(env, token):
    h = hdr(token)
    with ws_session(env.remote, token):
        d = env.remote.get("/api/devices", headers=h).json()["devices"][0]
        assert d["online"] and d["current"]


def test_local_session_for_owner_is_reused(env):
    a = env.local.post("/api/local-session", json={}).json()
    b = env.local.post("/api/local-session", json={"token": a["token"]}).json()
    assert a["token"] == b["token"] and a["device"]["is_local"]
    assert env.local.get("/api/whoami").json()["local"] and not env.remote.get("/api/whoami").json()["local"]


def test_whole_app_is_served(env):
    r = env.remote.get("/")
    assert r.status_code == 200 and "NOVA" in r.text
