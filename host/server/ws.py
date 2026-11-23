"""WebSocket endpoint: authenticate, rate-limit, validate, dispatch."""
import asyncio
import time
from fastapi import WebSocket, WebSocketDisconnect
from pydantic import ValidationError
from host.actions.executor import ActionError
from host.connection.manager import Connection
from host.profiles.store import ProfileError, first_error
from host.server.deps import is_lan, origin_ok
from shared.protocol.messages import PROTOCOL_VERSION, client_adapter

MAX_MESSAGE_CHARS = 8192
IDLE_TIMEOUT = 15      # seconds without any message -> drop (and release held keys)
AUTH_TIMEOUT = 10


def _kind(t: str) -> str:
    if t in ("tp_move", "tp_scroll"): return "move"
    if t in ("key_down", "key_up"): return "key"
    if t in ("action", "tp_click", "macro_run"): return "action"
    return "other"


def register(app, state):
    @app.websocket("/ws")
    async def ws_endpoint(ws: WebSocket):
        host = ws.client.host if ws.client else ""
        if state.demo or (state.settings.lan_only and not is_lan(host)) or not origin_ok(
                ws.headers.get("origin"), ws.headers.get("host", "")):
            await ws.close(code=4403)
            return
        await ws.accept()
        conn = None
        try:
            first = client_adapter.validate_json(await asyncio.wait_for(ws.receive_text(), AUTH_TIMEOUT))
            dev = state.sessions.verify(first.token) if first.type == "auth" else None
            if not dev:
                await ws.send_json({"type": "error", "code": "auth_failed",
                                    "message": "Session expired or invalid. Pair this device again."})
                await ws.close(code=4401)
                return
            conn = state.connections.add(Connection(ws, dev, state.controller))
            await conn.send({"type": "authed", "device": dev.public(), "host": state.settings.host_name,
                             "protocol": PROTOCOL_VERSION, "input_enabled": state.input_enabled,
                             "transport": "lan", "offer": state.services.ble_offer()})
            last_check = time.time()
            while True:
                try:
                    raw = await asyncio.wait_for(ws.receive_text(), IDLE_TIMEOUT)
                except asyncio.TimeoutError:
                    await ws.close(code=4408)
                    break
                if time.time() - last_check > 30:
                    last_check = time.time()
                    if not state.sessions.verify(first.token):
                        await conn.send({"type": "session_expired", "message": "Session expired. Pair again."})
                        await ws.close(code=4401)
                        break
                if len(raw) > MAX_MESSAGE_CHARS:
                    await conn.send({"type": "error", "code": "too_large", "message": "Message too large"})
                    continue
                try:
                    msg = client_adapter.validate_json(raw)
                except ValidationError as e:
                    await conn.send({"type": "error", "code": "invalid_message",
                                     "message": f"Invalid message: {first_error(e)}"[:200]})
                    continue
                await dispatch(state, conn, msg)
        except (WebSocketDisconnect, asyncio.TimeoutError):
            pass
        except ValidationError:
            try:
                await ws.send_json({"type": "error", "code": "auth_failed", "message": "Invalid first message"})
                await ws.close(code=4401)
            except Exception:  # noqa: BLE001
                pass
        finally:
            if conn:
                if conn.macro_task and not conn.macro_task.done():
                    conn.macro_task.cancel()
                state.controller.release_owner(conn.id)   # never leave keys stuck
                state.connections.remove(conn)


async def dispatch(state, conn: Connection, msg) -> None:
    t = msg.type
    if not conn.allow(_kind(t)):
        if time.time() - conn.last_limit_notice > 1:
            conn.last_limit_notice = time.time()
            await conn.send({"type": "error", "code": "rate_limited", "message": "Too many events; slow down."})
        return
    ex, ctl = state.executor, state.controller
    mid = getattr(msg, "id", None)
    try:
        if t == "ping":
            conn.add_rtt(msg.rtt)
            await conn.send({"type": "pong", "t": msg.t})
        elif t == "state":
            conn.profile_id, conn.page_id = msg.profile_id, msg.page_id
        elif t == "release_all":
            ctl.release_owner(conn.id)
        elif t == "macro_cancel":
            if conn.macro_task and not conn.macro_task.done():
                conn.macro_task.cancel()
        elif t == "auth":
            pass
        elif t == "key_down":
            ex.check_category("keyboard"); ctl.key_down(msg.key, conn.id)
        elif t == "key_up":
            ctl.key_up(msg.key, conn.id)          # always allowed: releasing is safe
        elif t == "tp_config":
            conn.engine.configure(msg.settings)
        elif t == "tp_move":
            ex.check_category("mouse"); conn.engine.move(msg.dx, msg.dy, msg.mode)
        elif t == "tp_scroll":
            ex.check_category("mouse"); conn.engine.scroll(msg.dx, msg.dy)
        elif t == "tp_click":
            ex.check_category("mouse")
            if msg.kind == "click": ctl.click(msg.button, 1, conn.id)
            elif msg.kind == "double": ctl.click(msg.button, 2, conn.id)
            elif msg.kind == "down": ctl.button_down(msg.button, conn.id)
            else: ctl.button_up(msg.button, conn.id)
        elif t == "macro_run":
            ex.check_category("macros"); start_macro(state, conn, msg.macro)
        elif t == "action":
            if msg.action.type == "macro":
                ex.check_category("macros")
                pid = msg.profile_id or conn.profile_id or state.profiles.active_id()
                macro = next((m for m in state.profiles.get(pid).macros if m.id == msg.action.macro_id), None)
                if macro is None:
                    raise ActionError("unknown_macro", f"Macro '{msg.action.macro_id}' does not exist.")
                start_macro(state, conn, macro)
            else:
                await ex.execute(msg.action, conn.id)
            await conn.send({"type": "result", "id": mid, "ok": True})
    except ActionError as e:
        await conn.send({"type": "result", "id": mid, "ok": False, "code": e.code, "error": e.message}
                        if t == "action" else {"type": "error", "code": e.code, "message": e.message})
    except ProfileError as e:
        await conn.send({"type": "result", "id": mid, "ok": False, "code": e.code, "error": e.message})
    except Exception as e:  # noqa: BLE001 - input backend failures must not kill the connection
        from host.input.backend import InputError
        text = str(e) if isinstance(e, InputError) else "Internal error while running the action"
        await conn.send({"type": "result", "id": mid, "ok": False, "code": "input_failed", "error": text}
                        if t == "action" else {"type": "error", "code": "input_failed", "message": text})


def start_macro(state, conn: Connection, macro) -> None:
    if conn.macro_task and not conn.macro_task.done():
        raise ActionError("macro_busy", "A macro is already running. Cancel it first.")
    conn.macro_task = asyncio.create_task(state.macros.run(macro, conn.id, conn.send))
