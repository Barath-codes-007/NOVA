import json
import time
import pytest
from fastapi.testclient import TestClient
from host.relay.hub import ALPHABET, normalize, display
from host.server.app import create_app
from host.server.state import HostState


_OPEN = []


@pytest.fixture
def rel(tmp_path):
    state = HostState(tmp_path, demo=True)
    # ONE context-managed client: all sockets share a single event loop, like the real server.
    with TestClient(create_app(state), client=("203.0.113.9", 5000), base_url="https://nova.onrender.com") as shared:
        yield state, (lambda ip="203.0.113.9": shared)
        for ws in _OPEN:
            try:
                ws.__exit__(None, None, None)
            except Exception:
                pass
        _OPEN.clear()


def receiver(c):
    ws = c.websocket_connect("/relay/ws").__enter__(); _OPEN.append(ws)
    ws.send_json({"type": "create", "name": "Office PC"})
    return ws, ws.receive_json()


def phone(c, code, name="Pixel", **kw):
    ws = c.websocket_connect("/relay/ws").__enter__(); _OPEN.append(ws)
    ws.send_json({"type": "join", "code": code, "name": name, **kw})
    return ws


def connect(c):
    rx, made = receiver(c)
    tx = phone(c, made["code"])
    assert tx.receive_json()["type"] == "waiting"
    assert rx.receive_json() == {"type": "request", "name": "Pixel"}
    rx.send_json({"type": "approve"})
    appr = tx.receive_json()
    assert appr["type"] == "approved" and appr["receiver_name"] == "Office PC"
    assert rx.receive_json()["type"] == "active"
    return rx, tx, made, appr


def test_code_format_is_readable_and_long(rel):
    state, mk = rel
    rx, made = receiver(mk())
    raw = normalize(made["code"])
    assert made["type"] == "created" and len(raw) == 8 and set(raw) <= set(ALPHABET) and made["code"] == display(raw)
    assert normalize(made["code"].lower() + " ") == raw        # typing in lower case / with spaces works


def test_pairing_requires_receiver_approval(rel):
    state, mk = rel
    rx, made = receiver(mk())
    tx = phone(mk("198.51.100.4"), made["code"])
    assert tx.receive_json()["type"] == "waiting"
    tx.send_json({"type": "tp_move", "dx": 5, "dy": 5})                       # not approved yet
    assert tx.receive_json()["code"] == "not_ready"
    assert rx.receive_json()["type"] == "request"


def test_deny_blocks_the_phone(rel):
    state, mk = rel
    rx, made = receiver(mk()); tx = phone(mk(), made["code"])
    tx.receive_json(); rx.receive_json()
    rx.send_json({"type": "deny"})
    assert tx.receive_json()["type"] == "denied"
    tx2 = phone(mk(), made["code"])                                              # room is free again
    assert tx2.receive_json()["type"] == "waiting"


def test_bad_code_and_rate_limit(rel):
    state, mk = rel
    c = mk()
    msgs = []
    for _ in range(12):
        ws = phone(c, "AAAAAAAA")
        msgs.append(ws.receive_json()["code"])
    assert msgs[0] == "bad_code" and "rate_limited" in msgs


def test_input_is_validated_and_forwarded_to_receiver(rel):
    state, mk = rel
    rx, tx, made, _ = connect(mk())
    tx.send_json({"type": "tp_move", "dx": 4.5, "dy": -2})
    assert rx.receive_json()["dx"] == 4.5
    tx.send_json({"type": "action", "id": 3, "action": {"type": "key", "key": "A"}})
    got = rx.receive_json()
    assert got["type"] == "action" and got["action"]["key"] == "a" and got["id"] == 3     # normalised
    tx.send_json({"type": "action", "id": 4, "action": {"type": "shell", "command": "calc"}})
    assert tx.receive_json()["code"] == "invalid_message"
    tx.send_json({"type": "tp_move", "dx": 99999, "dy": 0})
    assert tx.receive_json()["code"] == "invalid_message"


def test_receiver_replies_reach_the_phone_and_unknown_types_do_not(rel):
    state, mk = rel
    rx, tx, *_ = connect(mk())
    rx.send_json({"type": "result", "id": 3, "ok": True})
    assert tx.receive_json() == {"type": "result", "id": 3, "ok": True}
    rx.send_json({"type": "authed", "evil": 1})                                   # not in the allow-list
    rx.send_json({"type": "pong", "t": 5})
    assert tx.receive_json() == {"type": "pong", "t": 5}


def test_ping_roundtrip_is_end_to_end(rel):
    state, mk = rel
    rx, tx, *_ = connect(mk())
    tx.send_json({"type": "ping", "t": 11.0})
    assert rx.receive_json()["type"] == "ping"
    rx.send_json({"type": "pong", "t": 11.0})
    assert tx.receive_json() == {"type": "pong", "t": 11.0}


def test_second_phone_cannot_take_an_active_room(rel):
    state, mk = rel
    rx, tx, made, _ = connect(mk())
    other = phone(mk(), made["code"], "Intruder")
    assert other.receive_json()["code"] == "busy"


def test_phone_can_resume_with_secret_but_not_without(rel):
    state, mk = rel
    rx, tx, made, appr = connect(mk())
    tx.close()
    assert rx.receive_json()["type"] == "peer_left"
    assert phone(mk(), made["code"], "Thief").receive_json()["code"] == "busy"
    back = phone(mk(), made["code"], resume=appr["resume"])
    assert back.receive_json()["type"] == "approved"
    assert rx.receive_json()["type"] == "peer_back"
    back.send_json({"type": "tp_click", "button": "left", "kind": "click"})
    assert rx.receive_json()["type"] == "tp_click"


def test_receiver_can_end_the_session(rel):
    state, mk = rel
    rx, tx, made, _ = connect(mk())
    rx.send_json({"type": "end"})
    assert tx.receive_json()["type"] == "ended"
    assert phone(mk(), made["code"]).receive_json()["code"] == "bad_code"


def test_receiver_reclaims_after_reload(rel):
    state, mk = rel
    rx, tx, made, _ = connect(mk())
    rx.close()
    assert tx.receive_json()["type"] == "peer_left"
    rx2 = mk().websocket_connect("/relay/ws").__enter__(); _OPEN.append(rx2)
    rx2.send_json({"type": "reclaim", "code": made["code"], "secret": made["secret"]})
    assert rx2.receive_json()["state"] == "active"
    assert tx.receive_json()["type"] == "peer_back"
    bad = mk().websocket_connect("/relay/ws").__enter__(); _OPEN.append(bad)
    bad.send_json({"type": "reclaim", "code": made["code"], "secret": "wrong"})
    assert bad.receive_json()["code"] == "gone"


def test_unclaimed_rooms_expire(rel):
    state, mk = rel
    rx, made = receiver(mk())
    room = state.hub.get(made["code"])
    room.receiver = None
    room.created -= 700; room.last -= 700
    state.hub.purge()
    assert state.hub.get(made["code"]) is None


def test_event_flood_is_rate_limited(rel):
    state, mk = rel
    rx, tx, *_ = connect(mk())
    for _ in range(300):
        tx.send_json({"type": "action", "id": 1, "action": {"type": "key", "key": "a"}})
    assert tx.receive_json()["code"] == "rate_limited"


def test_create_rate_limited_per_ip(rel):
    state, mk = rel
    c = mk()
    codes = []
    for _ in range(9):
        ws = c.websocket_connect("/relay/ws").__enter__(); _OPEN.append(ws)
        ws.send_json({"type": "create"})
        codes.append(ws.receive_json().get("code"))
    assert "rate_limited" in codes


def test_visitors_cannot_use_relay_unless_online(tmp_path):
    from conftest import FakeBackend
    state = HostState(tmp_path, FakeBackend(), extra_hosts=["testserver"])
    c = TestClient(create_app(state), client=("127.0.0.1", 1))
    with pytest.raises(Exception):
        with c.websocket_connect("/relay/ws"):
            pass
