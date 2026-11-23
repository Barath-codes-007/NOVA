"""Frontend checks. Need Node.js; the UI smoke test also needs `cd tests/js && npm install` (jsdom + esbuild)."""
import json
import os
import shutil
import socket
import subprocess
import threading
import time
from pathlib import Path

import pytest

JS = Path(__file__).parent / "js"
NODE = shutil.which("node")
needs_node = pytest.mark.skipif(not NODE, reason="Node.js not installed")


def _modules():
    p = os.environ.get("NOVA_JS_MODULES") or str(JS / "node_modules")
    return p if (Path(p) / "jsdom").exists() and (Path(p) / "esbuild").exists() else None


@needs_node
def test_js_logic_gestures_geometry_keys():
    r = subprocess.run([NODE, str(JS / "logic.test.mjs")], capture_output=True, text=True)
    assert r.returncode == 0, r.stdout + r.stderr


@needs_node
def test_js_transport_layer_bluetooth_link_and_failover():
    r = subprocess.run([NODE, str(JS / "transport.test.mjs")], capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stdout + r.stderr


@needs_node
def test_js_and_python_key_names_match():
    r = subprocess.run([NODE, str(JS / "logic.test.mjs"), "--keys"], capture_output=True, text=True)
    from shared.schemas.keys import KEY_NAMES
    names = json.loads([ln for ln in r.stdout.splitlines() if ln.startswith("[")][0])
    assert set(names) == set(KEY_NAMES)


@needs_node
@pytest.mark.skipif(_modules() is None, reason="jsdom/esbuild not installed (cd tests/js && npm install)")
def test_ui_smoke_against_live_host(tmp_path):
    import uvicorn
    from host.input.backend import FakeBackend
    from host.server.app import create_app
    from host.server.state import HostState
    backend = FakeBackend()
    state = HostState(tmp_path, backend)
    s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
    server = uvicorn.Server(uvicorn.Config(create_app(state), host="127.0.0.1", port=port, log_level="error"))
    t = threading.Thread(target=server.run, daemon=True); t.start()
    while not server.started:
        time.sleep(0.05)
    try:
        env = {**os.environ, "NOVA_JS_MODULES": _modules()}
        r = subprocess.run([NODE, str(JS / "ui_smoke.mjs"), f"http://127.0.0.1:{port}"], capture_output=True, text=True, env=env, timeout=90)
        assert r.returncode == 0, r.stdout + r.stderr
        out = json.loads(r.stdout.strip().splitlines()[-1])
        fails = [x for x in out["log"] if x.startswith("FAIL")]
        assert not fails and not out["errors"], json.dumps(out, indent=1)
        ev = backend.events
        assert ("key_down", "a") in ev and ("key_up", "a") in ev                       # keyboard tap
        assert ev.index(("key_down", "shift")) < ev.index(("key_down", "b"))             # sticky shift held for next key
        assert ("key_down", "ctrl") in ev and ("key_down", "c") in ev                    # combo button
        assert ("button", "left", True) in ev and ("button", "right", True) in ev        # tap + two-finger tap
        assert any(e[0] == "move" and e[1] > 0 for e in ev)                              # relative cursor motion
        assert ("key_down", "right") in ev                                               # presentation: next slide
        assert ("key_down", "media_play_pause") in ev                                    # media
        assert ev.count(("key_down", "a")) >= 2                                          # macro preview typed 'a' again
        assert not state.controller.held_keys and not state.controller.held_buttons      # nothing left stuck
        custom = state.profiles.get("general").pages[5]
        assert [b.label for b in custom.buttons] == ["Hi"]                               # layout edit autosaved
        assert [m.name for m in state.profiles.get("general").macros] == ["Smoke"]       # macro saved
    finally:
        server.should_exit = True; t.join(5)


@needs_node
@pytest.mark.skipif(_modules() is None, reason="jsdom/esbuild not installed (cd tests/js && npm install)")
def test_receive_and_transmit_end_to_end_through_the_relay(tmp_path):
    """Two real app instances (receiver page + phone) over a live relay: code, approval, cursor, typing, media, slides."""
    import uvicorn
    from host.server.app import create_app
    from host.server.state import HostState
    state = HostState(tmp_path, demo=True)
    s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
    server = uvicorn.Server(uvicorn.Config(create_app(state), host="127.0.0.1", port=port, log_level="error"))
    t = threading.Thread(target=server.run, daemon=True); t.start()
    while not server.started:
        time.sleep(0.05)
    try:
        env = {**os.environ, "NOVA_JS_MODULES": _modules()}
        r = subprocess.run([NODE, str(JS / "ui_online.mjs"), f"http://127.0.0.1:{port}"], capture_output=True, text=True, env=env, timeout=120)
        assert r.returncode == 0, r.stdout + r.stderr
        out = json.loads(r.stdout.strip().splitlines()[-1])
        fails = [x for x in out["log"] if x.startswith("FAIL")]
        assert not fails and not out["errors"], json.dumps(out, indent=1)
    finally:
        server.should_exit = True; t.join(5)
