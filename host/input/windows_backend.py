"""Windows input via the SendInput API (ctypes, no third-party packages)."""
import ctypes
from ctypes import wintypes
from host.input.backend import InputBackend, InputError
from host.input.vk import EXTENDED, VK

KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, KEYEVENTF_UNICODE = 0x1, 0x2, 0x4
MOUSEEVENTF_MOVE, MOUSEEVENTF_WHEEL, MOUSEEVENTF_HWHEEL = 0x1, 0x800, 0x1000
BUTTON_FLAGS = {"left": (0x2, 0x4), "right": (0x8, 0x10), "middle": (0x20, 0x40)}
ULONG_PTR = ctypes.c_size_t


class MOUSEINPUT(ctypes.Structure):
    _fields_ = [("dx", wintypes.LONG), ("dy", wintypes.LONG), ("mouseData", wintypes.DWORD),
                ("dwFlags", wintypes.DWORD), ("time", wintypes.DWORD), ("dwExtraInfo", ULONG_PTR)]


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [("wVk", wintypes.WORD), ("wScan", wintypes.WORD), ("dwFlags", wintypes.DWORD),
                ("time", wintypes.DWORD), ("dwExtraInfo", ULONG_PTR)]


class _U(ctypes.Union):
    _fields_ = [("mi", MOUSEINPUT), ("ki", KEYBDINPUT)]


class INPUT(ctypes.Structure):
    _fields_ = [("type", wintypes.DWORD), ("u", _U)]


def _kb(vk=0, scan=0, flags=0):
    i = INPUT(type=1)
    i.u.ki = KEYBDINPUT(vk, scan, flags, 0, 0)
    return i


def _ms(dx=0, dy=0, data=0, flags=0):
    i = INPUT(type=0)
    i.u.mi = MOUSEINPUT(dx, dy, data & 0xFFFFFFFF, flags, 0, 0)
    return i


class WindowsBackend(InputBackend):
    name = "windows-sendinput"

    def __init__(self):
        self.user32 = ctypes.windll.user32

    def _send(self, inputs):
        arr = (INPUT * len(inputs))(*inputs)
        if self.user32.SendInput(len(inputs), arr, ctypes.sizeof(INPUT)) != len(inputs):
            raise InputError("Windows blocked the input (is a elevated/secure window in front?)")

    def _key(self, name, up):
        vk = VK[name]
        flags = (KEYEVENTF_EXTENDEDKEY if name in EXTENDED else 0) | (KEYEVENTF_KEYUP if up else 0)
        self._send([_kb(vk, self.user32.MapVirtualKeyW(vk, 0), flags)])

    def key_down(self, name): self._key(name, False)
    def key_up(self, name): self._key(name, True)

    def type_text(self, text):
        events = []
        for ch in text:
            if ch == "\n":
                events += [_kb(VK["enter"]), _kb(VK["enter"], 0, KEYEVENTF_KEYUP)]
                continue
            if ch == "\t":
                events += [_kb(VK["tab"]), _kb(VK["tab"], 0, KEYEVENTF_KEYUP)]
                continue
            data = ch.encode("utf-16-le")
            for k in range(0, len(data), 2):
                unit = int.from_bytes(data[k:k + 2], "little")
                events += [_kb(0, unit, KEYEVENTF_UNICODE), _kb(0, unit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP)]
        if events:
            self._send(events)

    def mouse_move(self, dx, dy): self._send([_ms(dx, dy, 0, MOUSEEVENTF_MOVE)])

    def mouse_button(self, button, down):
        d, u = BUTTON_FLAGS[button]
        self._send([_ms(0, 0, 0, d if down else u)])

    def scroll(self, dx, dy):
        ev = []
        if dy: ev.append(_ms(0, 0, dy, MOUSEEVENTF_WHEEL))
        if dx: ev.append(_ms(0, 0, dx, MOUSEEVENTF_HWHEEL))
        if ev: self._send(ev)

    def lock_workstation(self):
        if not self.user32.LockWorkStation():
            raise InputError("Could not lock the workstation")
