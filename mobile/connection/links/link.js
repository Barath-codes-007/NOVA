// A Link is one way of reaching the receiver (Wi-Fi, Internet or Bluetooth). Control code never cares which one.
export class LinkError extends Error {
  constructor(message, { fatal = false, kind = '' } = {}) { super(message); this.fatal = fatal; this.kind = kind; }
}
export class Link {
  constructor(id, label, caps = {}) {
    this.id = id; this.label = label; this.state = 'idle';            // idle | connecting | up | away | down
    this.caps = { moveHz: 60, ...caps };
    this.rtts = []; this.lastRtt = null; this.info = null; this.timer = null;
    this.onmessage = () => {}; this.onclose = () => {}; this.onstate = () => {};
  }
  usable() { return this.state === 'up'; }
  startPing() {
    this.stopPing();
    this.timer = setInterval(() => { if (this.state === 'up') this.send({ type: 'ping', t: performance.now(), ...(this.lastRtt != null ? { rtt: this.lastRtt } : {}) }); }, 3000);
  }
  stopPing() { clearInterval(this.timer); }
  pong(m) {
    const r = Math.round((performance.now() - m.t) * 10) / 10;
    this.lastRtt = r; this.rtts.push(r); if (this.rtts.length > 40) this.rtts.shift();
    return r;
  }
  stats() {
    const r = this.rtts; if (!r.length) return null;
    const avg = r.reduce((a, b) => a + b, 0) / r.length;
    const jitter = r.length > 1 ? r.slice(1).reduce((a, v, i) => a + Math.abs(v - r[i]), 0) / (r.length - 1) : 0;
    return { last: r[r.length - 1], avg, min: Math.min(...r), max: Math.max(...r), jitter, n: r.length };
  }
  markUp() { this.state = 'up'; this.startPing(); }
  markDown(info = {}) { this.stopPing(); if (this.state !== 'down') { this.state = 'down'; this.onclose(info); } }
  send() { return false; }
  close() {}
}
