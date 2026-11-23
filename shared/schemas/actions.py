"""Structured action schema. The ONLY things a phone may ask the host to do.

There is deliberately no 'shell', 'script' or 'command line' action.
"""
from typing import Annotated, Literal, Union
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator
from shared.schemas.keys import normalize_key

Id = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{1,40}$")]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class KeyAction(_Strict):
    type: Literal["key"] = "key"
    key: str
    mode: Literal["tap", "toggle", "hold"] = "tap"

    @field_validator("key")
    @classmethod
    def _k(cls, v): return normalize_key(v)


class ComboAction(_Strict):
    type: Literal["combo"] = "combo"
    keys: list[str] = Field(min_length=2, max_length=5)

    @field_validator("keys")
    @classmethod
    def _ks(cls, v):
        out = []
        for k in v:
            n = normalize_key(k)
            if n not in out:
                out.append(n)
        if len(out) < 2:
            raise ValueError("A key combination needs at least two different keys")
        return out


class TextAction(_Strict):
    type: Literal["text"] = "text"
    text: str = Field(min_length=1, max_length=500)

    @field_validator("text")
    @classmethod
    def _t(cls, v):
        if any(ch not in "\n\t" and ch < " " for ch in v):
            raise ValueError("Text contains control characters")
        return v


class MouseAction(_Strict):
    type: Literal["mouse"] = "mouse"
    button: Literal["left", "right", "middle"] = "left"
    kind: Literal["click", "double", "down", "up", "scroll_up", "scroll_down"] = "click"


class MediaAction(_Strict):
    type: Literal["media"] = "media"
    command: Literal["play_pause", "next", "prev", "vol_up", "vol_down", "mute"]
    steps: int = Field(default=1, ge=1, le=25)


class AppAction(_Strict):
    type: Literal["app"] = "app"
    app_id: Id


class FolderAction(_Strict):
    type: Literal["folder"] = "folder"
    folder_id: Id


class SystemAction(_Strict):
    type: Literal["system"] = "system"
    command: Literal["show_desktop", "lock", "screenshot", "switch_window", "task_view", "open_browser"]


class MacroAction(_Strict):
    type: Literal["macro"] = "macro"
    macro_id: Id


class PageAction(_Strict):
    type: Literal["page"] = "page"
    target: str = Field(min_length=1, max_length=40)  # page id, "next" or "prev"


class DelayStep(_Strict):
    type: Literal["delay"] = "delay"
    ms: int = Field(ge=10, le=5000)


Action = Annotated[Union[KeyAction, ComboAction, TextAction, MouseAction, MediaAction, AppAction,
                         FolderAction, SystemAction, MacroAction, PageAction], Field(discriminator="type")]
# Macro steps: any action except macro (no recursion) plus delay.
Step = Annotated[Union[KeyAction, ComboAction, TextAction, MouseAction, MediaAction, AppAction,
                       FolderAction, SystemAction, PageAction, DelayStep], Field(discriminator="type")]

MAX_MACRO_STEPS = 50
MAX_MACRO_DELAY_MS = 30000


class Macro(_Strict):
    id: Id
    name: str = Field(min_length=1, max_length=40)
    steps: list[Step] = Field(max_length=MAX_MACRO_STEPS)

    @model_validator(mode="after")
    def _limits(self):
        total = sum(s.ms for s in self.steps if s.type == "delay")
        if total > MAX_MACRO_DELAY_MS:
            raise ValueError(f"Macro delays total {total} ms; the limit is {MAX_MACRO_DELAY_MS} ms")
        return self
