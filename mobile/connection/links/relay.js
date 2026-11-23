import { Link, LinkError } from './link.js';
// Internet link: through the NOVA website's relay. The receiving device must approve this phone.
export class RelayLink extends Link {
  constructor({ code, name, resume }) { super('internet', 'Internet'); this.target = { code, name, resume }; this.ws = null; this.onwait = () => {}; }
  connect() {
    return new Promise((resolve, reject) => {
      const ws = this.ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/relay/ws');
      let ready = false;
      const timer = setTimeout(() => { try { ws.close(); } catch { /* noop */ } reject(new LinkError('The other device did not answer in time', { fatal: true, kind: 'timeout' })); }, 90000);
      ws.onopen = () => ws.send(JSON.stringify({ type: 'join', code: this.target.code, name: this.target.name, ...(this.target.resume ? { resume: this.target.resume } : {}) }));
      ws.onmessage = e => {
        const m = JSON.parse(e.data);
        if (!ready) {
          if (m.type === 'waiting') this.onwait(m);
          else if (m.type === 'approved') { ready = true; clearTimeout(timer); this.target.resume = m.resume; this.info = { ...m, transport: 'internet' }; resolve(this.info); }
          else if (m.type === 'denied') { clearTimeout(timer); reject(new LinkError('The other device declined the connection', { fatal: true, kind: 'denied' })); }
          else if (m.type === 'error') { clearTimeout(timer); reject(new LinkError(m.message, { fatal: ['bad_code', 'busy', 'offline', 'rate_limited'].includes(m.code), kind: m.code })); }
          return;
        }
        if (m.type === 'peer_left') { this.state = 'away'; this.onstate(); }
        else if (m.type === 'peer_back') { this.state = 'up'; this.onstate(); }
        else if (m.type === 'ended') this.markDown({ fatal: true, kind: 'ended' });
        else this.onmessage(m);
      };
      ws.onclose = ev => {
        clearTimeout(timer);
        if (!ready) reject(new LinkError('Connection closed', { fatal: ev.code === 4404 || ev.code === 4409 || ev.code === 4403, kind: ev.code === 4404 ? 'bad_code' : '' }));
        else this.markDown({ code: ev.code, fatal: ev.code === 4404, kind: ev.code === 4404 ? 'ended' : '' });
      };
      ws.onerror = () => {};
    });
  }
  send(o) { if (!this.ws || this.ws.readyState !== 1 || this.state !== 'up') return false; this.ws.send(JSON.stringify(o)); return true; }
  close() { try { this.ws && this.ws.close(1000); } catch { /* noop */ } }
}
