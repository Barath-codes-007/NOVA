// Receiver-side relay socket: creates a room (code), reclaims it after reloads, answers keepalives.
const CONTROL = new Set(['created', 'request', 'request_cancelled', 'active', 'peer_left', 'peer_back', 'expired', 'ended', 'error']);
export class ReceiverSocket extends EventTarget {
  constructor(name) { super(); this.name = name; this.ws = null; this.want = false; this.retries = 0; this.ka = null; this.timer = null; this.room = JSON.parse(sessionStorage.getItem('nova.room') || 'null'); }
  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  saveRoom(r) { this.room = r; r ? sessionStorage.setItem('nova.room', JSON.stringify(r)) : sessionStorage.removeItem('nova.room'); }
  start() { this.want = true; this.open(); }
  open() {
    clearTimeout(this.timer);
    const ws = this.ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/relay/ws');
    ws.onopen = () => { this.retries = 0; this.emit('status', 'open'); ws.send(JSON.stringify(this.room ? { type: 'reclaim', code: this.room.code, secret: this.room.secret } : { type: 'create', name: this.name })); this.ka = setInterval(() => this.send({ type: 'keepalive' }), 15000); };
    ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.type === 'created') this.saveRoom({ code: m.code, secret: m.secret });
      if (m.type === 'error' && m.code === 'gone') { this.saveRoom(null); ws.close(); return; }
      if (m.type === 'expired' || m.type === 'ended') { this.saveRoom(null); this.emit('control', m); ws.close(); return; }
      this.emit(CONTROL.has(m.type) ? 'control' : 'input', m);
    };
    ws.onclose = () => {
      clearInterval(this.ka); this.emit('status', 'closed');
      if (this.want) { this.retries++; this.timer = setTimeout(() => this.open(), Math.min(500 * 2 ** Math.min(this.retries, 4), 6000)); }
    };
    ws.onerror = () => {};
  }
  send(o) { if (this.ws && this.ws.readyState === 1) { this.ws.send(JSON.stringify(o)); return true; } return false; }
  newCode() { this.send({ type: 'end' }); this.saveRoom(null); if (this.ws) this.ws.close(); }
  stop() { this.want = false; clearTimeout(this.timer); clearInterval(this.ka); this.send({ type: 'end' }); this.saveRoom(null); try { this.ws && this.ws.close(); } catch { /* noop */ } }
}
