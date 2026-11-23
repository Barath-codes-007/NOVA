// Pure gesture recognizer (no DOM). Feed pointer events; get back semantic events.
//   move{dx,dy}  scroll{dx,dy}  tap  two_tap  double_tap  long_press  swipe3{dir}  pinch{dir:'in'|'out'}
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export class GestureRecognizer {
  constructor(opts = {}) {
    this.o = { tapSlop: 8, tapMs: 260, longPressMs: 520, doubleTapMs: 320, swipeDist: 70, pinchDist: 45, sensitivity: 1, ...opts };
    this.lastTap = null;
    this.reset();
  }
  setSensitivity(s) { this.o.sensitivity = Math.min(2, Math.max(0.5, s || 1)); }
  reset() {
    this.p = new Map(); this.maxN = 0; this.startT = 0; this.moved = false; this.longFired = false;
    this.twoTravel = 0; this.startDist = 0; this.pinchFired = false; this.sum = { x: 0, y: 0 }; this.lastC = null;
  }
  centroid() {
    let x = 0, y = 0; for (const q of this.p.values()) { x += q.x; y += q.y; }
    return { x: x / this.p.size, y: y / this.p.size };
  }
  down(id, x, y, t) {
    if (this.p.size === 0) this.reset(), this.startT = t;
    this.p.set(id, { x, y, sx: x, sy: y, px: x, py: y });
    this.maxN = Math.max(this.maxN, this.p.size);
    this.lastC = this.centroid();
    if (this.p.size === 2) { const [a, b] = [...this.p.values()]; this.startDist = dist(a, b); this.twoTravel = 0; }
    return [];
  }
  move(id, x, y, t) {
    const q = this.p.get(id); if (!q) return [];
    q.x = x; q.y = y;
    const n = this.p.size, c = this.centroid(), dx = c.x - this.lastC.x, dy = c.y - this.lastC.y;
    this.lastC = c;
    const s = this.o.sensitivity, ev = [];
    if (n === 1 && this.maxN === 1) {
      if (!this.moved) {
        if (Math.hypot(x - q.sx, y - q.sy) <= this.o.tapSlop) return [];
        this.moved = true;
        ev.push({ type: 'move', dx: x - q.sx, dy: y - q.sy });   // include the distance swallowed by the slop
      } else ev.push({ type: 'move', dx: x - q.px, dy: y - q.py });
      q.px = x; q.py = y;
    } else if (n === 2 && this.maxN === 2) {
      this.twoTravel += Math.hypot(dx, dy);
      const [a, b] = [...this.p.values()], dd = dist(a, b) - this.startDist;
      if (!this.pinchFired && Math.abs(dd) > this.o.pinchDist / s && Math.abs(dd) > 1.5 * this.twoTravel) {
        this.pinchFired = true; ev.push({ type: 'pinch', dir: dd > 0 ? 'out' : 'in' });
      } else if (!this.pinchFired && (dx || dy)) ev.push({ type: 'scroll', dx, dy });
    } else if (n >= 3) { this.sum.x += dx; this.sum.y += dy; }
    return ev;
  }
  up(id, t) {
    if (!this.p.has(id)) return [];
    this.p.delete(id);
    if (this.p.size > 0) { this.lastC = this.centroid(); return []; }   // remaining fingers stay inert (no cursor jump)
    const ev = [], dur = t - this.startT, s = this.o.sensitivity;
    if (this.maxN === 1 && !this.moved && !this.longFired && dur < this.o.tapMs) {
      const q = { x: this.lastC.x, y: this.lastC.y };
      ev.push({ type: 'tap' });
      if (this.lastTap && t - this.lastTap.t < this.o.doubleTapMs && dist(this.lastTap, q) < 40) { ev.push({ type: 'double_tap' }); this.lastTap = null; }
      else this.lastTap = { t, x: q.x, y: q.y };
    } else if (this.maxN === 2 && !this.pinchFired && this.twoTravel < 6 && dur < 320) {
      ev.push({ type: 'two_tap' });
    } else if (this.maxN >= 3 && dur < 900) {
      const ax = Math.abs(this.sum.x), ay = Math.abs(this.sum.y);
      if (Math.max(ax, ay) > this.o.swipeDist / s) ev.push({ type: 'swipe3', dir: ax > ay ? (this.sum.x > 0 ? 'right' : 'left') : (this.sum.y > 0 ? 'down' : 'up') });
    }
    this.reset();
    return ev;
  }
  tick(t) {
    if (this.p.size === 1 && this.maxN === 1 && !this.moved && !this.longFired && t - this.startT >= this.o.longPressMs / this.o.sensitivity) {
      this.longFired = true; return [{ type: 'long_press' }];
    }
    return [];
  }
  cancel() { this.reset(); }
}
