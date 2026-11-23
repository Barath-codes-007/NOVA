<div align="center">

# N O V A
**Neural Operating & Virtual Access**

*Your Phone. Your Controls. Your Laptop.*

Developer: **Barath**

</div>

NOVA turns your phone into a programmable keyboard, trackpad, media controller, macro deck and presentation remote for your Windows laptop — over your own Wi-Fi, with no cloud and no internet needed.

> `docs/screenshots/` — add screenshots here: `deck.png`, `trackpad.png`, `studio.png`, `macros.png`, `dashboard.png`.

## What's new: Receive / Transmit, QR, Bluetooth, Auto
NOVA now works two ways:

* **On your own network (and Bluetooth)** — NOVA Host on a Windows PC; your phone controls the *real* mouse and keyboard.
* **As a website (Render)** — open the site on two devices, pick **Receive** on one (it shows a **code and QR**) and **Transmit** on the other (type the code or **scan the QR**). The receiver approves, then the phone controls it. On a plain website the receiver is a *controllable page* (cursor, typing, media, slides) — a browser cannot move the PC's real cursor. For real PC control run NOVA Host and connect to your website with `--internet https://your-site.onrender.com`.

**Connection choice:** *Auto* (best available + instant failover), *Bluetooth*, or *Internet / Wi-Fi*. Auto connects immediately, then offers a one-tap switch to Bluetooth when the receiver supports it, keeps the old link as standby and falls back by itself if Bluetooth drops.

Extras: a **Connection Doctor** (tells you exactly why a transport is unavailable), live latency graph per link, adaptive send rate, receiver-side approval + pause, one-time Bluetooth tickets.

## Features
* **Customizable deck** – every key is a button you can add, move, resize, recolor, relabel, re-icon and assign any approved action to; multiple pages; undo/redo; separate safe *control* and *edit* modes.
* **Default pages** – Keyboard (A–Z, 0–9, F1–F12, arrows, Home/End/PgUp/PgDn, Ins, Caps, PrtSc, sticky Shift/Ctrl/Alt/Win, copy/paste…), Trackpad, Media, Productivity, Presentation, Custom Deck.
* **Trackpad** – relative cursor, acceleration, tap-to-click, two-finger right-click and scroll, drag lock, precision/fast modes, three-finger swipes, pinch, double-tap/long-press actions, live tuning.
* **Action system** – key, combo, text, mouse, media, allowed app, allowed folder, system, macro, page. No shell/script action exists.
* **Macro Studio** – ordered steps + delays, validation and limits, real preview, status, assign to buttons.
* **Profiles** – General, Coding, Study, Media, Presentation, Gaming, Custom; create / rename / duplicate / delete / reset / import / export / backup / restore; stored in SQLite.
* **Dashboard** – status, host, transport, uptime, *measured* latency and jitter, reconnection, active profile/page, paired devices, revoke.
* **Security** – pairing codes, hashed session tokens, expiry, revocation, LAN-only, rate limits, permission categories, app allowlist, kill switch. See `docs/SECURITY.md`.
* **Desktop host window** – pairing code, devices, pause input, start-with-Windows, STOP.

## Deploy the website on Render (free tier works)
1. Push this folder to GitHub (see below). 2. On render.com: **New → Blueprint**, pick the repo (it reads `render.yaml`), **Apply**. (Or New → Web Service: build `pip install -r requirements.txt`, start `python run_nova.py --headless --demo`, env `NOVA_DEMO=1`.)
3. Open `https://<your-service>.onrender.com` on both devices. Free services sleep after ~15 min idle (first load ≈ 30–60 s).
Online mode keeps everything in memory (no database to manage; visitors get private profiles that reset on restart). It never controls the Render server — it only relays between your two devices.

## Put it on GitHub
```
git init && git add . && git commit -m "NOVA"
git branch -M main
git remote add origin https://github.com/<you>/NOVA.git
git push -u origin main
```

## Install and run (Windows 10/11, Python 3.11+)
```bat
scripts\setup_windows.bat     :: once
scripts\run_host.bat          :: every time (or:  python run_nova.py)
```
1. The NOVA Host window shows an address like `http://192.168.1.23:8765` and a pairing code (also printed in the console).
2. On your phone (same Wi-Fi) open that address in Chrome. Allow Python through Windows Firewall if prompted (Private networks).
3. Enter the code. Done — it only works once and expires; click *New pairing code* to pair another phone.
4. Open the same address on the laptop as `http://127.0.0.1:8765` to use the full studio with owner rights (settings, allowlists, revoking).

`python -m host.main --headless` runs without a window.

### Windows executable
`scripts\build_exe.bat` runs PyInstaller (`dist\NOVA-Host\NOVA-Host.exe`). **I could not run this build here — build and test it on Windows before sharing.**

### Install as an app (PWA)
Browsers only allow PWA install and the screen wake-lock on HTTPS. Over plain `http://` use *Add to Home screen* (a shortcut). For true install see `scripts/make_https_cert.md`.

## Troubleshooting
| Problem | Fix |
|---|---|
| Phone can't open the address | Same Wi-Fi? Router "client isolation"/guest network off? Windows Firewall → allow Python on **Private** networks. |
| "Host unavailable" | NOVA Host isn't running or the IP changed — use the address it prints now. |
| "Pairing is closed / expired" | Click *New pairing code* on the laptop. |
| Keys do nothing in one app | Windows blocks input into **administrator** windows and the lock/UAC screens unless NOVA runs as admin (not recommended). |
| Cursor too fast/slow | Trackpad → *Tune*, or Settings → Touchpad. Windows' own "enhance pointer precision" also applies. |

## Verification status (honest)
| Area | State |
|---|---|
| Host logic, security, relay, Bluetooth bridge, Internet host bridge, profiles, macros, settings | **133 automated tests passed** in my Linux sandbox (`pytest`), using recording/simulated input and a simulated BLE peripheral. The relay and the Internet host bridge are tested against a *real running server*. |
| JS: gestures, geometry, framing (same vectors as Python), QR generate→scan round trip, Bluetooth link (fake GATT), Auto mode, failover, merging | **32 Node checks passed.** |
| Apps in a simulated browser (jsdom) | LAN host UI end-to-end; **two app instances (receiver + phone) through the live relay**: code + QR, approval, cursor, typing with sticky Shift, Ctrl+A, media, slideshow, pause, honest "can't do that" errors, session end. jsdom is not a phone browser. |
| **Real Windows input** (`SendInput`) | **Not run on Windows.** |
| **Real Bluetooth** (WinRT GATT server, Chrome Web Bluetooth, radio latency) | **Not run on hardware.** `docs/BLUETOOTH.md` lists what is and isn't verified. |
| QR **camera** scanning on real phones, host window (tkinter), start-with-Windows, `.exe` build, Render deployment itself | **Not run** (QR encode/decode logic is tested; the camera path is not). |

Run the tests yourself: `scripts/run_tests.sh` (UI tests need `cd tests/js && npm install`).

## Known limitations
* HTTP is unencrypted; use a trusted network or enable HTTPS.
* Windows can't report the current volume or media state, so the volume slider is relative (re-centres) and the media page says so.
* Three-finger (not one-finger) swipes, because one finger moves the cursor.
* Seeded allowlist contains Notepad and Calculator; edit under Settings → Security on the laptop.
* iPhone/Safari: no Web Bluetooth (use Internet/Wi-Fi). Bluetooth needs Chrome/Edge and an HTTPS page.
* Layout Studio is drag/resize on a grid (no free-form pixel placement).

## Roadmap
Measured Bluetooth-vs-Internet benchmarks · tray icon · multi-monitor absolute mouse mode · macOS/Linux host backends · per-app auto profile switching.

## Project layout
`host/` (server, security, input, actions, macros, touchpad, profiles, storage, desktop_ui) · `mobile/` (PWA) · `shared/` (schemas, protocol) · `tests/` · `docs/` · `scripts/`

🌐 Deployment

NOVA is deployed using Render.

Live URL: https://nova-pjyn.onrender.com

## License
MIT — see `LICENSE`. © 2026 Barath.
