import time
import pytest
from conftest import act, hdr, pair, wait_for, ws_session
from host.security.ratelimit import TokenBucket


def test_pairing_closed_until_owner_creates_code(env):
    r = env.remote.post("/api/pair", json={"code": "123456"})
    assert r.status_code == 403 and "closed" in r.json()["detail"]


def test_wrong_code_then_lockout_after_five(env):
    env.state.pairing.new_code()
    for _ in range(4):
        assert "Incorrect" in env.remote.post("/api/pair", json={"code": "000000x"}).json()["detail"]
    assert "Too many" in env.remote.post("/api/pair", json={"code": "000000x"}).json()["detail"]
    assert env.state.pairing.current()[0] is None  # code destroyed


def test_pairing_code_is_single_use_and_expires(env):
    code = env.state.pairing.new_code()
    assert env.remote.post("/api/pair", json={"code": code}).status_code == 200
    assert env.remote.post("/api/pair", json={"code": code}).status_code == 403
    env.state.pairing.new_code()
    env.state.pairing._expires = time.time() - 1
    assert "expired" in env.remote.post("/api/pair", json={"code": "1"}).json()["detail"]


def test_pair_rate_limit_per_ip(env):
    codes = [env.remote.post("/api/pair", json={"code": "1"}).status_code for _ in range(12)]
    assert 429 in codes


def test_rest_requires_valid_token(env, token):
    assert env.remote.get("/api/bootstrap").status_code == 401
    assert env.remote.get("/api/bootstrap", headers=hdr("nope")).status_code == 401
    assert env.remote.get("/api/bootstrap", headers=hdr(token)).status_code == 200


def test_token_is_stored_hashed(env, token):
    rows = env.state.db.run("SELECT token_hash FROM devices")
    assert token not in [r["token_hash"] for r in rows]


def test_ws_requires_auth_and_rejects_bad_first_message(env, token):
    with env.remote.websocket_connect("/ws") as ws:
        ws.send_json({"type": "auth", "token": "x" * 20})
        assert ws.receive_json()["code"] == "auth_failed"
    with env.remote.websocket_connect("/ws") as ws:
        ws.send_json({"type": "ping", "t": 1})
        assert ws.receive_json()["code"] == "auth_failed"


def test_session_expiry(env, token):
    env.state.db.run("UPDATE devices SET expires_at=?", (time.time() - 5,))
    assert env.remote.get("/api/bootstrap", headers=hdr(token)).status_code == 401


def test_revocation_blocks_rest_and_closes_socket(env, token):
    dev_id = env.remote.get("/api/bootstrap", headers=hdr(token)).json()["device"]["id"]
    with ws_session(env.remote, token) as ws:
        assert env.local.delete(f"/api/devices/{dev_id}", headers=hdr(pair(env.local, env.state, "Laptop"))).status_code == 200
        assert ws.receive_json()["type"] == "revoked"
    assert env.remote.get("/api/bootstrap", headers=hdr(token)).status_code == 401


def test_remote_cannot_revoke_others_or_change_settings(env, token):
    other = pair(env.remote, env.state, "Other")
    oid = env.remote.get("/api/bootstrap", headers=hdr(other)).json()["device"]["id"]
    assert env.remote.delete(f"/api/devices/{oid}", headers=hdr(token)).status_code == 403
    assert env.remote.put("/api/settings", json={"lan_only": False}, headers=hdr(token)).status_code == 403
    assert env.remote.post("/api/local/pairing").status_code == 403
    assert env.remote.post("/api/local-session", json={}).status_code == 403


def test_device_can_remove_itself(env, token):
    dev_id = env.remote.get("/api/bootstrap", headers=hdr(token)).json()["device"]["id"]
    assert env.remote.delete(f"/api/devices/{dev_id}", headers=hdr(token)).status_code == 200


def test_non_lan_clients_blocked(env):
    from fastapi.testclient import TestClient
    outsider = TestClient(env.app, client=("8.8.8.8", 4000))
    assert outsider.get("/api/status").status_code == 403


def test_bad_host_header_and_cross_origin_blocked(env, token):
    assert env.remote.get("/api/status", headers={"Host": "evil.example.com"}).status_code == 400
    r = env.remote.post("/api/pair", json={"code": "1"}, headers={"Origin": "http://evil.example.com"})
    assert r.status_code == 403


def test_security_headers(env):
    h = env.remote.get("/api/status").headers
    assert "script-src 'self'" in h["content-security-policy"] and h["x-content-type-options"] == "nosniff"


def test_arbitrary_commands_rejected(env, token):
    with ws_session(env.remote, token) as ws:
        for bad in ({"type": "shell", "command": "calc.exe"}, {"type": "script", "code": "1"},
                    {"type": "system", "command": "format c:"}, {"type": "app", "app_id": "../evil", "x": 1},
                    {"type": "key", "key": "nonsense"}):
            ws.send_json({"type": "action", "id": 5, "action": bad})
            m = ws.receive_json()
            assert m["type"] == "error" and m["code"] == "invalid_message", bad


def test_oversized_message_rejected(env, token):
    with ws_session(env.remote, token) as ws:
        ws.send_text("x" * 9000)
        assert ws.receive_json()["code"] == "too_large"


def test_token_bucket():
    b = TokenBucket(rate=1000, burst=3)
    assert [b.allow() for _ in range(4)] == [True, True, True, False]
    time.sleep(0.01)
    assert b.allow()


def test_event_flood_is_rate_limited(env, token):
    with ws_session(env.remote, token) as ws:
        for _ in range(60):
            ws.send_json({"type": "action", "id": 9, "action": {"type": "key", "key": "a"}})
        got_limit = False
        for _ in range(60):
            m = ws.receive_json()
            if m.get("code") == "rate_limited":
                got_limit = True
                break
        assert got_limit
