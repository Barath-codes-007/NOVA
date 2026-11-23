import sys
import time
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from host.input.backend import FakeBackend  # noqa: E402
from host.server.app import create_app  # noqa: E402
from host.server.state import HostState  # noqa: E402


@pytest.fixture
def env(tmp_path):
    backend = FakeBackend()
    state = HostState(tmp_path, backend, extra_hosts=["testserver"])
    app = create_app(state)
    with TestClient(app, client=("127.0.0.1", 50000)) as local:
        remote = TestClient(app, client=("192.168.1.50", 50000))
        yield SimpleNamespace(state=state, backend=backend, app=app, local=local, remote=remote, dir=tmp_path)


def pair(client, state, name="Pixel"):
    code = state.pairing.new_code()
    r = client.post("/api/pair", json={"code": code, "device_name": name})
    assert r.status_code == 200, r.text
    return r.json()["token"]


def hdr(token):
    return {"Authorization": f"Bearer {token}"}


@contextmanager
def ws_session(client, token):
    with client.websocket_connect("/ws") as ws:
        ws.send_json({"type": "auth", "token": token})
        msg = ws.receive_json()
        assert msg["type"] == "authed", msg
        yield ws


def act(ws, action, id=1, **extra):
    ws.send_json({"type": "action", "id": id, "action": action, **extra})
    while True:
        m = ws.receive_json()
        if m["type"] == "result" and m["id"] == id:
            return m


def wait_for(cond, timeout=2.0):
    end = time.time() + timeout
    while time.time() < end:
        if cond():
            return True
        time.sleep(0.02)
    return False


@pytest.fixture
def token(env):
    return pair(env.remote, env.state)
