# WebSocket protocol (v2)

Connect to `/ws`, send `{"type":"auth","token":"…"}` within 10 s. Every message is JSON, ≤ 8 KB, and validated against `shared/protocol/messages.py`.

**Phone → host:** `auth`, `ping{t,rtt?}`, `state{profile_id,page_id}`, `action{id,action,profile_id?}`, `key_down{key}`, `key_up{key}`, `tp_move{dx,dy,mode}`, `tp_scroll{dx,dy}`, `tp_click{button,kind}`, `tp_config{settings}`, `macro_run{macro}`, `macro_cancel`, `release_all`.

**Host → phone:** `authed`, `pong{t}`, `result{id,ok,code?,error?}`, `macro_status{macro_id,state,step,total,message?}`, `navigate{target}`, `input_state{enabled}`, `error{code,message}`, `revoked`, `session_expired`.

Close codes: `4401` auth failed/expired, `4403` forbidden/revoked, `4408` idle timeout.

Actions (`type`): `key{key,mode}`, `combo{keys}`, `text{text}`, `mouse{button,kind}`, `media{command,steps}`, `app{app_id}`, `folder{folder_id}`, `system{command}`, `macro{macro_id}`, `page{target}`. Macro steps are the same minus `macro`, plus `delay{ms}`.

REST (Bearer token): `/api/bootstrap`, `/api/dashboard`, `/api/profiles[/{id}]` (+`/duplicate`, `/activate`, `/reset`), `/api/export`, `/api/import/{preview,commit}`, `/api/backup`, `/api/restore`, `/api/devices`, `/api/settings`, `/api/macros/validate`. Public: `/api/status`, `/api/whoami`, `/api/pair`. Loopback only: `/api/local-session`, `/api/local/pairing`, `/api/local/input`.

## Relay (`/relay/ws`, online mode only)
First message: receiver `{"type":"create","name"}` / `{"type":"reclaim","code","secret"}`; phone `{"type":"join","code","name","resume"?}`.
Receiver ← relay: `created{code,secret,expires_in}`, `request{name}`, `request_cancelled`, `active`, `peer_left`, `peer_back`, `expired`, `ended`, `error`, plus the phone's validated input messages. Receiver → relay: `approve`, `deny`, `end`, `keepalive`, and replies `result`, `pong`, `macro_status`, `navigate`, `input_state`, `error`, `transport_offer`.
Phone ← relay: `waiting`, `approved{resume}`, `denied`, `peer_left`, `peer_back`, `ended`, `error`, and the receiver's replies. Phone → relay: the same input messages as the LAN socket (`ping`, `action`, `key_down/up`, `tp_*`, `macro_run/cancel`, `release_all`).

## Bluetooth (GATT)
Service/characteristic UUIDs in `shared/protocol/ble.py`; framing in `shared/protocol/framing.py`. First message `{"type":"pair","code","name"}` or `{"type":"auth","token"}` → `authed{token?}`; afterwards the same messages as the LAN socket.
