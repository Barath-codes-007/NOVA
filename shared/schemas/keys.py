"""Canonical key names shared by host and mobile."""
LETTERS = [chr(c) for c in range(ord("a"), ord("z") + 1)]
DIGITS = [str(i) for i in range(10)]
FKEYS = [f"f{i}" for i in range(1, 13)]
NAMED = ["enter", "space", "esc", "tab", "backspace", "delete", "insert", "home", "end",
         "pgup", "pgdn", "up", "down", "left", "right", "shift", "ctrl", "alt", "win",
         "capslock", "printscreen", "minus", "equals", "lbracket", "rbracket", "semicolon",
         "quote", "comma", "period", "slash", "backslash", "backtick"]
KEY_NAMES = frozenset(LETTERS + DIGITS + FKEYS + NAMED)
MODIFIERS = frozenset({"shift", "ctrl", "alt", "win"})
ALIASES = {"control": "ctrl", "windows": "win", "meta": "win", "cmd": "win", "super": "win",
           "return": "enter", "escape": "esc", "del": "delete", "ins": "insert",
           "pageup": "pgup", "pagedown": "pgdn", "prtsc": "printscreen", "caps": "capslock",
           " ": "space", "-": "minus", "=": "equals", "[": "lbracket", "]": "rbracket",
           ";": "semicolon", "'": "quote", ",": "comma", ".": "period", "/": "slash",
           "\\": "backslash", "`": "backtick"}


def normalize_key(name: str) -> str:
    n = name.strip().lower() if name.strip() else name
    n = ALIASES.get(n, n)
    if n not in KEY_NAMES:
        raise ValueError(f"Unknown key '{name}'")
    return n
