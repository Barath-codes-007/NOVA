"""Factory profiles. Built as plain dicts, then validated by the Profile schema."""
from shared.schemas.profile import Profile

_n = [0]


def _id():
    _n[0] += 1
    return f"b{_n[0]}"


def K(key, mode="tap"): return {"type": "key", "key": key, "mode": mode}
def C(*keys): return {"type": "combo", "keys": list(keys)}
def SYS(c): return {"type": "system", "command": c}
def MED(c): return {"type": "media", "command": c}
def APP(a): return {"type": "app", "app_id": a}


def btn(label, x, y, action=None, w=1, h=1, icon="", **kw):
    return {"id": _id(), "label": label, "icon": icon, "x": x, "y": y, "w": w, "h": h, "action": action, **kw}


def grid(items, cols):
    """items: (label, action, w, icon, h). Flow left-to-right, wrap by cols."""
    out, x, y, rowh = [], 0, 0, 1
    for it in items:
        label, action, w, icon, h = (list(it) + [None, 1, "", 1][len(it) - 1:])[:5] if len(it) < 5 else it
        if x + w > cols:
            x, y, rowh = 0, y + rowh, 1
        out.append(btn(label, x, y, action, w, h, icon))
        x += w
        rowh = max(rowh, h)
    return out, y + rowh


def keyboard_page():
    mods = {"shift", "ctrl", "alt", "win"}
    rows = [
        [(c, c) for c in "1234567890"],
        [(c, c) for c in "qwertyuiop"],
        [(c, c) for c in "asdfghjkl"] + [("⌫", "backspace")],
        [("⇧", "shift")] + [(c, c) for c in "zxcvbnm"] + [(".", "period"), ("⏎", "enter")],
        [("Ctrl", "ctrl"), ("Alt", "alt"), ("Space", "space", 4), ("←", "left"), ("↓", "down"), ("↑", "up"), ("→", "right")],
        [("Esc", "esc"), ("Tab", "tab"), ("Win", "win"), ("Caps", "capslock"), ("Del", "delete"), ("Home", "home"),
         ("End", "end"), ("PgUp", "pgup"), ("PgDn", "pgdn"), ("Ins", "insert")],
        [(f"F{i}", f"f{i}") for i in range(1, 11)],
        [("F11", "f11"), ("F12", "f12"), ("PrtSc", "printscreen"), ("Copy", C("ctrl", "c")), ("Paste", C("ctrl", "v")),
         ("Cut", C("ctrl", "x")), ("Undo", C("ctrl", "z")), ("Redo", C("ctrl", "y")), ("Save", C("ctrl", "s")),
         ("All", C("ctrl", "a"))],
        [("`", "backtick"), ("-", "minus"), ("=", "equals"), ("[", "lbracket"), ("]", "rbracket"), (";", "semicolon"),
         ("'", "quote"), ("\\", "backslash"), (",", "comma"), ("/", "slash")],
    ]
    buttons = []
    for y, row in enumerate(rows):
        x = 0
        for item in row:
            label, what = item[0], item[1]
            w = item[2] if len(item) > 2 else 1
            action = what if isinstance(what, dict) else K(what, "toggle" if what in mods else "tap")
            buttons.append(btn(label, x, y, action, w))
            x += w
    return {"id": "keyboard", "name": "Keyboard", "icon": "keyboard", "cols": 10, "rows": len(rows), "buttons": buttons}


def trackpad_page():
    return {"id": "trackpad", "name": "Trackpad", "icon": "trackpad", "kind": "trackpad", "cols": 6, "rows": 6, "buttons": []}


def media_page():
    b = [btn("Prev", 0, 0, MED("prev"), 2, 2, "prev"), btn("Play/Pause", 2, 0, MED("play_pause"), 2, 2, "play_pause"),
         btn("Next", 4, 0, MED("next"), 2, 2, "next"), btn("Vol −", 0, 2, MED("vol_down"), 2, 1, "vol_down"),
         btn("Mute", 2, 2, MED("mute"), 2, 1, "mute"), btn("Vol +", 4, 2, MED("vol_up"), 2, 1, "vol_up"),
         btn("Volume", 0, 3, None, 6, 1, "vol_up", kind="volume")]
    return {"id": "media", "name": "Media", "icon": "music", "cols": 6, "rows": 4, "buttons": b}


def productivity_page():
    items = [("Desktop", SYS("show_desktop"), 2, "monitor"), ("Windows", SYS("switch_window"), 2, "window"),
             ("Overview", SYS("task_view"), 2, "layers"), ("Screenshot", SYS("screenshot"), 2, "camera"),
             ("Lock", SYS("lock"), 2, "lock"), ("Browser", SYS("open_browser"), 2, "globe"),
             ("Notepad", APP("notepad"), 2, "app"), ("Calculator", APP("calculator"), 2, "app"),
             ("Copy", C("ctrl", "c"), 2, "copy"), ("Paste", C("ctrl", "v"), 2, "clipboard"),
             ("Undo", C("ctrl", "z"), 2, "undo"), ("Save", C("ctrl", "s"), 2, "save")]
    b, rows = grid(items, 6)
    return {"id": "productivity", "name": "Productivity", "icon": "briefcase", "cols": 6, "rows": rows, "buttons": b}


def presentation_page():
    b = [btn("Next", 0, 0, K("right"), 4, 3, "next"), btn("Previous", 4, 0, K("left"), 2, 3, "prev"),
         btn("Start", 0, 3, K("f5"), 2, 1, "play"), btn("From current", 2, 3, C("shift", "f5"), 2, 1, "play_circle"),
         btn("Exit", 4, 3, K("esc"), 2, 1, "x"), btn("Black", 0, 4, K("b"), 2, 1, "moon"),
         btn("White", 2, 4, K("w"), 2, 1, "sun"), btn("Timer", 4, 4, None, 2, 1, "clock", kind="timer")]
    return {"id": "presentation", "name": "Presentation", "icon": "presentation", "cols": 6, "rows": 5, "buttons": b}


def custom_page():
    return {"id": "custom", "name": "Custom Deck", "icon": "grid", "cols": 6, "rows": 6, "buttons": []}


def coding_page():
    items = [("Save", C("ctrl", "s")), ("Undo", C("ctrl", "z")), ("Redo", C("ctrl", "shift", "z")), ("Find", C("ctrl", "f")),
             ("Palette", C("ctrl", "shift", "p")), ("Open", C("ctrl", "p")), ("Terminal", C("ctrl", "backtick")),
             ("Sidebar", C("ctrl", "b")), ("Comment", C("ctrl", "slash")), ("Run", K("f5")), ("Stop", C("shift", "f5")),
             ("Break", K("f9")), ("Over", K("f10")), ("Into", K("f11")), ("Format", C("shift", "alt", "f"))]
    b, rows = grid([(l, a, 1, "code") for l, a in items], 5)
    return {"id": "code", "name": "Code", "icon": "code", "cols": 5, "rows": rows, "buttons": b}


def study_page():
    items = [("Find", C("ctrl", "f"), 1, "search"), ("Zoom +", C("ctrl", "equals"), 1, "plus"), ("Zoom −", C("ctrl", "minus"), 1, "minus"),
             ("Full", K("f11"), 1, "monitor"), ("Copy", C("ctrl", "c"), 1, "copy"), ("Paste", C("ctrl", "v"), 1, "clipboard"),
             ("Shot", SYS("screenshot"), 1, "camera"), ("Lock", SYS("lock"), 1, "lock")]
    b, rows = grid(items, 4)
    return {"id": "study", "name": "Study", "icon": "book", "cols": 4, "rows": rows, "buttons": b}


def gaming_page():
    h = lambda k: K(k, "hold")
    items = [("Q", h("q")), ("W", h("w")), ("E", h("e")), ("R", h("r")), ("F", h("f")), ("Tab", h("tab")),
             ("⇧", h("shift")), ("A", h("a")), ("S", h("s")), ("D", h("d")), ("Space", h("space"), 2),
             ("Ctrl", h("ctrl"), 2), ("1", K("1")), ("2", K("2")), ("3", K("3")), ("4", K("4")),
             ("←", h("left")), ("↑", h("up")), ("↓", h("down")), ("→", h("right")), ("Esc", K("esc"), 2)]
    b, rows = grid([(i[0], i[1], i[2] if len(i) > 2 else 1, "") for i in items], 6)
    return {"id": "gaming", "name": "Gaming", "icon": "zap", "cols": 6, "rows": rows, "buttons": b}


DEFAULT_GESTURES = {
    "swipe3_up": C("win", "tab"), "swipe3_down": C("win", "d"),
    "swipe3_left": C("alt", "right"), "swipe3_right": C("alt", "left"),
    "pinch_out": C("ctrl", "equals"), "pinch_in": C("ctrl", "minus"),
}

LAYOUTS = {
    "general": ("General", [keyboard_page, trackpad_page, media_page, productivity_page, presentation_page, custom_page]),
    "coding": ("Coding", [keyboard_page, trackpad_page, coding_page, media_page, custom_page]),
    "study": ("Study", [trackpad_page, study_page, media_page, keyboard_page]),
    "media": ("Media", [media_page, trackpad_page, keyboard_page]),
    "presentation": ("Presentation", [presentation_page, trackpad_page, media_page, keyboard_page]),
    "gaming": ("Gaming", [gaming_page, trackpad_page, media_page, keyboard_page]),
    "custom": ("Custom", [keyboard_page, trackpad_page, custom_page]),
}


def build_profile(pid: str) -> Profile:
    name, makers = LAYOUTS[pid]
    return Profile.model_validate({"id": pid, "name": name, "pages": [m() for m in makers],
                                   "gestures": DEFAULT_GESTURES})


def default_profiles() -> list[Profile]:
    return [build_profile(pid) for pid in LAYOUTS]
