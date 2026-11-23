import pytest
from conftest import wait_for, ws_session
from host.input.backend import FakeBackend
from host.input.controller import InputController
from host.touchpad.engine import TouchpadEngine
from shared.schemas.profile import TrackpadSettings


def engine(**kw):
    b = FakeBackend()
    base = dict(acceleration=False)
    base.update(kw)
    return b, TouchpadEngine(InputController(b), TrackpadSettings(**base))


def test_relative_movement_and_speed():
    b, e = engine(cursor_speed=2.0)
    e.move(5, -3)
    assert b.events == [("move", 10, -6)]


def test_subpixel_remainder_is_carried():
    b, e = engine(cursor_speed=0.5)
    for _ in range(4):
        e.move(1, 0)
    assert sum(ev[1] for ev in b.events if ev[0] == "move") == 2


def test_precision_and_fast_modes():
    b, e = engine(precision_factor=0.5, fast_factor=3.0)
    e.move(10, 0, "precision"); e.move(10, 0, "fast")
    assert b.events == [("move", 5, 0), ("move", 30, 0)]


def test_acceleration_boosts_quick_movement():
    b, e = engine(acceleration=True)
    e.move(40, 0)
    assert b.events[0][1] > 40


def test_axis_inversion():
    b, e = engine(invert_x=True, invert_y=True)
    e.move(3, 4)
    assert b.events == [("move", -3, -4)]


def test_scroll_natural_vs_inverted():
    b, e = engine(scroll_speed=1.0)
    e.scroll(0, 10)
    b2, e2 = engine(invert_scroll=True)
    e2.scroll(0, 10)
    assert b.events == [("scroll", 0, 40)] and b2.events == [("scroll", 0, -40)]


def test_scroll_speed_setting():
    b, e = engine(scroll_speed=2.0)
    e.scroll(0, 5)
    assert b.events == [("scroll", 0, 40)]


def test_ws_move_scroll_and_config(env, token):
    with ws_session(env.remote, token) as ws:
        ws.send_json({"type": "tp_config", "settings": {"cursor_speed": 3.0, "acceleration": False}})
        ws.send_json({"type": "tp_move", "dx": 2, "dy": 1})
        ws.send_json({"type": "tp_scroll", "dy": 10})
        assert wait_for(lambda: ("move", 6, 3) in env.backend.events and ("scroll", 0, 40) in env.backend.events)


def test_out_of_range_move_rejected(env, token):
    with ws_session(env.remote, token) as ws:
        ws.send_json({"type": "tp_move", "dx": 99999, "dy": 0})
        assert ws.receive_json()["code"] == "invalid_message"
    assert env.backend.events == []


def test_invalid_trackpad_settings_rejected(env, token):
    with ws_session(env.remote, token) as ws:
        ws.send_json({"type": "tp_config", "settings": {"cursor_speed": 500}})
        assert ws.receive_json()["code"] == "invalid_message"


def test_gesture_assignments_saved_in_profile(env, token):
    from conftest import hdr
    p = env.remote.get("/api/profiles/general", headers=hdr(token)).json()
    assert p["gestures"]["swipe3_down"]["keys"] == ["win", "d"]
    p["gestures"]["double_tap"] = {"type": "media", "command": "play_pause"}
    assert env.remote.put("/api/profiles/general", json=p, headers=hdr(token)).status_code == 200
    p["gestures"]["swipe_banana"] = None
    assert env.remote.put("/api/profiles/general", json=p, headers=hdr(token)).status_code == 422
