"""Input backends. The controller talks to this interface only."""
import sys


class InputError(Exception):
    pass


class InputBackend:
    name = "abstract"
    def key_down(self, name: str): raise NotImplementedError
    def key_up(self, name: str): raise NotImplementedError
    def type_text(self, text: str): raise NotImplementedError
    def mouse_move(self, dx: int, dy: int): raise NotImplementedError
    def mouse_button(self, button: str, down: bool): raise NotImplementedError
    def scroll(self, dx: int, dy: int): raise NotImplementedError
    def lock_workstation(self): raise NotImplementedError


class FakeBackend(InputBackend):
    """Records events. Used by the test suite (and safe on non-Windows machines)."""
    name = "fake"

    def __init__(self):
        self.events = []

    def key_down(self, name): self.events.append(("key_down", name))
    def key_up(self, name): self.events.append(("key_up", name))
    def type_text(self, text): self.events.append(("text", text))
    def mouse_move(self, dx, dy): self.events.append(("move", dx, dy))
    def mouse_button(self, button, down): self.events.append(("button", button, down))
    def scroll(self, dx, dy): self.events.append(("scroll", dx, dy))
    def lock_workstation(self): self.events.append(("lock",))


class DemoBackend(FakeBackend):
    """Simulated input for the public online demo: remembers the last events, controls nothing."""
    name = "demo"

    def __init__(self):
        from collections import deque
        self.events = deque(maxlen=100)


class UnavailableBackend(InputBackend):
    name = "unavailable"

    def _fail(self, *a, **k):
        raise InputError("Input control is only available when the host runs on Windows.")
    key_down = key_up = type_text = mouse_move = mouse_button = scroll = lock_workstation = _fail


def get_backend() -> InputBackend:
    if sys.platform == "win32":
        from host.input.windows_backend import WindowsBackend
        return WindowsBackend()
    return UnavailableBackend()
