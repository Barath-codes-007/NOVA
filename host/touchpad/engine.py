"""Turns raw finger deltas into cursor/scroll output (speed, acceleration, modes, sub-pixel carry)."""
import math
from shared.schemas.profile import TrackpadSettings

WHEEL_UNITS_PER_PIXEL = 4.0  # 120 units = one wheel notch ~ 30 px of finger travel


class TouchpadEngine:
    def __init__(self, controller, settings: TrackpadSettings | None = None):
        self.ctl = controller
        self.s = settings or TrackpadSettings()
        self._rx = self._ry = self._sx = self._sy = 0.0

    def configure(self, settings: TrackpadSettings) -> None:
        self.s = settings

    def move(self, dx: float, dy: float, mode: str = "normal") -> None:
        s = self.s
        if s.invert_x: dx = -dx
        if s.invert_y: dy = -dy
        gain = s.cursor_speed * {"normal": 1.0, "precision": s.precision_factor, "fast": s.fast_factor}[mode]
        if s.acceleration:
            gain *= 1 + min(math.hypot(dx, dy), 40) / 80  # up to +50% for quick flicks
        self._rx += dx * gain
        self._ry += dy * gain
        ix, iy = int(self._rx), int(self._ry)
        self._rx -= ix
        self._ry -= iy
        self.ctl.move(ix, iy)

    def scroll(self, dx: float, dy: float) -> None:
        s = self.s
        k = WHEEL_UNITS_PER_PIXEL * s.scroll_speed * (-1 if s.invert_scroll else 1)
        self._sx += dx * k
        self._sy += dy * k
        ix, iy = int(self._sx), int(self._sy)
        self._sx -= ix
        self._sy -= iy
        self.ctl.scroll(ix, iy)
