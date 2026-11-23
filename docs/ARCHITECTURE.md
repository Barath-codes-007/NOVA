# Architecture

```
 Phone (browser / PWA)                         Laptop (Windows)
┌──────────────────────────┐   HTTP + WebSocket   ┌───────────────────────────────────────────┐
│ mobile/                  │  (local network)     │ host/                                     │
│  app/       boot, shell  │◄────────────────────►│  server/     REST + WS + guards           │
│  connection/ NovaClient  │                      │  security/   pairing, sessions, rate limit│
│  controls/   deck        │                      │  actions/    validate + execute           │
│  touchpad/   gestures    │                      │  macros/     limited sequence runner      │
│  layout_editor/ studio   │                      │  touchpad/   speed/accel/scroll engine    │
│  pages/      dashboard…  │                      │  input/      InputController ─► backend   │
│  profiles/   store, undo │                      │              (Windows SendInput / fake)   │
└──────────────────────────┘                      │  profiles/   SQLite store, import/export  │
          ▲                                       │  storage/    config.json, SQLite          │
          │ same schemas                          │  desktop_ui/ tkinter owner window         │
          ▼                                       └───────────────────────────────────────────┘
 shared/schemas  (actions, profile, keys)   shared/protocol (WebSocket messages)
```

## Principles
* **One schema, two ends.** `shared/schemas` (Pydantic) defines every action, profile and message. The host validates everything; the phone never sends anything that isn't in the schema. There is no shell/script action.
* **Transport-independent control logic.** `host/connection/transport.py` describes transports; actions, input and macros never touch sockets. Wi-Fi/WebSocket is implemented; Bluetooth is a documented, *unimplemented* placeholder.
* **Safety in one place.** `InputController` records every held key/button with an owner. Disconnect, revoke, kill switch, shutdown and a per-key watchdog all release through it.
* **Thin hot path.** Trackpad deltas are batched to one message per animation frame, clamped, rate-limited, and turned into integer `SendInput` moves with sub-pixel carry.

## Data
* `%APPDATA%\NOVA\config.json` – host settings (validated, atomic writes, corrupt file kept as `.corrupt.json`).
* `%APPDATA%\NOVA\nova.db` – SQLite: devices (token hashes only), profiles (validated JSON), active profile.
* `%APPDATA%\NOVA\backups\` – automatic copy of all profiles before every restore.

## Request flow (button tap)
1. `controls/deck.js` pointer handler → `client.action(action)` → `{"type":"action","id":7,"action":{…}}`
2. `server/ws.py` → rate limit → Pydantic validation → `ActionExecutor.check` (kill switch + permission category)
3. `ActionExecutor.execute` → `InputController` → backend → Windows `SendInput`
4. `{"type":"result","id":7,"ok":true}` (or a readable error) back to the phone.

## Transports (v2)
```
 phone page ── LanLink ───────────── /ws ───────────────────────────┐
            ── RelayLink ── /relay/ws (website) ── relay hub ── Receiver page (web workspace)
            │                                          └──────── NOVA Host (outbound, approved)  ─► dispatch ─► Windows input
            ── BleLink ── GATT ── BleBridge (WinRT peripheral) ─────────────────────────────────────► dispatch ─► Windows input
```
* `NovaClient` (mobile/connection/client.js) keeps several **links** alive, sends over the best one (Bluetooth → Wi-Fi → Internet), keeps the others as warm standby, **fails over instantly** when the active link drops and recovers in the background. Modes: *Auto*, or strictly *Bluetooth / Wi-Fi / Internet*.
* Every receiver implements the same message set. NOVA Host (real OS input) reuses `dispatch()` for Wi-Fi, Bluetooth and Internet; the website's web receiver implements it on-page (virtual cursor, typing, media, slides).
* `host/services.py` starts/stops Bluetooth and the Internet bridge to match owner settings.
