import copy
from conftest import hdr
from host.server.app import create_app
from host.server.state import HostState
from host.input.backend import FakeBackend
from host.storage.config import HostSettings, load_settings, save_settings


def get(env, token, pid="general"):
    return env.remote.get(f"/api/profiles/{pid}", headers=hdr(token)).json()


def test_default_profiles_seeded(env, token):
    r = env.remote.get("/api/profiles", headers=hdr(token)).json()
    assert [p["name"] for p in r["profiles"]] == ["General", "Coding", "Study", "Media", "Presentation", "Gaming", "Custom"]
    assert r["active"] == "general"
    assert [p["name"] for p in get(env, token)["pages"]] == ["Keyboard", "Trackpad", "Media", "Productivity", "Presentation", "Custom Deck"]


def test_keyboard_page_has_required_keys(env, token):
    kb = get(env, token)["pages"][0]
    keys = {b["action"].get("key") for b in kb["buttons"] if b["action"]["type"] == "key"}
    need = set("abcdefghijklmnopqrstuvwxyz0123456789") | {"enter", "space", "esc", "tab", "backspace", "delete", "shift", "ctrl",
            "alt", "win", "up", "down", "left", "right", "home", "end", "pgup", "pgdn", "insert", "capslock", "printscreen"} | {f"f{i}" for i in range(1, 13)}
    assert need <= keys
    mods = {b["action"]["key"]: b["action"]["mode"] for b in kb["buttons"] if b["action"]["type"] == "key"}
    assert all(mods[m] == "toggle" for m in ("shift", "ctrl", "alt", "win"))


def test_profile_persists_across_restart(env, token):
    p = get(env, token)
    p["pages"][5]["buttons"].append({"id": "mine", "label": "Hi", "x": 0, "y": 0, "action": {"type": "text", "text": "hi"}})
    assert env.remote.put("/api/profiles/general", json=p, headers=hdr(token)).status_code == 200
    env.state.db.close()
    state2 = HostState(env.dir, FakeBackend())
    assert [b.id for b in state2.profiles.get("general").pages[5].buttons] == ["mine"]


def test_layout_edit_move_resize_recolor(env, token):
    p = get(env, token)
    b = p["pages"][2]["buttons"][0]
    b.update(x=1, y=3, w=2, h=1, color="#ff0000", label="Renamed", icon="star")
    saved = env.remote.put("/api/profiles/general", json=p, headers=hdr(token)).json()
    sb = saved["pages"][2]["buttons"][0]
    assert (sb["x"], sb["y"], sb["w"], sb["label"], sb["color"]) == (1, 3, 2, "Renamed", "#ff0000")


def test_page_ops_create_rename_reorder_duplicate_delete(env, token):
    p = get(env, token)
    new = copy.deepcopy(p["pages"][5]); new.update(id="extra", name="Extra", icon="star")
    p["pages"].append(new)
    p["pages"].insert(0, p["pages"].pop())            # reorder
    p["pages"][0]["name"] = "Renamed"                  # rename
    del p["pages"][3]                                   # delete
    saved = env.remote.put("/api/profiles/general", json=p, headers=hdr(token)).json()
    assert saved["pages"][0]["id"] == "extra" and saved["pages"][0]["name"] == "Renamed" and len(saved["pages"]) == 6


def test_invalid_layouts_rejected(env, token):
    p = get(env, token)
    p["pages"][5]["buttons"].append({"id": "oob", "label": "x", "x": 5, "y": 0, "w": 3, "action": None})
    r = env.remote.put("/api/profiles/general", json=p, headers=hdr(token))
    assert r.status_code == 422 and "outside" in r.text
    p = get(env, token)
    p["pages"][5]["buttons"].append({"id": "m", "label": "x", "x": 0, "y": 0, "action": {"type": "macro", "macro_id": "ghost"}})
    assert env.remote.put("/api/profiles/general", json=p, headers=hdr(token)).status_code == 422
    p = get(env, token); p["pages"][1]["id"] = "keyboard"
    assert env.remote.put("/api/profiles/general", json=p, headers=hdr(token)).status_code == 422
    p = get(env, token); p["pages"][0]["buttons"][0]["color"] = "red; background:url(x)"
    assert env.remote.put("/api/profiles/general", json=p, headers=hdr(token)).status_code == 422


def test_profile_crud(env, token):
    h = hdr(token)
    new = env.remote.post("/api/profiles", json={"name": "Mine", "from_id": "coding"}, headers=h).json()
    assert new["name"] == "Mine" and len(new["pages"]) == 5
    dup = env.remote.post(f"/api/profiles/{new['id']}/duplicate", headers=h).json()
    assert dup["name"] == "Mine copy" and dup["id"] != new["id"]
    assert env.remote.patch(f"/api/profiles/{dup['id']}", json={"name": "Renamed"}, headers=h).json()["name"] == "Renamed"
    assert env.remote.post(f"/api/profiles/{dup['id']}/activate", headers=h).status_code == 200
    assert env.remote.get("/api/profiles", headers=h).json()["active"] == dup["id"]
    assert env.remote.delete(f"/api/profiles/{dup['id']}", headers=h).status_code == 200
    assert env.remote.get("/api/profiles", headers=h).json()["active"] != dup["id"]
    assert env.remote.get(f"/api/profiles/{dup['id']}", headers=h).status_code == 404


def test_cannot_delete_last_profile(env, token):
    h = hdr(token)
    ids = [p["id"] for p in env.remote.get("/api/profiles", headers=h).json()["profiles"]]
    for i in ids[:-1]:
        assert env.remote.delete(f"/api/profiles/{i}", headers=h).status_code == 200
    assert env.remote.delete(f"/api/profiles/{ids[-1]}", headers=h).status_code == 400


def test_corrupted_profile_is_flagged_not_fatal(env, token):
    env.state.db.run("UPDATE profiles SET data='{broken' WHERE id='study'")
    h = hdr(token)
    lst = env.remote.get("/api/profiles", headers=h).json()["profiles"]
    assert next(p for p in lst if p["id"] == "study")["corrupted"] is True
    assert len(lst) == 7
    assert env.remote.get("/api/profiles/study", headers=h).status_code == 409
    assert env.remote.post("/api/profiles/study/reset", headers=h).status_code == 200
    assert env.remote.get("/api/profiles/study", headers=h).status_code == 200


def test_settings_persist_and_corruption_recovers(tmp_path):
    s = HostSettings(session_hours=12, port=9001)
    save_settings(s, tmp_path)
    assert load_settings(tmp_path).session_hours == 12
    (tmp_path / "config.json").write_text("{nope")
    assert load_settings(tmp_path).port == 8765
    assert (tmp_path / "config.corrupt.json").exists()


def test_owner_settings_update_validated(env, token):
    local = pair_local(env)
    r = env.local.put("/api/settings", json={"session_hours": 5, "apps": {"x": {"name": "X", "path": "x.exe"}}}, headers=hdr(local))
    assert r.status_code == 200 and r.json()["session_hours"] == 5
    assert env.local.put("/api/settings", json={"session_hours": 99999}, headers=hdr(local)).status_code == 422
    assert load_settings(env.dir).session_hours == 5
    remote_view = env.remote.get("/api/settings", headers=hdr(token)).json()
    assert remote_view["owner"] is False and "path" not in str(remote_view["apps"])


def pair_local(env):
    return env.local.post("/api/local-session", json={}).json()["token"]
