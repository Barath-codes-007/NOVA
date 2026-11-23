import json
from conftest import hdr


def test_export_import_roundtrip(env, token):
    h = hdr(token)
    bundle = env.remote.get("/api/export?ids=coding,media", headers=h).json()
    assert bundle["nova_export"] == 1 and [p["id"] for p in bundle["profiles"]] == ["coding", "media"]
    prev = env.remote.post("/api/import/preview", json={"bundle": bundle}, headers=h).json()["profiles"]
    assert all(p["valid"] and p["name_exists"] for p in prev)
    done = env.remote.post("/api/import/commit", json={"bundle": bundle}, headers=h).json()["imported"]
    assert [d["name"] for d in done] == ["Coding (imported)", "Media (imported)"]
    names = [p["name"] for p in env.remote.get("/api/profiles", headers=h).json()["profiles"]]
    assert "Coding (imported)" in names
    ids = [p["id"] for p in env.remote.get("/api/profiles", headers=h).json()["profiles"]]
    assert len(ids) == len(set(ids)) == 9


def test_import_selected_only(env, token):
    h = hdr(token)
    bundle = env.remote.get("/api/export", headers=h).json()
    done = env.remote.post("/api/import/commit", json={"bundle": bundle, "selected": [1]}, headers=h).json()["imported"]
    assert len(done) == 1


def test_import_rejects_bad_files(env, token):
    h = hdr(token)
    assert env.remote.post("/api/import/preview", json={"bundle": {"hello": 1}}, headers=h).status_code == 400
    assert env.remote.post("/api/import/preview", json={"bundle": {"nova_export": 1, "profiles": []}}, headers=h).status_code == 400
    bundle = env.remote.get("/api/export?ids=media", headers=h).json()
    bundle["profiles"][0]["pages"][0]["buttons"][0]["action"] = {"type": "key", "key": "nonsense"}
    prev = env.remote.post("/api/import/preview", json={"bundle": bundle}, headers=h).json()["profiles"][0]
    assert prev["valid"] is False and "Unknown key" in prev["error"]
    assert env.remote.post("/api/import/commit", json={"bundle": bundle}, headers=h).status_code == 400


def test_import_cannot_smuggle_code_or_unknown_fields(env, token):
    h = hdr(token)
    bundle = env.remote.get("/api/export?ids=media", headers=h).json()
    bundle["profiles"][0]["pages"][0]["buttons"][0]["action"] = {"type": "shell", "command": "calc.exe"}
    assert env.remote.post("/api/import/preview", json={"bundle": bundle}, headers=h).json()["profiles"][0]["valid"] is False
    bundle = env.remote.get("/api/export?ids=media", headers=h).json()
    bundle["profiles"][0]["on_import"] = "os.system('calc')"
    assert env.remote.post("/api/import/preview", json={"bundle": bundle}, headers=h).json()["profiles"][0]["valid"] is False


def test_import_version_checked(env, token):
    h = hdr(token)
    bundle = env.remote.get("/api/export?ids=media", headers=h).json()
    bundle["profiles"][0]["version"] = 99
    assert env.remote.post("/api/import/preview", json={"bundle": bundle}, headers=h).json()["profiles"][0]["valid"] is False


def test_backup_and_restore(env, token):
    h = hdr(token)
    backup = env.remote.get("/api/backup", headers=h).json()
    env.remote.post("/api/profiles", json={"name": "Temp"}, headers=h)
    env.remote.delete("/api/profiles/gaming", headers=h)
    assert env.remote.post("/api/restore", json=backup, headers=h).json()["restored"] == 7
    names = [p["name"] for p in env.remote.get("/api/profiles", headers=h).json()["profiles"]]
    assert "Gaming" in names and "Temp" not in names
    assert list((env.dir / "backups").glob("auto-*.json"))   # restore itself is undoable


def test_restore_rejects_invalid_and_keeps_data(env, token):
    h = hdr(token)
    backup = env.remote.get("/api/backup", headers=h).json()
    backup["profiles"][2]["pages"] = []
    assert env.remote.post("/api/restore", json=backup, headers=h).status_code == 400
    assert len(env.remote.get("/api/profiles", headers=h).json()["profiles"]) == 7
    assert env.remote.post("/api/restore", json={"nova_export": 1}, headers=h).status_code == 400
