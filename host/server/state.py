"""Shared host state, wired together once at startup."""
import asyncio
import os
import time
from pathlib import Path
from host.actions.executor import ActionExecutor
from host.connection.manager import ConnectionManager
from host.input.backend import DemoBackend, get_backend
from host.input.controller import InputController
from host.macros.runner import MacroRunner
from host.paths import default_data_dir
from host.profiles.store import ProfileStore
from host.relay.hub import RelayHub
from host.security.pairing import PairingManager
from host.security.ratelimit import RateLimiter
from host.security.sessions import SessionManager
from host.services import Services
from host.storage.config import HostSettings, load_settings, save_settings
from host.storage.db import Database


class HostState:
    def __init__(self, data_dir=None, backend=None, extra_hosts=(), demo=None):
        self.data_dir = Path(data_dir) if data_dir else default_data_dir()
        self.settings = load_settings(self.data_dir)
        # Demo mode (public online demo): simulated input, no LAN restriction, visitors get instant sessions.
        self.demo = bool(demo) if demo is not None else os.environ.get("NOVA_DEMO") == "1"
        if self.demo:
            backend = backend or DemoBackend()
            self.settings = self.settings.model_copy(update={"lan_only": False})
        self.db = Database(self.data_dir / "nova.db")
        self.sessions = SessionManager(self.db, lambda: self.settings.session_hours)
        self.pairing = PairingManager(lambda: self.settings.pairing_ttl_seconds)
        self.profiles = ProfileStore(self.db, self.data_dir / "backups")
        self.backend = backend or get_backend()
        self.controller = InputController(self.backend, lambda: self.settings.max_hold_seconds)
        self.executor = ActionExecutor(self)
        self.macros = MacroRunner(self.executor)
        self.connections = ConnectionManager()
        self.pair_limiter = RateLimiter(rate=0.5, burst=8)   # per client IP
        self.input_enabled = True                            # host-owner kill switch
        self.services = Services(self)
        self.pending_approvals: list[dict] = []
        self.hub = RelayHub()
        self.relay_create_limiter = RateLimiter(rate=0.2, burst=5)
        self.relay_join_limiter = RateLimiter(rate=0.5, burst=8)
        self._visitor_stores = {}
        self.extra_hosts = set(extra_hosts)
        self.started_at = time.time()
        self.loop: asyncio.AbstractEventLoop | None = None

    def profile_store_for(self, dev):
        """Online mode: every visitor gets private, in-memory profiles (nobody can edit someone else's)."""
        if not self.demo:
            return self.profiles
        st = self._visitor_stores.get(dev.id)
        if st is None:
            if len(self._visitor_stores) >= 100:
                self._visitor_stores.pop(next(iter(self._visitor_stores)))
            st = self._visitor_stores[dev.id] = ProfileStore(Database(":memory:"))
        return st

    def update_settings(self, partial: dict) -> HostSettings:
        merged = {**self.settings.model_dump(), **partial}
        new = HostSettings.model_validate(merged)
        save_settings(new, self.data_dir)
        self.settings = new
        self.run_async(self.services.apply())
        return new

    async def request_approval(self, text: str) -> bool:
        """Ask the laptop owner (window or console) to allow something. Defaults to NO after 60 s."""
        fut = asyncio.get_running_loop().create_future()
        item = {"id": os.urandom(4).hex(), "text": text, "future": fut}
        self.pending_approvals.append(item)
        try:
            return bool(await asyncio.wait_for(fut, 60))
        except asyncio.TimeoutError:
            return False
        finally:
            self.pending_approvals.remove(item)

    def resolve_approval(self, item_id: str, ok: bool) -> None:
        for it in list(self.pending_approvals):
            if it["id"] == item_id and self.loop and not it["future"].done():
                self.loop.call_soon_threadsafe(lambda f=it["future"]: f.done() or f.set_result(ok))

    def run_async(self, coro):
        """Call from non-async code (e.g. the desktop window)."""
        if self.loop and self.loop.is_running():
            return asyncio.run_coroutine_threadsafe(coro, self.loop)
        coro.close()

    def revoke_device(self, device_id: str) -> bool:
        ok = self.sessions.revoke(device_id)
        self.controller.release_all()
        self.run_async(self.connections.disconnect_device(
            device_id, {"type": "revoked", "message": "This device was removed by the laptop owner."}))
        return ok

    def set_input_enabled(self, enabled: bool) -> None:
        self.input_enabled = enabled
        if not enabled:
            self.controller.release_all()
            for c in list(self.connections.conns.values()):
                if c.macro_task and not c.macro_task.done():
                    c.macro_task.cancel()
        self.run_async(self._broadcast({"type": "input_state", "enabled": enabled}))

    async def _broadcast(self, msg):
        for c in list(self.connections.conns.values()):
            await c.send(msg)

    def shutdown(self):
        self.controller.release_all()
        self.run_async(self.services.stop())
