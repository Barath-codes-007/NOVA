"""Live connections: per-phone state, rate limits and measured latency."""
import time
import uuid
from collections import deque
from dataclasses import dataclass, field
from host.security.ratelimit import TokenBucket
from host.touchpad.engine import TouchpadEngine

# (events per second, burst) per event class
LIMITS = {"move": (400, 150), "key": (60, 30), "action": (30, 15), "other": (30, 30)}


@dataclass(eq=False)
class Connection:
    ws: object
    device: object
    controller: object
    id: str = field(default_factory=lambda: uuid.uuid4().hex[:10])
    connected_at: float = field(default_factory=time.time)
    profile_id: str | None = None
    page_id: str | None = None
    macro_task: object = None
    rtts: deque = field(default_factory=lambda: deque(maxlen=30))
    last_limit_notice: float = 0.0

    def __post_init__(self):
        self.engine = TouchpadEngine(self.controller)
        self.buckets = {k: TokenBucket(*v) for k, v in LIMITS.items()}

    def allow(self, kind: str) -> bool:
        return self.buckets[kind].allow()

    async def send(self, msg: dict) -> None:
        try:
            await self.ws.send_json(msg)
        except Exception:  # noqa: BLE001 - socket already gone
            pass

    def add_rtt(self, rtt) -> None:
        if rtt is not None:
            self.rtts.append(float(rtt))

    def snapshot(self) -> dict:
        r = list(self.rtts)
        latency = None
        if r:
            avg = sum(r) / len(r)
            latency = {"last_ms": round(r[-1], 1), "avg_ms": round(avg, 1), "min_ms": round(min(r), 1),
                       "max_ms": round(max(r), 1), "samples": len(r)}
        return {"id": self.id, "device_id": self.device.id, "device_name": self.device.name,
                "connected_at": self.connected_at, "profile_id": self.profile_id, "page_id": self.page_id,
                "latency": latency}


class ConnectionManager:
    def __init__(self):
        self.conns: dict[str, Connection] = {}

    def add(self, c: Connection) -> Connection:
        self.conns[c.id] = c
        return c

    def remove(self, c: Connection) -> None:
        self.conns.pop(c.id, None)

    def snapshot(self) -> list[dict]:
        return [c.snapshot() for c in self.conns.values()]

    async def disconnect_device(self, device_id: str, msg: dict, code: int = 4403) -> int:
        n = 0
        for c in list(self.conns.values()):
            if c.device.id == device_id:
                await c.send(msg)
                try:
                    await c.ws.close(code=code)
                except Exception:  # noqa: BLE001
                    pass
                n += 1
        return n

    async def disconnect_all(self, msg: dict, code: int = 4403) -> None:
        for c in list(self.conns.values()):
            await self.disconnect_device(c.device.id, msg, code)
