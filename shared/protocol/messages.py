"""WebSocket protocol. Every client message is validated against these models."""
from typing import Annotated, Literal, Optional, Union
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, field_validator
from shared.schemas.actions import Action, Macro
from shared.schemas.keys import normalize_key
from shared.schemas.profile import TrackpadSettings

PROTOCOL_VERSION = 2


class _M(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Auth(_M):
    type: Literal["auth"]
    token: str = Field(min_length=10, max_length=200)
    protocol: int = PROTOCOL_VERSION


class Ping(_M):
    type: Literal["ping"]
    t: float
    rtt: Optional[float] = Field(default=None, ge=0, le=60000)  # client-measured round trip (ms)


class State(_M):
    type: Literal["state"]
    profile_id: Optional[str] = Field(default=None, max_length=40)
    page_id: Optional[str] = Field(default=None, max_length=40)


class ActionMsg(_M):
    type: Literal["action"]
    id: Optional[int] = None
    action: Action
    profile_id: Optional[str] = Field(default=None, max_length=40)


class KeyDown(_M):
    type: Literal["key_down"]
    key: str

    @field_validator("key")
    @classmethod
    def _k(cls, v): return normalize_key(v)


class KeyUp(_M):
    type: Literal["key_up"]
    key: str

    @field_validator("key")
    @classmethod
    def _k(cls, v): return normalize_key(v)


class TpMove(_M):
    type: Literal["tp_move"]
    dx: float = Field(ge=-500, le=500)
    dy: float = Field(ge=-500, le=500)
    mode: Literal["normal", "precision", "fast"] = "normal"


class TpScroll(_M):
    type: Literal["tp_scroll"]
    dx: float = Field(default=0, ge=-1000, le=1000)
    dy: float = Field(default=0, ge=-1000, le=1000)


class TpClick(_M):
    type: Literal["tp_click"]
    button: Literal["left", "right", "middle"] = "left"
    kind: Literal["click", "double", "down", "up"] = "click"


class TpConfig(_M):
    type: Literal["tp_config"]
    settings: TrackpadSettings


class MacroRun(_M):
    type: Literal["macro_run"]
    macro: Macro


class MacroCancel(_M):
    type: Literal["macro_cancel"]


class ReleaseAll(_M):
    type: Literal["release_all"]


ClientMessage = Annotated[Union[Auth, Ping, State, ActionMsg, KeyDown, KeyUp, TpMove, TpScroll,
                                TpClick, TpConfig, MacroRun, MacroCancel, ReleaseAll],
                          Field(discriminator="type")]
client_adapter = TypeAdapter(ClientMessage)
