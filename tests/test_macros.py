import pytest
from pydantic import ValidationError
from conftest import act, hdr, wait_for, ws_session
from shared.schemas.actions import Macro


def collect(ws, until="done"):
    msgs = []
    while True:
        m = ws.receive_json()
        msgs.append(m)
        if m["type"] == "macro_status" and m["state"] in ("done", "error", "cancelled"):
            return msgs


def test_macro_validation_limits():
    ok = {"id": "m", "name": "M", "steps": [{"type": "key", "key": "a"}, {"type": "delay", "ms": 100}]}
    assert Macro.model_validate(ok)
    with pytest.raises(ValidationError):
        Macro.model_validate({**ok, "steps": [{"type": "key", "key": "a"}] * 51})
    with pytest.raises(ValidationError):
        Macro.model_validate({**ok, "steps": [{"type": "delay", "ms": 5000}] * 7})
    with pytest.raises(ValidationError):
        Macro.model_validate({**ok, "steps": [{"type": "delay", "ms": 5}]})
    with pytest.raises(ValidationError):   # no recursion
        Macro.model_validate({**ok, "steps": [{"type": "macro", "macro_id": "m"}]})
    with pytest.raises(ValidationError):   # no shell steps
        Macro.model_validate({**ok, "steps": [{"type": "shell", "cmd": "calc"}]})


def test_validate_endpoint(env, token):
    h = hdr(token)
    assert env.remote.post("/api/macros/validate", json={"id": "m", "name": "M", "steps": []}, headers=h).json()["valid"]
    bad = env.remote.post("/api/macros/validate", json={"id": "m", "name": "M", "steps": [{"type": "key", "key": "zzz"}]}, headers=h).json()
    assert bad["valid"] is False and "Unknown key" in bad["error"]


def test_inline_macro_runs_in_order_with_status(env, token):
    macro = {"id": "t", "name": "T", "steps": [{"type": "key", "key": "a"}, {"type": "delay", "ms": 20},
                                                  {"type": "text", "text": "hi"}, {"type": "page", "target": "media"}]}
    with ws_session(env.remote, token) as ws:
        ws.send_json({"type": "macro_run", "macro": macro})
        msgs = collect(ws)
    states = [(m["state"], m["step"]) for m in msgs if m["type"] == "macro_status"]
    assert states[0] == ("running", 0) and states[-1] == ("done", 4)
    assert {"type": "navigate", "target": "media"} in msgs
    assert env.backend.events == [("key_down", "a"), ("key_up", "a"), ("text", "hi")]


def test_saved_macro_assigned_to_button_runs(env, token):
    h = hdr(token)
    p = env.remote.get("/api/profiles/general", headers=h).json()
    p["macros"].append({"id": "copy2", "name": "Copy twice", "steps": [{"type": "combo", "keys": ["ctrl", "c"]}] * 2})
    p["pages"][5]["buttons"].append({"id": "mb", "label": "Go", "x": 0, "y": 0, "action": {"type": "macro", "macro_id": "copy2"}})
    assert env.remote.put("/api/profiles/general", json=p, headers=h).status_code == 200
    with ws_session(env.remote, token) as ws:
        assert act(ws, {"type": "macro", "macro_id": "copy2"}, profile_id="general")["ok"]
        collect(ws)
        r = act(ws, {"type": "macro", "macro_id": "ghost"}, id=2, profile_id="general")
        assert r["code"] == "unknown_macro"
    assert env.backend.events.count(("key_down", "ctrl")) == 2


def test_macro_error_reported_with_step(env, token):
    macro = {"id": "e", "name": "E", "steps": [{"type": "key", "key": "a"}, {"type": "app", "app_id": "nope"}]}
    with ws_session(env.remote, token) as ws:
        ws.send_json({"type": "macro_run", "macro": macro})
        last = collect(ws)[-1]
    assert last["state"] == "error" and last["step"] == 2 and "allowed applications" in last["message"]


def test_macro_cancel_and_busy(env, token):
    macro = {"id": "s", "name": "S", "steps": [{"type": "delay", "ms": 5000}, {"type": "key", "key": "z"}]}
    with ws_session(env.remote, token) as ws:
        ws.send_json({"type": "macro_run", "macro": macro})
        assert ws.receive_json()["state"] == "running"
        ws.send_json({"type": "macro_run", "macro": macro})
        assert ws.receive_json()["code"] == "macro_busy"
        ws.send_json({"type": "macro_cancel"})
        assert collect(ws)[-1]["state"] == "cancelled"
    assert env.backend.events == []


def test_macros_permission_and_pause(env, token):
    env.state.set_input_enabled(False)
    macro = {"id": "p", "name": "P", "steps": [{"type": "key", "key": "a"}]}
    with ws_session(env.remote, token) as ws:
        ws.send_json({"type": "macro_run", "macro": macro})
        m = ws.receive_json()
        while m["type"] == "input_state":
            m = ws.receive_json()
        assert m["code"] == "input_paused"
