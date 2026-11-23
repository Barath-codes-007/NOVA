"""Device sessions. Only a SHA-256 hash of each token is stored; tokens are never logged."""
import hashlib
import re
import secrets
import time
import uuid
from dataclasses import dataclass
from host.storage.db import Database


@dataclass
class Device:
    id: str
    name: str
    created_at: float
    expires_at: float
    revoked: bool
    last_seen: float | None
    is_local: bool

    def public(self) -> dict:
        return {"id": self.id, "name": self.name, "created_at": self.created_at,
                "expires_at": self.expires_at, "revoked": self.revoked,
                "last_seen": self.last_seen, "is_local": self.is_local}


def clean_name(name: str) -> str:
    n = re.sub(r"[\x00-\x1f\x7f]", "", name or "").strip()[:40]
    return n or "Phone"


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _row(r) -> Device:
    return Device(r["id"], r["name"], r["created_at"], r["expires_at"], bool(r["revoked"]),
                  r["last_seen"], bool(r["is_local"]))


class SessionManager:
    def __init__(self, db: Database, hours_fn):
        self.db, self.hours_fn, self._seen = db, hours_fn, {}

    def create(self, name: str, is_local: bool = False):
        token = secrets.token_urlsafe(32)
        now = time.time()
        dev = Device(uuid.uuid4().hex[:12], clean_name(name), now, now + self.hours_fn() * 3600,
                     False, now, is_local)
        self.db.run("INSERT INTO devices(id,name,token_hash,created_at,expires_at,revoked,last_seen,is_local)"
                    " VALUES(?,?,?,?,?,0,?,?)",
                    (dev.id, dev.name, _hash(token), dev.created_at, dev.expires_at, now, int(is_local)))
        return dev, token

    def verify(self, token: str | None) -> Device | None:
        if not token or len(token) > 200:
            return None
        rows = self.db.run("SELECT * FROM devices WHERE token_hash=?", (_hash(token),))
        if not rows:
            return None
        dev = _row(rows[0])
        if dev.revoked or dev.expires_at < time.time():
            return None
        now = time.time()
        if now - self._seen.get(dev.id, 0) > 30:
            self._seen[dev.id] = now
            self.db.run("UPDATE devices SET last_seen=? WHERE id=?", (now, dev.id))
        return dev

    def verify_id(self, device_id: str) -> bool:
        rows = self.db.run("SELECT * FROM devices WHERE id=?", (device_id,))
        return bool(rows) and not rows[0]["revoked"] and rows[0]["expires_at"] > time.time()

    def revoke(self, device_id: str) -> bool:
        rows = self.db.run("SELECT id FROM devices WHERE id=?", (device_id,))
        self.db.run("UPDATE devices SET revoked=1 WHERE id=?", (device_id,))
        return bool(rows)

    def list(self) -> list[Device]:
        return [_row(r) for r in self.db.run("SELECT * FROM devices ORDER BY created_at DESC")]

    def purge(self) -> None:
        self.db.run("DELETE FROM devices WHERE expires_at < ?", (time.time() - 86400 * 30,))
