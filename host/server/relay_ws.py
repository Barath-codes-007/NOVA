"""WebSocket relay for NOVA Online: /relay/ws (receiver or transmitter)."""
import asyncio
import hmac
import json
import logging
import re
import secrets
import time
from fastapi import WebSocket, WebSocketDisconnect
from pydantic import ValidationError
from host.connection.manager import LIMITS
from host.profiles.store import first_error
from host.relay.hub import display, normalize, UNCLAIMED_TTL
from host.security.ratelimit import TokenBucket
from host.server.deps import origin_ok
from host.server.ws import _kind
from shared.protocol.messages import client_adapter

FORWARD_UP = {"ping", "action", "key_down", "key_up", "tp_move", "tp_scroll", "tp_click", "tp_config",
              "macro_run", "macro_cancel", "release_all"}
FORWARD_DOWN = {"result", "pong", "macro_status", "navigate", "input_state", "error", "transport_offer"}
MAX_CHARS = 8192
log = logging.getLogger('nova.relay')


def _name(v, default):
    s = re.sub(r"[\x00-\x1f\x7f<>]", "", str(v or "")).strip()[:40]
    return s or default


async def _send(ws, msg):
    try:
        await ws.send_json(msg)
    except Exception:  # noqa: BLE001 - peer already gone
        pass


async def _close(ws, code=1000):
    try:
        await ws.close(code=code)
    except Exception:  # noqa: BLE001
        pass


def register(app, state):
    hub = state.hub

    @app.websocket("/relay/ws")
    async def relay(ws: WebSocket):
        if not state.demo or not origin_ok(ws.headers.get("origin"), ws.headers.get("host", "")):
            await ws.close(code=4403)
            return
        await ws.accept()
        ip = ws.client.host if ws.client else "?"
        try:
            first = json.loads(await asyncio.wait_for(ws.receive_text(), 10))
            kind = first.get("type") if isinstance(first, dict) else None
        except (WebSocketDisconnect, asyncio.TimeoutError, ValueError):
            await _close(ws, 4400)
            return
        try:
            if kind in ("create", "reclaim"):
                await receiver_loop(state, hub, ws, first, ip)
            elif kind == "join":
                await tx_loop(state, hub, ws, first, ip)
            else:
                await _send(ws, {"type": "error", "code": "bad_request", "message": "Unknown first message"})
                await _close(ws, 4400)
        except WebSocketDisconnect:
            pass


async def end_room(hub, room, who_ended=None):
    if room.tx:
        await _send(room.tx, {"type": "ended"})
        await _close(room.tx, 4404)
    if room.receiver and room.receiver is not who_ended:
        await _send(room.receiver, {"type": "ended"})
        await _close(room.receiver)
    hub.remove(room)


async def receiver_loop(state, hub, ws, first, ip):
    if first["type"] == "create":
        if not state.relay_create_limiter.allow(ip):
            await _send(ws, {"type": "error", "code": "rate_limited", "message": "Too many new codes. Wait a moment."})
            await _close(ws, 4429)
            return
        try:
            room = hub.create(_name(first.get("name"), "Receiver"))
        except RuntimeError as e:
            await _send(ws, {"type": "error", "code": "busy", "message": str(e)})
            await _close(ws, 4503)
            return
    else:
        room = hub.get(first.get("code", ""))
        if not room or not hmac.compare_digest(room.secret, str(first.get("secret", ""))):
            await _send(ws, {"type": "error", "code": "gone", "message": "That session no longer exists."})
            await _close(ws, 4404)
            return
        if room.receiver is not None:
            await _close(room.receiver, 4409)
    room.receiver, room.last = ws, time.time()
    await _send(ws, {"type": "created", "code": display(room.code), "secret": room.secret, "state": room.state,
                     "tx_name": room.tx_name, "expires_in": hub.expires_in(room), "ttl": UNCLAIMED_TTL})
    if room.tx and first["type"] == "reclaim":
        await _send(room.tx, {"type": "peer_back"})
    last_rx = time.time()
    try:
        while True:
            # wake up in time to retire an unused code (security: codes do not live forever)
            wait = 60 if room.state != "waiting" else max(1, min(60, room.created + UNCLAIMED_TTL - time.time()))
            try:
                raw = await asyncio.wait_for(ws.receive_text(), wait)
            except asyncio.TimeoutError:
                if room.state == "waiting" and time.time() >= room.created + UNCLAIMED_TTL:
                    await _send(ws, {"type": "expired"})
                    hub.remove(room)
                    return
                if time.time() - last_rx > 60:
                    raise
                continue
            last_rx = room.last = time.time()
            if len(raw) > MAX_CHARS:
                continue
            try:
                m = json.loads(raw)
                t = m.get("type")
            except (ValueError, AttributeError):
                continue
            if t == "approve" and room.state == "pending" and room.tx:
                room.state, room.resume = "active", secrets.token_urlsafe(16)
                await _send(room.tx, {"type": "approved", "resume": room.resume, "receiver_name": room.name})
                await _send(ws, {"type": "active", "tx_name": room.tx_name})
            elif t == "deny" and room.state == "pending":
                tx, room.tx, room.state = room.tx, None, "waiting"
                if tx:
                    await _send(tx, {"type": "denied"})
                    await _close(tx, 4403)
            elif t == "end":
                await end_room(hub, room, who_ended=ws)
                await _send(ws, {"type": "ended"})
                return
            elif t in FORWARD_DOWN and room.state == "active" and room.tx:
                await _send(room.tx, m)
    except (WebSocketDisconnect, asyncio.TimeoutError):
        pass
    finally:
        if room.receiver is ws:
            room.receiver, room.last = None, time.time()
            if room.tx:
                await _send(room.tx, {"type": "peer_left"})


async def tx_loop(state, hub, ws, first, ip):
    async def fail(code, msg, close=4404):
        await _send(ws, {"type": "error", "code": code, "message": msg})
        await _close(ws, close)

    if not state.relay_join_limiter.allow(ip):
        return await fail("rate_limited", "Too many attempts. Wait a moment.", 4429)
    room = hub.get(first.get("code", ""))
    if not room:
        return await fail("bad_code", "No device is waiting with that code. It may have expired.")
    if room.receiver is None:
        return await fail("offline", "The receiving device is offline. Ask it for a new code.")
    name = _name(first.get("name"), "Phone")
    resume = str(first.get("resume") or "")
    resumed = bool(room.state == "active" and room.resume and resume and hmac.compare_digest(room.resume, resume))
    if resumed:
        if room.tx is not None:
            await _close(room.tx, 4409)
        room.tx, room.tx_name = ws, name
        await _send(ws, {"type": "approved", "resume": room.resume, "receiver_name": room.name})
        await _send(room.receiver, {"type": "peer_back", "tx_name": name})
    elif room.state == "waiting":
        room.tx, room.tx_name, room.state = ws, name, "pending"
        await _send(ws, {"type": "waiting", "receiver_name": room.name})
        await _send(room.receiver, {"type": "request", "name": name})
    else:
        return await fail("busy", "That code is already in use by another device.", 4409)

    buckets = {k: TokenBucket(*v) for k, v in LIMITS.items()}
    noticed = 0.0
    try:
        while True:
            raw = await asyncio.wait_for(ws.receive_text(), 20)      # phones ping every 3 s
            room.last = time.time()
            if len(raw) > MAX_CHARS:
                await _send(ws, {"type": "error", "code": "too_large", "message": "Message too large"})
                continue
            try:
                msg = client_adapter.validate_json(raw)
            except ValidationError as e:
                await _send(ws, {"type": "error", "code": "invalid_message", "message": f"Invalid message: {first_error(e)}"[:200]})
                continue
            if msg.type not in FORWARD_UP:
                continue
            if not buckets[_kind(msg.type)].allow():
                if time.time() - noticed > 1:
                    noticed = time.time()
                    await _send(ws, {"type": "error", "code": "rate_limited", "message": "Too many events; slow down."})
                continue
            if room.state != "active" or room.tx is not ws or room.receiver is None:
                await _send(ws, {"type": "error", "code": "not_ready", "message": "Waiting for the other device."})
                continue
            await _send(room.receiver, msg.model_dump(mode="json"))
    except (WebSocketDisconnect, asyncio.TimeoutError) as e:
        log.info('transmitter loop ended: %r', e)
    except Exception:  # noqa: BLE001 - never leave the room in a half state
        log.exception('relay transmitter loop failed')
    finally:
        if room.tx is ws:
            room.tx = None
            if room.state == "pending":
                room.state = "waiting"
                if room.receiver:
                    await _send(room.receiver, {"type": "request_cancelled"})
            elif room.receiver:
                await _send(room.receiver, {"type": "peer_left"})
