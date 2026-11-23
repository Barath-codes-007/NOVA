"""Assembles the FastAPI application."""
import asyncio
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from host.paths import resource_dir
from host.server import relay_ws, ws as ws_module
from host.server.deps import host_header_ok, is_lan, origin_ok
from host.server.rest import build_router
from host.server.state import HostState

CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
       "connect-src 'self' ws: wss:; frame-ancestors 'none'")


async def watchdog(state: HostState):
    n = 0
    while True:
        await asyncio.sleep(1)
        n += 1
        try:
            state.controller.release_expired()        # stuck-key protection
            if n % 3600 == 0:
                state.sessions.purge()
        except Exception:  # noqa: BLE001
            pass


def create_app(state: HostState) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app):
        state.loop = asyncio.get_running_loop()
        task = asyncio.create_task(watchdog(state))
        yield
        task.cancel()
        state.shutdown()

    app = FastAPI(title="NOVA Host", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

    @app.middleware("http")
    async def guard(request: Request, call_next):
        peer = request.client.host if request.client else ""
        host_h = request.headers.get("host", "")
        if state.settings.lan_only and not is_lan(peer):
            return JSONResponse({"detail": "NOVA only accepts connections from the local network."}, 403)
        if not (state.demo or host_header_ok(host_h, state.extra_hosts)):
            return JSONResponse({"detail": "Unexpected Host header."}, 400)
        if request.method not in ("GET", "HEAD", "OPTIONS") and not origin_ok(request.headers.get("origin"), host_h):
            return JSONResponse({"detail": "Cross-site request blocked."}, 403)
        resp = await call_next(request)
        resp.headers["X-Content-Type-Options"] = "nosniff"
        resp.headers["Content-Security-Policy"] = CSP
        resp.headers["Cache-Control"] = "no-store" if request.url.path.startswith("/api") else "no-cache"
        return resp

    app.include_router(build_router(state))
    ws_module.register(app, state)
    relay_ws.register(app, state)
    app.mount("/", StaticFiles(directory=resource_dir() / "mobile", html=True), name="mobile")
    return app
