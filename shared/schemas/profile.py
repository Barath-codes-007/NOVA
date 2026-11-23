"""Profile / page / button / settings schema (also the import/export format)."""
from typing import Annotated, Literal, Optional
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator
from shared.schemas.actions import Action, Id, Macro, MacroAction, PageAction

SCHEMA_VERSION = 1
Color = Annotated[str, StringConstraints(pattern=r"^(#[0-9a-fA-F]{6})?$")]
GESTURES = ("double_tap", "long_press", "swipe3_up", "swipe3_down", "swipe3_left",
            "swipe3_right", "pinch_in", "pinch_out")
MAX_PAGES, MAX_BUTTONS, MAX_MACROS = 30, 120, 50


class _M(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Button(_M):
    id: Id
    label: str = Field(default="", max_length=24)
    icon: str = Field(default="", max_length=30)
    color: Color = ""
    bg: Color = ""
    border: Color = ""
    x: int = Field(ge=0, le=40)
    y: int = Field(ge=0, le=60)
    w: int = Field(default=1, ge=1, le=12)
    h: int = Field(default=1, ge=1, le=12)
    kind: Literal["button", "volume", "timer"] = "button"
    action: Optional[Action] = None
    long_press: Optional[Action] = None


class Page(_M):
    id: Id
    name: str = Field(min_length=1, max_length=24)
    icon: str = Field(default="grid", max_length=30)
    kind: Literal["deck", "trackpad"] = "deck"
    cols: int = Field(default=6, ge=2, le=12)
    rows: int = Field(default=6, ge=1, le=16)
    buttons: list[Button] = Field(default_factory=list, max_length=MAX_BUTTONS)


class TrackpadSettings(_M):
    cursor_speed: float = Field(default=1.0, ge=0.2, le=5.0)
    scroll_speed: float = Field(default=1.0, ge=0.2, le=5.0)
    acceleration: bool = True
    tap_to_click: bool = True
    invert_scroll: bool = False  # False = natural (content follows fingers)
    invert_x: bool = False
    invert_y: bool = False
    precision_factor: float = Field(default=0.35, ge=0.1, le=1.0)
    fast_factor: float = Field(default=2.0, ge=1.0, le=5.0)
    gesture_sensitivity: float = Field(default=1.0, ge=0.5, le=2.0)


class Theme(_M):
    mode: Literal["dark", "light"] = "dark"
    accent: Color = "#22d3ee"
    density: Literal["compact", "comfortable", "spacious"] = "comfortable"
    button_style: Literal["soft", "flat", "outline"] = "soft"


class Preferences(_M):
    haptics: bool = True
    keep_awake: bool = True


class Profile(_M):
    version: int = SCHEMA_VERSION
    id: Id
    name: str = Field(min_length=1, max_length=40)
    pages: list[Page] = Field(min_length=1, max_length=MAX_PAGES)
    macros: list[Macro] = Field(default_factory=list, max_length=MAX_MACROS)
    trackpad: TrackpadSettings = Field(default_factory=TrackpadSettings)
    gestures: dict[str, Optional[Action]] = Field(default_factory=dict)
    theme: Theme = Field(default_factory=Theme)
    preferences: Preferences = Field(default_factory=Preferences)

    @model_validator(mode="after")
    def _semantic(self):
        if self.version != SCHEMA_VERSION:
            raise ValueError(f"Unsupported profile version {self.version}")
        page_ids = [p.id for p in self.pages]
        if len(set(page_ids)) != len(page_ids):
            raise ValueError("Duplicate page ids")
        macro_ids = [m.id for m in self.macros]
        if len(set(macro_ids)) != len(macro_ids):
            raise ValueError("Duplicate macro ids")

        def check(a, where):
            if isinstance(a, MacroAction) and a.macro_id not in macro_ids:
                raise ValueError(f"{where} uses unknown macro '{a.macro_id}'")
            if isinstance(a, PageAction) and a.target not in page_ids and a.target not in ("next", "prev"):
                raise ValueError(f"{where} goes to unknown page '{a.target}'")

        for p in self.pages:
            seen = set()
            for b in p.buttons:
                if b.id in seen:
                    raise ValueError(f"Duplicate button id '{b.id}' on page '{p.name}'")
                seen.add(b.id)
                if p.kind == "deck" and (b.x + b.w > p.cols or b.y + b.h > p.rows):
                    raise ValueError(f"Button '{b.label or b.id}' is outside page '{p.name}'")
                check(b.action, f"Button '{b.label or b.id}'")
                check(b.long_press, f"Button '{b.label or b.id}'")
        for g, a in self.gestures.items():
            if g not in GESTURES:
                raise ValueError(f"Unknown gesture '{g}'")
            check(a, f"Gesture '{g}'")
        for m in self.macros:
            for s in m.steps:
                check(s, f"Macro '{m.name}'")
        return self
