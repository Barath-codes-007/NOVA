"""Single-use, expiring pairing codes (8 readable characters, shown as ABCD-EFGH).
A code exists only after the laptop owner asks for one. The same code works for LAN, Bluetooth and Internet pairing."""
import hmac
import threading
import time
from host.relay.hub import new_code as _gen, normalize


class PairingManager:
    MAX_ATTEMPTS = 5

    def __init__(self, ttl_fn):
        self._ttl = ttl_fn
        self._code = None
        self._expires = 0.0
        self._attempts = 0
        self._lock = threading.Lock()

    def new_code(self) -> str:
        with self._lock:
            self._code = _gen()
            self._expires = time.time() + self._ttl()
            self._attempts = 0
            return self._code

    def cancel(self) -> None:
        with self._lock:
            self._code = None

    def current(self):
        """(code, seconds_left) or (None, 0). For the host owner's display only."""
        with self._lock:
            left = int(self._expires - time.time())
            if self._code and left > 0:
                return self._code, left
            return None, 0

    def verify(self, code: str):
        """Returns (ok, reason). reason in ok/no_code/expired/locked/wrong."""
        with self._lock:
            if self._code is None:
                return False, "no_code"
            if time.time() > self._expires:
                self._code = None
                return False, "expired"
            if hmac.compare_digest(normalize(code), self._code):
                self._code = None  # single use
                return True, "ok"
            self._attempts += 1
            if self._attempts >= self.MAX_ATTEMPTS:
                self._code = None
                return False, "locked"
            return False, "wrong"
