"""Key name -> Windows virtual-key code."""
VK = {chr(c): c for c in range(0x41, 0x5B)}
VK = {k.lower(): v for k, v in VK.items()}
VK.update({str(i): 0x30 + i for i in range(10)})
VK.update({f"f{i}": 0x6F + i for i in range(1, 13)})
VK.update({
    "enter": 0x0D, "space": 0x20, "esc": 0x1B, "tab": 0x09, "backspace": 0x08, "delete": 0x2E,
    "insert": 0x2D, "home": 0x24, "end": 0x23, "pgup": 0x21, "pgdn": 0x22, "left": 0x25,
    "up": 0x26, "right": 0x27, "down": 0x28, "shift": 0xA0, "ctrl": 0xA2, "alt": 0xA4,
    "win": 0x5B, "capslock": 0x14, "printscreen": 0x2C, "minus": 0xBD, "equals": 0xBB,
    "lbracket": 0xDB, "rbracket": 0xDD, "semicolon": 0xBA, "quote": 0xDE, "comma": 0xBC,
    "period": 0xBE, "slash": 0xBF, "backslash": 0xDC, "backtick": 0xC0,
    # media keys (internal; used by MediaAction only)
    "media_play_pause": 0xB3, "media_next": 0xB0, "media_prev": 0xB1,
    "vol_up": 0xAF, "vol_down": 0xAE, "vol_mute": 0xAD,
})
EXTENDED = {"insert", "delete", "home", "end", "pgup", "pgdn", "left", "up", "right", "down",
            "win", "printscreen"}
