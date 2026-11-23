import { Link, LinkError } from './link.js';
// Direct WebSocket to the NOVA Host that served this page (same Wi-Fi).
export class LanLink extends Link {
  constructor({ token }) { super('lan', 'Wi-Fi'); this.token = token; this.ws = null; }
  connect() {
    return new Promise((resolve, reject) => {
      const ws = this.ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
      let authed = false;
      const timer = setTimeout(() => { try { ws.close(); } catch { /* noop */ } reject(new LinkError('Timed out connecting to the laptop')); }, 10000);
      ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token: this.token, protocol: 2 }));
      ws.onmessage = e => {
        const m = JSON.parse(e.data);
        if (!authed) {
          if (m.type === 'authed') { authed = true; clearTimeout(timer); this.info = m; resolve(m); }
          else if (m.type === 'error') { clearTimeout(timer); reject(new LinkError(m.message, { fatal: m.code === 'auth_failed', kind: 'auth' })); }
          return;
        }
        this.onmessage(m);
      };
      ws.onclose = ev => {
        clearTimeout(timer);
        if (!authed) reject(new LinkError('Connection closed', { fatal: ev.code === 4401, kind: ev.code === 4401 ? 'auth' : '' }));
        else this.markDown({ code: ev.code, fatal: ev.code === 4401 || ev.code === 4403, kind: ev.code === 4401 ? 'auth' : '' });
      };
      ws.onerror = () => {};
    });
  }
  send(o) { if (!this.ws || this.ws.readyState !== 1 || this.state !== 'up') return false; this.ws.send(JSON.stringify(o)); return true; }
  close() { try { this.ws && this.ws.close(1000); } catch { /* noop */ } }
}
