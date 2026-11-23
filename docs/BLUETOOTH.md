# Bluetooth (BLE) — how it works, and what is verified

**Status: implemented, unit-tested with simulated hardware, NOT yet run on a real PC + phone.**

## Design
A web page can only be a Bluetooth *central* (Web Bluetooth). So the roles are:

| | Role | Technology |
|---|---|---|
| NOVA Host on Windows | BLE **peripheral** (GATT server) | WinRT `GattServiceProvider` via the `winsdk` package |
| Phone / PC browser (Transmit) | BLE **central** | Web Bluetooth (Chrome / Edge) |

* Service `6e6f7661-0000-4000-8000-00805f9b34fb` ("nova"), RX characteristic (phone → host, write / write-without-response) and TX (host → phone, notify).
* JSON messages are split into small frames (`shared/protocol/framing.py` ⇄ `mobile/connection/framing.js`, identical test vectors) because one BLE packet is small.
* Same dispatcher as Wi-Fi: Bluetooth is just another way of delivering the same validated messages (`host/bluetooth/bridge.py`).
* Pairing: the 8-character code from the host (or a one-time *ticket* the host sends over an already-approved Internet session) → host issues a session token → later reconnects use the token.
* Phone side: outgoing **move/scroll deltas are merged while the radio is busy**, so latency never piles up; trackpad pacing drops to ~30 messages/s on Bluetooth.

## Requirements
Windows 10/11 with a Bluetooth 4.0+ adapter that supports the **peripheral role** (most modern ones do; some desktop dongles don't), `pip install winsdk` (in `requirements.txt`), Chrome/Edge on Android or Windows, and an **HTTPS** page (Web Bluetooth is blocked on plain `http://`). **iPhone/Safari has no Web Bluetooth.**

## Use
Host: tick **Bluetooth** in the NOVA Host window (or `python run_nova.py --bluetooth`), click **New pairing code**.
Phone: Transmit → *Bluetooth* → enter the code → pick the PC in the browser's list. Or in *Auto* mode tap the **Switch** banner.

## Honest caveats
* **Never run on real hardware by me.** Verified: framing, pairing, tickets, auth, dispatch, key release on disconnect, watchdog, rate limits, chunking (Python, with a simulated peripheral); BLE link, chunking, coalescing, disconnect and failover (JS, with a simulated GATT peripheral). Not verified: the WinRT calls in `winrt_peripheral.py`, Chrome's real chooser, real radio latency. Expect to debug that file on first run.
* "Smoother than the Internet" is plausible (no round trip to a server) but **not measured** — use the Status tab to compare real numbers on your devices.
* Default Bluetooth is app-level secure (single-use code + token) but the link itself is unencrypted. Turn on `ble_require_os_pairing` (host setting) to require Windows' own pairing and link-layer encryption.
* Windows advertises the PC's Bluetooth name; the Chrome chooser lists devices exposing the NOVA service.
