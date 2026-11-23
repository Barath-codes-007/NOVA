"""Input controller: tracks every held key/button so nothing can get stuck."""
import threading
import time
from host.input.backend import InputBackend, InputError
from host.input.vk import VK


class InputController:
    def __init__(self, backend: InputBackend, max_hold_fn=lambda: 60):
        self.backend, self.max_hold_fn = backend, max_hold_fn
        self.held_keys: dict[str, tuple[str, float]] = {}      # key -> (owner, since)
        self.held_buttons: dict[str, tuple[str, float]] = {}
        self.lock = threading.RLock()

    # --- keyboard -------------------------------------------------------
    def key_down(self, key, owner="local"):
        with self.lock:
            if key in self.held_keys:
                return
            if len(self.held_keys) >= 12:
                raise InputError("Too many keys held at once")
            self.backend.key_down(key)
            self.held_keys[key] = (owner, time.monotonic())

    def key_up(self, key, owner="local"):
        with self.lock:
            if key in self.held_keys:
                self.backend.key_up(key)
                del self.held_keys[key]

    def tap_key(self, key, owner="local"):
        with self.lock:
            if key in self.held_keys:      # e.g. sticky Shift is already down
                self.backend.key_up(key); self.backend.key_down(key)
                return
            self.backend.key_down(key)
            self.backend.key_up(key)

    def combo(self, keys, owner="local"):
        """Press keys in order, release in reverse. Keys already held stay held."""
        with self.lock:
            pressed = []
            try:
                for k in keys:
                    if k not in self.held_keys:
                        self.backend.key_down(k)
                        pressed.append(k)
            finally:
                for k in reversed(pressed):
                    self.backend.key_up(k)

    def media(self, name, steps=1):
        with self.lock:
            for _ in range(steps):
                self.backend.key_down(name); self.backend.key_up(name)

    def type_text(self, text):
        self.backend.type_text(text)

    # --- mouse ----------------------------------------------------------
    def move(self, dx, dy):
        if dx or dy:
            self.backend.mouse_move(dx, dy)

    def scroll(self, dx, dy):
        if dx or dy:
            self.backend.scroll(dx, dy)

    def button_down(self, button, owner="local"):
        with self.lock:
            if button not in self.held_buttons:
                self.backend.mouse_button(button, True)
                self.held_buttons[button] = (owner, time.monotonic())

    def button_up(self, button, owner="local"):
        with self.lock:
            if button in self.held_buttons:
                self.backend.mouse_button(button, False)
                del self.held_buttons[button]

    def click(self, button, count=1, owner="local"):
        with self.lock:
            for _ in range(count):
                self.backend.mouse_button(button, True)
                self.backend.mouse_button(button, False)

    # --- safety ---------------------------------------------------------
    def _release(self, pred) -> int:
        n = 0
        with self.lock:
            for k, (o, _) in list(self.held_keys.items()):
                if pred(o):
                    try: self.backend.key_up(k)
                    except InputError: pass
                    del self.held_keys[k]; n += 1
            for b, (o, _) in list(self.held_buttons.items()):
                if pred(o):
                    try: self.backend.mouse_button(b, False)
                    except InputError: pass
                    del self.held_buttons[b]; n += 1
        return n

    def release_owner(self, owner) -> int:
        return self._release(lambda o: o == owner)

    def release_all(self) -> int:
        return self._release(lambda o: True)

    def release_expired(self) -> int:
        limit = self.max_hold_fn()
        now = time.monotonic()
        expired = {o for _, (o, t) in list(self.held_keys.items()) if now - t > limit}
        expired |= {o for _, (o, t) in list(self.held_buttons.items()) if now - t > limit}
        # Release only the items that are individually too old.
        n = 0
        with self.lock:
            for k, (o, t) in list(self.held_keys.items()):
                if now - t > limit:
                    self.backend.key_up(k); del self.held_keys[k]; n += 1
            for b, (o, t) in list(self.held_buttons.items()):
                if now - t > limit:
                    self.backend.mouse_button(b, False); del self.held_buttons[b]; n += 1
        return n
