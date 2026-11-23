"""Persistent host settings (JSON, schema-validated, atomic writes)."""
import os
from pathlib import Path
from typing import Annotated
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError, field_validator
from shared.schemas.actions import Id


class _M(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Permissions(_M):
    keyboard: bool = True
    mouse: bool = True
    media: bool = True
    text: bool = True
    apps: bool = True
    system: bool = True
    macros: bool = True

    def allows(self, category: str) -> bool:
        return bool(getattr(self, category, False))


class AppEntry(_M):
    name: str = Field(min_length=1, max_length=40)
    path: str = Field(min_length=1, max_length=500)
    args: list[Annotated[str, StringConstraints(max_length=200)]] = Field(default_factory=list, max_length=10)


class FolderEntry(_M):
    name: str = Field(min_length=1, max_length=40)
    path: str = Field(min_length=1, max_length=500)


def _default_apps():
    return {"notepad": AppEntry(name="Notepad", path="notepad.exe"),
            "calculator": AppEntry(name="Calculator", path="calc.exe")}


class HostSettings(_M):
    version: int = 1
    host_name: str = Field(default_factory=lambda: os.environ.get("COMPUTERNAME", "NOVA Host"), max_length=40)
    port: int = Field(default=8765, ge=1024, le=65535)
    lan_only: bool = True
    session_hours: int = Field(default=168, ge=1, le=720)
    pairing_ttl_seconds: int = Field(default=120, ge=30, le=600)
    max_hold_seconds: int = Field(default=60, ge=5, le=600)
    notifications: bool = True
    bluetooth_enabled: bool = False           # owner must switch these on: nothing listens until you do
    ble_require_os_pairing: bool = False      # demand Windows' own Bluetooth pairing (link-layer encryption)
    internet_enabled: bool = False
    internet_url: str = Field(default="", max_length=200)   # your NOVA website, e.g. https://nova-xyz.onrender.com
    permissions: Permissions = Field(default_factory=Permissions)
    apps: dict[Id, AppEntry] = Field(default_factory=_default_apps, max_length=40)
    folders: dict[Id, FolderEntry] = Field(default_factory=dict, max_length=40)

    @field_validator("internet_url")
    @classmethod
    def _url(cls, v):
        v = v.strip().rstrip("/")
        if v and not (v.startswith("https://") or v.startswith("http://")):
            raise ValueError("Internet URL must start with https:// (or http:// for local testing)")
        return v


def load_settings(directory: Path) -> HostSettings:
    path = directory / "config.json"
    if not path.exists():
        s = HostSettings()
        save_settings(s, directory)
        return s
    try:
        return HostSettings.model_validate_json(path.read_text(encoding="utf-8"))
    except (ValidationError, ValueError):
        path.replace(path.with_suffix(".corrupt.json"))  # keep the bad file, start clean
        s = HostSettings()
        save_settings(s, directory)
        return s


def save_settings(s: HostSettings, directory: Path) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    tmp = directory / "config.json.tmp"
    tmp.write_text(s.model_dump_json(indent=2), encoding="utf-8")
    tmp.replace(directory / "config.json")
