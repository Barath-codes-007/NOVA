import time
import pytest
from conftest import act, pair, wait_for, ws_session


def kinds(env):
    return env.backend.events


def test_key_tap(env, token):
    with ws_session(env.remote, token) as ws:
        assert act(ws, {"type": "key", "key": "a"})["ok"]
    assert kinds(env) == [("key_down", "a"), ("key_up", "a")]


def test_key_combo_press_order_and_reverse_release(env, token):
    with ws_session(env.remote, token) as ws:
        assert act(ws, {"type": "combo", "keys": ["ctrl", "shift", "s"]})["ok"]
    assert kinds(env) == [("key_down", "ctrl"), ("key_down", "shift"), ("key_down", "s"),
                          ("key_up", "s"), ("key_up", "shift"), ("key_up", "ctrl")]


def test_key_aliases_normalised(env, token):
    with ws_session(env.remote, token) as ws:
        assert act(ws, {"type": "combo", "keys": ["Control", "C"]})["ok"]
    assert kinds(env)[0] == ("key_down", "ctrl")


def test_hold_and_release(env, token):
    with ws_session(env.remote, token) as ws:
        ws.send_json({"type": "key_down", "key": "w"})
        assert wait_for(lambda: ("key_down", "w") in kinds(env))
        ws.send_json({"type": "key_up", "key": "w"})
        assert wait_for(lambda: ("key_up", "w") in kinds(env))
    assert not env.state.controller.held_keys


def test_held_keys_released_on_disconnect(env, token):
    with ws_session(env.remote, token) as ws:
        ws.send_json({"type": "key_down", "key": "shift"})
        ws.send_json({"type": "tp_click", "button": "left", "kind": "down"})
        assert wait_for(lambda: len(env.state.controller.held_keys) == 1 and env.state.controller.held_buttons)
    assert wait_for(lambda: not env.state.controller.held_keys and not env.state.controller.held_buttons)
    assert ("key_up", "shift") in kinds(env) and ("button", "left", False) in kinds(env)


def test_sticky_modifier_applies_to_next_tap(env, token):
    with ws_session(env.remote, token) as ws:
        ws.send_json({"type": "key_down", "key": "shift"})
        assert act(ws, {"type": "key", "key": "a"})["ok"]
    assert kinds(env)[:3] == [("key_down", "shift"), ("key_down", "a"), ("key_up", "a")]


def test_stuck_key_watchdog_releases_expired(env):
    env.state.settings.max_hold_seconds = 5
    env.state.controller.key_down("x", "someone")
    env.state.controller.held_keys["x"] = ("someone", time.monotonic() - 100)
    assert env.state.controller.release_expired() == 1
    assert ("key_up", "x") in kinds(env)


def test_release_all_on_shutdown(env):
    env.state.controller.key_down("ctrl", "a"); env.state.controller.button_down("right", "a")
    env.state.shutdown()
    assert not env.state.controller.held_keys and not env.state.controller.held_buttons


def test_too_many_held_keys_refused(env):
    from host.input.backend import InputError
    for k in "abcdefghijkl":
        env.state.controller.key_down(k)
    with pytest.raises(InputError):
        env.state.controller.key_down("z")


def test_text_typing(env, token):
    with ws_session(env.remote, token) as ws:
        assert act(ws, {"type": "text", "text": "Hello ✓\nWorld"})["ok"]
    assert ("text", "Hello ✓\nWorld") in kinds(env)


def test_text_control_chars_rejected(env, token):
    with ws_session(env.remote, token) as ws:
        ws.send_json({"type": "action", "id": 2, "action": {"type": "text", "text": "a\x1bb"}})
        assert ws.receive_json()["code"] == "invalid_message"


@pytest.mark.parametrize("kind,expected", [
    ("click", [("button", "left", True), ("button", "left", False)]),
    ("double", [("button", "left", True), ("button", "left", False)] * 2),
    ("down", [("button", "left", True), ("button", "left", False)]),  # 2nd = auto-release on disconnect
])
def test_mouse_actions(env, token, kind, expected):
    with ws_session(env.remote, token) as ws:
        assert act(ws, {"type": "mouse", "button": "left", "kind": kind})["ok"]
    assert wait_for(lambda: kinds(env) == expected)


def test_mouse_scroll_action(env, token):
    with ws_session(env.remote, token) as ws:
        assert act(ws, {"type": "mouse", "kind": "scroll_down"})["ok"]
    assert kinds(env) == [("scroll", 0, -360)]


def test_tp_click_right_and_double(env, token):
    with ws_session(env.remote, token) as ws:
        ws.send_json({"type": "tp_click", "button": "right", "kind": "click"})
        assert wait_for(lambda: ("button", "right", False) in kinds(env))


@pytest.mark.parametrize("cmd,key", [("play_pause", "media_play_pause"), ("next", "media_next"),
                                     ("prev", "media_prev"), ("vol_up", "vol_up"),
                                     ("vol_down", "vol_down"), ("mute", "vol_mute")])
def test_media_controls(env, token, cmd, key):
    with ws_session(env.remote, token) as ws:
        assert act(ws, {"type": "media", "command": cmd})["ok"]
    assert kinds(env) == [("key_down", key), ("key_up", key)]


def test_media_steps(env, token):
    with ws_session(env.remote, token) as ws:
        assert act(ws, {"type": "media", "command": "vol_up", "steps": 3})["ok"]
    assert kinds(env).count(("key_down", "vol_up")) == 3


def test_system_actions(env, token):
    with ws_session(env.remote, token) as ws:
        assert act(ws, {"type": "system", "command": "show_desktop"})["ok"]
        assert act(ws, {"type": "system", "command": "lock"})["ok"]
    assert ("key_down", "win") in kinds(env) and ("lock",) in kinds(env)


def test_permission_categories_enforced(env, token):
    env.state.update_settings({"permissions": {**env.state.settings.permissions.model_dump(), "keyboard": False}})
    with ws_session(env.remote, token) as ws:
        r = act(ws, {"type": "key", "key": "a"})
        assert not r["ok"] and r["code"] == "permission_denied"
        ws.send_json({"type": "key_down", "key": "a"})
        assert ws.receive_json()["code"] == "permission_denied"
    assert kinds(env) == []


def test_kill_switch_pauses_input_and_releases(env, token):
    with ws_session(env.remote, token) as ws:
        ws.send_json({"type": "key_down", "key": "ctrl"})
        assert wait_for(lambda: env.state.controller.held_keys)
        assert env.local.post("/api/local/input", json={"enabled": False}).json()["enabled"] is False
        assert not env.state.controller.held_keys
        r = act(ws, {"type": "key", "key": "a"})
        assert r["code"] == "input_paused"
        env.local.post("/api/local/input", json={"enabled": True})
        assert act(ws, {"type": "key", "key": "a"})["ok"]


def test_app_launch_uses_allowlist_only(env, token):
    launched = []
    env.state.executor.popen = lambda cmd, **kw: launched.append((cmd, kw))
    with ws_session(env.remote, token) as ws:
        assert act(ws, {"type": "app", "app_id": "notepad"})["ok"]
        r = act(ws, {"type": "app", "app_id": "regedit"})
    assert launched[0][0] == ["notepad.exe"] and launched[0][1]["shell"] is False
    assert r["code"] == "unknown_app" and len(launched) == 1


def test_failed_app_launch_reported(env, token):
    def boom(*a, **k): raise FileNotFoundError("missing.exe")
    env.state.executor.popen = boom
    with ws_session(env.remote, token) as ws:
        r = act(ws, {"type": "app", "app_id": "notepad"})
    assert r["code"] == "launch_failed" and "Notepad" in r["error"]


def test_folder_open_allowlist(env, token):
    opened = []
    env.state.executor.open_path = opened.append
    env.state.update_settings({"folders": {"docs": {"name": "Docs", "path": "C:/Users/Me/Documents"}}})
    with ws_session(env.remote, token) as ws:
        assert act(ws, {"type": "folder", "folder_id": "docs"})["ok"]
        assert act(ws, {"type": "folder", "folder_id": "windows"})["code"] == "unknown_folder"
    assert opened == ["C:/Users/Me/Documents"]


def test_input_backend_failure_is_reported_not_silent(env, token):
    from host.input.backend import InputError
    def fail(name): raise InputError("blocked by Windows")
    env.backend.key_down = fail
    with ws_session(env.remote, token) as ws:
        r = act(ws, {"type": "key", "key": "a"})
        assert not r["ok"] and r["code"] == "input_failed" and "blocked" in r["error"]
        assert act(ws, {"type": "media", "command": "mute"})["ok"] is False  # same backend, still alive


def test_unavailable_backend_message():
    from host.input.backend import InputError, UnavailableBackend
    with pytest.raises(InputError, match="Windows"):
        UnavailableBackend().key_down("a")
