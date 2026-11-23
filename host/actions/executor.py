"""Executes validated actions. Never runs arbitrary commands: apps/folders come from a host-side allowlist."""
import asyncio
import os
import subprocess
import sys
import webbrowser
from host.input.backend import InputError

CATEGORY = {"key": "keyboard", "combo": "keyboard", "text": "text", "mouse": "mouse", "media": "media",
            "app": "apps", "folder": "apps", "system": "system", "macro": "macros"}
MEDIA_KEYS = {"play_pause": "media_play_pause", "next": "media_next", "prev": "media_prev",
              "vol_up": "vol_up", "vol_down": "vol_down", "mute": "vol_mute"}
SYSTEM_COMBOS = {"show_desktop": ["win", "d"], "screenshot": ["win", "shift", "s"],
                 "switch_window": ["alt", "tab"], "task_view": ["win", "tab"]}


class ActionError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code, self.message = code, message


def _default_opener(path):
    if hasattr(os, "startfile"):
        os.startfile(path)  # noqa: S606 - path comes from the host owner's allowlist only
    else:
        raise OSError("Opening folders is only supported on Windows")


class ActionExecutor:
    def __init__(self, state):
        self.s = state
        # Indirections so tests never launch real programs.
        self.popen = subprocess.Popen
        self.open_path = _default_opener
        self.open_browser = lambda: webbrowser.open_new("about:blank")

    def check(self, action) -> None:
        if not self.s.input_enabled:
            raise ActionError("input_paused", "Input is paused on the laptop.")
        cat = CATEGORY.get(action.type)
        if cat and not self.s.settings.permissions.allows(cat):
            raise ActionError("permission_denied", f"'{cat}' actions are turned off on the host.")

    def check_category(self, cat: str) -> None:
        if not self.s.input_enabled:
            raise ActionError("input_paused", "Input is paused on the laptop.")
        if not self.s.settings.permissions.allows(cat):
            raise ActionError("permission_denied", f"'{cat}' actions are turned off on the host.")

    async def execute(self, action, owner: str = "local", in_macro: bool = False) -> None:
        self.check(action)
        ctl, t = self.s.controller, action.type
        try:
            if t == "key":
                ctl.tap_key(action.key, owner)
            elif t == "combo":
                ctl.combo(action.keys, owner)
            elif t == "text":
                await asyncio.to_thread(ctl.type_text, action.text)
            elif t == "mouse":
                self._mouse(action, owner)
            elif t == "media":
                ctl.media(MEDIA_KEYS[action.command], action.steps)
            elif t == "app":
                self._launch_app(action.app_id)
            elif t == "folder":
                self._open_folder(action.folder_id)
            elif t == "system":
                self._system(action.command, owner)
            elif t == "page":
                pass  # navigation happens on the phone
            elif t == "macro":
                raise ActionError("unsupported", "Macros cannot be started from here.")
            else:
                raise ActionError("unsupported", f"Unsupported action '{t}'")
        except InputError as e:
            raise ActionError("input_failed", str(e))

    def _mouse(self, a, owner):
        ctl = self.s.controller
        if a.kind == "click": ctl.click(a.button, 1, owner)
        elif a.kind == "double": ctl.click(a.button, 2, owner)
        elif a.kind == "down": ctl.button_down(a.button, owner)
        elif a.kind == "up": ctl.button_up(a.button, owner)
        elif a.kind == "scroll_up": ctl.scroll(0, 360)
        elif a.kind == "scroll_down": ctl.scroll(0, -360)

    def _system(self, cmd, owner):
        if cmd in SYSTEM_COMBOS:
            self.s.controller.combo(SYSTEM_COMBOS[cmd], owner)
        elif cmd == "lock":
            self.s.backend.lock_workstation()
        elif cmd == "open_browser":
            try:
                self.open_browser()
            except Exception as e:  # noqa: BLE001
                raise ActionError("launch_failed", f"Could not open the browser: {e}")

    def _launch_app(self, app_id):
        entry = self.s.settings.apps.get(app_id)
        if entry is None:
            raise ActionError("unknown_app", f"'{app_id}' is not in the host's allowed applications.")
        flags = 0
        if sys.platform == "win32":
            flags = subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.DETACHED_PROCESS
        try:
            self.popen([entry.path, *entry.args], shell=False, stdin=subprocess.DEVNULL,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=flags)
        except (OSError, ValueError) as e:
            raise ActionError("launch_failed", f"Could not start {entry.name}: {e}")

    def _open_folder(self, folder_id):
        entry = self.s.settings.folders.get(folder_id)
        if entry is None:
            raise ActionError("unknown_folder", f"'{folder_id}' is not in the host's allowed folders.")
        try:
            self.open_path(entry.path)
        except OSError as e:
            raise ActionError("launch_failed", f"Could not open {entry.name}: {e}")
