"""NOVA Host entry point.   python -m host.main [--headless] [--port N] [--data-dir DIR]"""
import argparse
import atexit
import os
import socket
import sys
import threading
import time

import uvicorn

from host.server.app import create_app
from host.server.state import HostState


def lan_ip() -> str:
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))   # no packet is sent; this just selects the LAN interface
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


def console_approver(state) -> None:
    """Headless mode: ask the owner in the terminal before an Internet phone may connect."""
    shown = set()
    while True:
        for item in list(state.pending_approvals):
            if item["id"] in shown:
                continue
            shown.add(item["id"])
            ans = input(f"\n  {item['text']}  [y/N] ").strip().lower()
            state.resolve_approval(item["id"], ans in ("y", "yes"))
        time.sleep(0.5)


def build_server(state: HostState) -> uvicorn.Server:
    kw = {}
    cert, key = state.data_dir / "cert.pem", state.data_dir / "key.pem"
    if cert.exists() and key.exists():           # optional HTTPS (enables PWA install / wake lock on phones)
        kw = {"ssl_certfile": str(cert), "ssl_keyfile": str(key)}
    return uvicorn.Server(uvicorn.Config(create_app(state), host="0.0.0.0", port=state.settings.port, log_level="warning", **kw))


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="NOVA Host")
    ap.add_argument("--headless", action="store_true", help="no window; console only")
    ap.add_argument("--demo", action="store_true", help="online demo: simulated input, open to visitors (for Render)")
    ap.add_argument("--bluetooth", action="store_true", help="enable the Bluetooth LE transport (saved)")
    ap.add_argument("--internet", metavar="URL", help="receive over the Internet through your NOVA website, e.g. https://nova.onrender.com (saved)")
    ap.add_argument("--port", type=int)
    ap.add_argument("--data-dir")
    args = ap.parse_args(argv)

    demo = args.demo or os.environ.get("NOVA_DEMO") == "1"
    state = HostState(args.data_dir, demo=demo)
    if os.environ.get("PORT"):                    # hosting platforms (Render) tell us which port to use
        state.settings = state.settings.model_copy(update={"port": int(os.environ["PORT"])})
    if demo:
        args.headless = True
        print(f"NOVA DEMO MODE on port {state.settings.port}: input is simulated; nothing is controlled.")
    elif args.port:
        state.update_settings({"port": args.port})
    patch = {}
    if args.bluetooth:
        patch["bluetooth_enabled"] = True
    if args.internet:
        patch.update(internet_enabled=True, internet_url=args.internet)
    if patch:
        state.update_settings(patch)
    atexit.register(state.shutdown)               # keys are always released on exit
    server = build_server(state)
    scheme = "https" if (state.data_dir / "cert.pem").exists() else "http"
    url = f"{scheme}://{lan_ip()}:{state.settings.port}"
    code = state.pairing.new_code()
    code = code[:4] + "-" + code[4:]
    print(f"\n  NOVA Host '{state.settings.host_name}'\n  Phone URL : {url}\n  Pair code : {code}  (single use, expires in {state.settings.pairing_ttl_seconds}s)\n  Data dir  : {state.data_dir}\n")

    def start_services():                      # once the server (and its event loop) is up
        while not server.started:
            time.sleep(0.1)
        state.run_async(state.services.apply())
        if args.headless or demo:
            threading.Thread(target=console_approver, args=(state,), daemon=True).start()

    threading.Thread(target=start_services, daemon=True).start()
    window = None
    if not args.headless:
        try:
            from host.desktop_ui.window import HostWindow
            thread = threading.Thread(target=server.run, daemon=True)
            thread.start()
            while not server.started and thread.is_alive():
                time.sleep(0.05)
            if not thread.is_alive():
                print("Server failed to start (is the port already in use?)", file=sys.stderr)
                return 1
            window = HostWindow(state, url, lambda: setattr(server, "should_exit", True))
        except ImportError:
            print("tkinter is not available; running headless.")
    if window:
        window.run()
        server.should_exit = True
        thread.join(3)
    else:
        try:
            server.run()
        except KeyboardInterrupt:
            pass
    state.shutdown()
    return 0


if __name__ == "__main__":
    sys.exit(main())
