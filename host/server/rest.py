"""REST API. Remote devices need a Bearer token; owner-only endpoints need a loopback connection."""
import time
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, ValidationError
from host.connection.transport import transports
from host.profiles.store import ProfileError, first_error
from host.security.sessions import Device
from host.server.deps import is_loopback
from host.storage.config import HostSettings
from shared.protocol.messages import PROTOCOL_VERSION
from shared.schemas.actions import Macro
from shared.schemas.profile import Profile

PAIR_FAIL = {"wrong": "Incorrect pairing code.",
             "expired": "That pairing code expired. Ask the laptop for a new one.",
             "locked": "Too many wrong attempts. Create a new code on the laptop.",
             "no_code": "Pairing is closed. On the laptop, choose 'New pairing code'."}


class PairBody(BaseModel):
    code: str = Field(min_length=1, max_length=12)
    device_name: str = Field(default="Phone", max_length=60)


class LocalBody(BaseModel):
    token: str | None = Field(default=None, max_length=200)


class NameBody(BaseModel):
    name: str = Field(min_length=1, max_length=40)


class CreateBody(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    from_id: str | None = Field(default=None, max_length=40)


class ImportBody(BaseModel):
    bundle: dict
    selected: list[int] | None = None


class EnabledBody(BaseModel):
    enabled: bool


def build_router(state) -> APIRouter:
    r = APIRouter(prefix="/api")

    def auth(request: Request) -> Device:
        h = request.headers.get("authorization", "")
        dev = state.sessions.verify(h[7:] if h.lower().startswith("bearer ") else None)
        if not dev:
            raise HTTPException(401, "Session expired or invalid. Pair this device again.")
        return dev

    def local(request: Request) -> None:
        if state.demo or not is_loopback(request.client.host if request.client else ""):
            raise HTTPException(403, "This can only be done on the laptop running NOVA.")

    def store(dev):
        return state.profile_store_for(dev)

    def guard(fn, *a, **k):
        try:
            return fn(*a, **k)
        except ProfileError as e:
            raise HTTPException(e.status, e.message)

    # ---- public -----------------------------------------------------------
    @r.get("/status")
    def status():
        return {"app": "NOVA", "host": state.settings.host_name, "protocol": PROTOCOL_VERSION,
                "pairing_open": state.pairing.current()[0] is not None}

    @r.get("/whoami")
    def whoami(request: Request):
        return {"local": is_loopback(request.client.host if request.client else "") and not state.demo,
                "demo": state.demo}

    @r.post("/demo-session")
    def demo_session(request: Request):
        if not state.demo:
            raise HTTPException(404, "Not found")
        if not state.pair_limiter.allow(request.client.host if request.client else "?"):
            raise HTTPException(429, "Too many requests. Wait a moment.")
        dev, token = state.sessions.create("Demo visitor")
        return {"token": token, "device": dev.public(), "host": state.settings.host_name}


    @r.post("/pair")
    def pair(body: PairBody, request: Request):
        ip = request.client.host if request.client else "?"
        if not state.pair_limiter.allow(ip):
            raise HTTPException(429, "Too many pairing attempts. Wait a moment.")
        ok, why = state.pairing.verify(body.code.strip())
        if not ok:
            raise HTTPException(403, PAIR_FAIL[why])
        dev, token = state.sessions.create(body.device_name)
        return {"token": token, "device": dev.public(), "host": state.settings.host_name}

    @r.post("/local-session")
    def local_session(body: LocalBody, request: Request):
        local(request)
        existing = state.sessions.verify(body.token)
        if existing and existing.is_local:
            return {"token": body.token, "device": existing.public(), "host": state.settings.host_name}
        dev, token = state.sessions.create("This computer", is_local=True)
        return {"token": token, "device": dev.public(), "host": state.settings.host_name}

    # ---- authenticated ----------------------------------------------------
    @r.get("/bootstrap")
    def bootstrap(dev: Device = Depends(auth)):
        s = state.settings
        return {"device": dev.public(), "host": s.host_name, "protocol": PROTOCOL_VERSION,
                "profiles": store(dev).list(), "active_profile": store(dev).active_id(),
                "permissions": s.permissions.model_dump(),
                "apps": [] if state.demo else [{"id": k, "name": v.name} for k, v in s.apps.items()],
                "folders": [] if state.demo else [{"id": k, "name": v.name} for k, v in s.folders.items()],
                "transports": transports(state), "input_enabled": state.input_enabled, "demo": state.demo}

    @r.get("/dashboard")
    def dashboard(dev: Device = Depends(auth)):
        return {"host": state.settings.host_name, "uptime": int(time.time() - state.started_at),
                "connections": [] if state.demo else state.connections.snapshot(), "active_profile": store(dev).active_id(),
                "input_enabled": state.input_enabled, "transports": transports(state),
                "lan_only": state.settings.lan_only}

    @r.get("/profiles")
    def list_profiles(dev: Device = Depends(auth)):
        return {"profiles": store(dev).list(), "active": store(dev).active_id()}

    @r.post("/profiles")
    def create_profile(body: CreateBody, dev: Device = Depends(auth)):
        return guard(store(dev).create, body.name, body.from_id)

    @r.get("/profiles/{pid}")
    def get_profile(pid: str, dev: Device = Depends(auth)):
        return guard(store(dev).get, pid)

    @r.put("/profiles/{pid}")
    def put_profile(pid: str, profile: Profile, dev: Device = Depends(auth)):
        if profile.id != pid:
            raise HTTPException(400, "Profile id mismatch")
        return guard(store(dev).save, profile)

    @r.patch("/profiles/{pid}")
    def rename_profile(pid: str, body: NameBody, dev: Device = Depends(auth)):
        return guard(store(dev).rename, pid, body.name)

    @r.delete("/profiles/{pid}")
    def delete_profile(pid: str, dev: Device = Depends(auth)):
        guard(store(dev).delete, pid)
        return {"ok": True}

    @r.post("/profiles/{pid}/duplicate")
    def duplicate_profile(pid: str, dev: Device = Depends(auth)):
        return guard(store(dev).duplicate, pid)

    @r.post("/profiles/{pid}/activate")
    def activate(pid: str, dev: Device = Depends(auth)):
        guard(store(dev).set_active, pid)
        return {"active": pid}

    @r.post("/profiles/{pid}/reset")
    def reset_profile(pid: str, dev: Device = Depends(auth)):
        return guard(store(dev).reset_default, pid)

    @r.post("/macros/validate")
    def validate_macro(body: dict, dev: Device = Depends(auth)):
        try:
            Macro.model_validate(body)
        except ValidationError as e:
            return {"valid": False, "error": first_error(e)}
        return {"valid": True}

    @r.get("/export")
    def export(ids: str | None = None, dev: Device = Depends(auth)):
        return store(dev).export_bundle(set(ids.split(",")) if ids else None)

    @r.post("/import/preview")
    def import_preview(body: ImportBody, dev: Device = Depends(auth)):
        return guard(store(dev).import_preview, body.bundle)

    @r.post("/import/commit")
    def import_commit(body: ImportBody, dev: Device = Depends(auth)):
        return {"imported": guard(store(dev).import_commit, body.bundle,
                                  set(body.selected) if body.selected is not None else None)}

    @r.get("/backup")
    def backup(dev: Device = Depends(auth)):
        return store(dev).backup()

    @r.post("/restore")
    def restore(body: dict, dev: Device = Depends(auth)):
        return {"restored": guard(store(dev).restore, body)}

    @r.get("/transports")
    def transport_status(dev: Device = Depends(auth)):
        return {"transports": transports(state), **state.services.status()}

    @r.get("/devices")
    def devices(dev: Device = Depends(auth)):
        live = {c["device_id"] for c in state.connections.snapshot()}
        return {"devices": [{**d.public(), "online": d.id in live, "current": d.id == dev.id}
                            for d in state.sessions.list() if not state.demo or d.id == dev.id]}

    @r.delete("/devices/{device_id}")
    async def revoke(device_id: str, request: Request, dev: Device = Depends(auth)):
        if device_id != dev.id and (state.demo or not is_loopback(request.client.host if request.client else "")):
            raise HTTPException(403, "Only the laptop owner can remove other devices.")
        state.sessions.revoke(device_id)
        state.controller.release_all()
        await state.connections.disconnect_device(
            device_id, {"type": "revoked", "message": "This device was removed."})
        return {"ok": True}

    @r.get("/settings")
    def get_settings(request: Request, dev: Device = Depends(auth)):
        s = state.settings
        if not state.demo and is_loopback(request.client.host if request.client else ""):
            return {"owner": True, **s.model_dump()}
        return {"owner": False, "host_name": s.host_name, "session_hours": s.session_hours,
                "permissions": s.permissions.model_dump(),
                "apps": [{"id": k, "name": v.name} for k, v in s.apps.items()],
                "folders": [{"id": k, "name": v.name} for k, v in s.folders.items()]}

    @r.put("/settings")
    def put_settings(body: dict, request: Request, dev: Device = Depends(auth)):
        local(request)
        try:
            old_port = state.settings.port
            new = state.update_settings(body)
        except ValidationError as e:
            raise HTTPException(422, first_error(e))
        return {"owner": True, **new.model_dump(), "restart_required": new.port != old_port}

    # ---- owner (laptop) only ----------------------------------------------
    @r.post("/local/pairing")
    def new_pairing(request: Request):
        local(request)
        code = state.pairing.new_code()
        return {"code": code, "expires_in": state.settings.pairing_ttl_seconds}

    @r.get("/local/pairing")
    def get_pairing(request: Request):
        local(request)
        code, left = state.pairing.current()
        return {"code": code, "expires_in": left}

    @r.delete("/local/pairing")
    def close_pairing(request: Request):
        local(request)
        state.pairing.cancel()
        return {"ok": True}

    @r.post("/local/input")
    def set_input(body: EnabledBody, request: Request):
        local(request)
        state.set_input_enabled(body.enabled)
        return {"enabled": state.input_enabled}

    return r
