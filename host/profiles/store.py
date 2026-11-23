from __future__ import annotations
"""Profile persistence (SQLite), import/export, backup/restore."""
import json
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from pydantic import ValidationError
from host.profiles.defaults import LAYOUTS, build_profile, default_profiles
from host.storage.db import Database
from shared.schemas.profile import Profile

MAX_PROFILES = 50
MAX_BUNDLE_BYTES = 2_000_000


class ProfileError(Exception):
    def __init__(self, code, message, status=400):
        super().__init__(message)
        self.code, self.message, self.status = code, message, status


def first_error(e: ValidationError) -> str:
    err = e.errors()[0]
    loc = ".".join(str(x) for x in err["loc"])
    return f"{loc}: {err['msg']}" if loc else err["msg"]


class ProfileStore:
    def __init__(self, db: Database, backup_dir: Path | None = None):
        self.db, self.backup_dir = db, backup_dir
        if not self.db.run("SELECT 1 FROM profiles LIMIT 1"):
            for i, p in enumerate(default_profiles()):
                self._write(p, i)
            self.set_active("general")

    # --- basic CRUD ---------------------------------------------------------
    def _write(self, p: Profile, position=None):
        data = p.model_dump_json()
        if position is None:
            rows = self.db.run("SELECT position FROM profiles WHERE id=?", (p.id,))
            position = rows[0]["position"] if rows else (self.db.run("SELECT COALESCE(MAX(position),-1)+1 AS n FROM profiles")[0]["n"])
        self.db.run("INSERT OR REPLACE INTO profiles(id,name,data,position,updated_at) VALUES(?,?,?,?,?)",
                    (p.id, p.name, data, position, time.time()))

    def count(self) -> int:
        return self.db.run("SELECT COUNT(*) AS n FROM profiles")[0]["n"]

    def list(self) -> list[dict]:
        out = []
        for r in self.db.run("SELECT id,name,data FROM profiles ORDER BY position"):
            try:
                p = Profile.model_validate_json(r["data"])
                out.append({"id": p.id, "name": p.name, "pages": len(p.pages), "macros": len(p.macros), "corrupted": False})
            except (ValidationError, ValueError) as e:
                out.append({"id": r["id"], "name": r["name"], "corrupted": True, "error": str(e)[:200]})
        return out

    def get(self, pid: str) -> Profile:
        rows = self.db.run("SELECT data FROM profiles WHERE id=?", (pid,))
        if not rows:
            raise ProfileError("not_found", "Profile not found", 404)
        try:
            return Profile.model_validate_json(rows[0]["data"])
        except (ValidationError, ValueError):
            raise ProfileError("corrupted", "This profile is damaged. Reset it to defaults or delete it.", 409)

    def save(self, p: Profile) -> Profile:
        if not self.db.run("SELECT 1 FROM profiles WHERE id=?", (p.id,)):
            raise ProfileError("not_found", "Profile not found", 404)
        self._write(p)
        return p

    def create(self, name: str, from_id: str | None = None) -> Profile:
        if self.count() >= MAX_PROFILES:
            raise ProfileError("limit", f"Profile limit ({MAX_PROFILES}) reached")
        base = self.get(from_id) if from_id else build_profile("custom")
        p = base.model_copy(update={"id": uuid.uuid4().hex[:10], "name": name[:40] or "New profile"})
        self._write(p)
        return p

    def duplicate(self, pid: str) -> Profile:
        src = self.get(pid)
        return self.create(f"{src.name} copy"[:40], pid)

    def rename(self, pid: str, name: str) -> Profile:
        p = self.get(pid).model_copy(update={"name": name.strip()[:40] or "Profile"})
        self._write(p)
        return p

    def delete(self, pid: str) -> None:
        if self.count() <= 1:
            raise ProfileError("last_profile", "You can't delete your only profile")
        self.db.run("DELETE FROM profiles WHERE id=?", (pid,))
        if self.active_id() == pid:
            self.set_active(self.list()[0]["id"])

    def reset_default(self, pid: str) -> Profile:
        if pid not in LAYOUTS:
            raise ProfileError("not_default", "Only built-in profiles can be reset", 400)
        p = build_profile(pid)
        self._write(p)
        return p

    def active_id(self) -> str:
        rows = self.db.run("SELECT value FROM kv WHERE key='active_profile'")
        ids = {r["id"] for r in self.db.run("SELECT id FROM profiles")}
        if rows and rows[0]["value"] in ids:
            return rows[0]["value"]
        first = self.db.run("SELECT id FROM profiles ORDER BY position LIMIT 1")
        return first[0]["id"] if first else ""

    def set_active(self, pid: str) -> None:
        if not self.db.run("SELECT 1 FROM profiles WHERE id=?", (pid,)):
            raise ProfileError("not_found", "Profile not found", 404)
        self.db.run("INSERT OR REPLACE INTO kv(key,value) VALUES('active_profile',?)", (pid,))

    # --- export / import ----------------------------------------------------
    def export_bundle(self, ids=None) -> dict:
        profiles = []
        for r in self.list():
            if r["corrupted"] or (ids and r["id"] not in ids):
                continue
            profiles.append(self.get(r["id"]).model_dump(mode="json"))
        return {"nova_export": 1, "app": "NOVA", "exported_at": datetime.now(timezone.utc).isoformat(),
                "profiles": profiles}

    @staticmethod
    def _parse(bundle) -> list[tuple[Profile | None, str | None, str]]:
        if not isinstance(bundle, dict) or bundle.get("nova_export") != 1:
            raise ProfileError("bad_file", "This is not a NOVA export file (missing 'nova_export': 1)")
        if len(json.dumps(bundle)) > MAX_BUNDLE_BYTES:
            raise ProfileError("too_big", "Import file is too large")
        raw = bundle.get("profiles")
        if not isinstance(raw, list) or not raw:
            raise ProfileError("bad_file", "The file contains no profiles")
        if len(raw) > MAX_PROFILES:
            raise ProfileError("too_many", f"Too many profiles (max {MAX_PROFILES})")
        out = []
        for item in raw:
            name = item.get("name", "Unnamed") if isinstance(item, dict) else "Unnamed"
            try:
                out.append((Profile.model_validate(item), None, name))
            except ValidationError as e:
                out.append((None, first_error(e), name))
        return out

    def import_preview(self, bundle) -> dict:
        names = {r["name"] for r in self.list()}
        items = []
        for i, (p, err, name) in enumerate(self._parse(bundle)):
            if p:
                items.append({"index": i, "name": p.name, "valid": True, "pages": len(p.pages), "macros": len(p.macros),
                              "buttons": sum(len(pg.buttons) for pg in p.pages), "name_exists": p.name in names})
            else:
                items.append({"index": i, "name": name, "valid": False, "error": err})
        return {"profiles": items}

    def import_commit(self, bundle, indexes=None) -> list[dict]:
        parsed = self._parse(bundle)
        chosen = [(p, n) for i, (p, e, n) in enumerate(parsed) if p and (indexes is None or i in indexes)]
        if not chosen:
            raise ProfileError("nothing", "No valid profiles selected to import")
        if self.count() + len(chosen) > MAX_PROFILES:
            raise ProfileError("limit", f"Profile limit ({MAX_PROFILES}) would be exceeded")
        names = {r["name"] for r in self.list()}
        made = []
        with self.db.transaction():
            for p, _ in chosen:
                name = p.name
                while name in names:
                    name = f"{name} (imported)"[:40]
                names.add(name)
                q = p.model_copy(update={"id": uuid.uuid4().hex[:10], "name": name})
                self._write(q)
                made.append({"id": q.id, "name": q.name})
        return made

    # --- backup / restore ---------------------------------------------------
    def backup(self) -> dict:
        b = self.export_bundle()
        return {"nova_backup": 1, "exported_at": b["exported_at"], "active": self.active_id(),
                "profiles": b["profiles"]}

    def restore(self, bundle) -> int:
        if not isinstance(bundle, dict) or bundle.get("nova_backup") != 1:
            raise ProfileError("bad_file", "This is not a NOVA backup file")
        parsed = self._parse({"nova_export": 1, "profiles": bundle.get("profiles")})
        bad = [e for p, e, _ in parsed if p is None]
        if bad:
            raise ProfileError("bad_file", f"Backup contains an invalid profile: {bad[0]}")
        if self.backup_dir:  # keep the current state so a restore can itself be undone
            self.backup_dir.mkdir(parents=True, exist_ok=True)
            (self.backup_dir / f"auto-{int(time.time())}.json").write_text(json.dumps(self.backup()), encoding="utf-8")
        with self.db.transaction():
            self.db.conn.execute("DELETE FROM profiles")
            for i, (p, _, _) in enumerate(parsed):
                self.db.conn.execute("INSERT INTO profiles(id,name,data,position,updated_at) VALUES(?,?,?,?,?)",
                                     (p.id, p.name, p.model_dump_json(), i, time.time()))
        active = bundle.get("active")
        self.set_active(active if any(p.id == active for p, _, _ in parsed) else parsed[0][0].id)
        return len(parsed)
