# Security model

| Threat | Mitigation |
|---|---|
| Stranger on the network sends input | Nothing is accepted without a **session token**. Tokens come only from pairing with a **6-digit, single-use code that exists only after the laptop owner asks for one**, expires (default 120 s) and is destroyed after 5 wrong tries. Pair requests are rate-limited per IP. |
| Token theft from disk | Host stores only SHA-256 hashes. Tokens are never logged. Sessions expire (default 7 days) and can be revoked instantly (closes live sockets, releases keys). |
| Reaching NOVA from the internet | Only loopback / private / link-local peers are served (`lan_only`, default on). NOVA never opens outbound connections or uses a cloud relay. |
| Malicious web page on the laptop (CSRF / DNS-rebinding) | `Host` header must be an IP, `localhost` or this machine's name; cross-origin `Origin` on state-changing requests and WebSockets is refused; owner-only endpoints require a **loopback** peer. Tokens travel in an `Authorization` header (not cookies). |
| Phone asks for something nasty | The schema has **no** shell, script or arbitrary-path action. Apps and folders run only from an allowlist the owner edits on the laptop (`shell=False`). Text ≤ 500 chars, macros ≤ 50 steps / 30 s of delay / 60 s run, no macro recursion. |
| Imported/shared profile contains code | Profiles are data validated by the same strict schema (`extra=forbid`); unknown fields, actions or versions are rejected. Colors are regex-validated; the UI never uses `innerHTML` for profile text. |
| Event floods | Per-connection token buckets (moves, keys, actions) and size/range limits. |
| Stuck keys | Per-owner tracking; release on disconnect, timeout (15 s idle), revoke, pause, shutdown, and a hold watchdog (default 60 s). |
| Owner wants it off *now* | **STOP NOVA** and **Pause input** in the host window; permission categories can be switched off individually. |

## Internet and Bluetooth additions
| Threat | Mitigation |
|---|---|
| Someone guesses a room code on the website | 8 characters from a 32-letter alphabet (~10¹²), single-use, expires after 10 min unused, per-IP rate limits, **and the receiver must approve** every phone (default answer: no). |
| Another visitor edits my profiles / sees my devices | Online mode gives each visitor private, in-memory profiles and shows them only their own device. |
| The website controlling a stranger's computer | It cannot: the website's receiver is just a page. Real PC control only happens through NOVA Host, which is **off by default** (`internet_enabled`, `bluetooth_enabled`), asks the owner to approve each Internet phone, and obeys the same permission categories and kill switch. |
| Bluetooth eavesdropping / rogue phone | App-level pairing (code or ticket) + token; optional OS-level pairing/encryption (`ble_require_os_pairing`). Pairing attempts are rate-limited per central; silent centrals are dropped (keys released) after 15 s. |
| Relay abuse | Forward allow-lists in both directions, schema validation on every phone message, size/rate limits, room cap. |

## Known limits (be aware)
* Traffic is **not encrypted** over plain HTTP (the Render website is HTTPS, so Internet mode is encrypted in transit). Anyone who can sniff your Wi-Fi could read a token. Use a trusted network, or enable HTTPS (`scripts/make_https_cert.md`).
* Windows does not let a normal process inject input into elevated (administrator) windows or the secure desktop (UAC, lock screen). Those actions fail with an error.
* A paired phone can do whatever the enabled categories allow, including typing text and sending shortcuts. Pair only your own devices and revoke old ones.
