import { Link, LinkError } from './link.js';
import { Reassembler, decodeJson, encodeJson } from '../framing.js';
// Bluetooth LE link (Web Bluetooth, GATT central) to the NOVA Host's BLE peripheral.
export const SERVICE = '6e6f7661-0000-4000-8000-00805f9b34fb', RX = '6e6f7661-0001-4000-8000-00805f9b34fb', TX = '6e6f7661-0002-4000-8000-00805f9b34fb';

export class BleLink extends Link {
  /** auth: {code} for first-time pairing (or a one-time ticket) or {token} to resume. `device` re-uses a granted device. */
  constructor({ code, token, name, device, bluetooth }) {
    super('bluetooth', 'Bluetooth', { moveHz: 30 });        // BLE carries fewer packets/s: send fewer, bigger move deltas
    Object.assign(this, { code, token, name, device, bt: bluetooth || (typeof navigator !== 'undefined' && navigator.bluetooth) });
    this.reasm = new Reassembler(); this.outbox = []; this.pumping = false; this.waiter = null;
  }
  static supported() { return typeof navigator !== 'undefined' && !!navigator.bluetooth && (typeof window === 'undefined' || window.isSecureContext); }

  async connect() {
    if (!this.bt) throw new LinkError('This browser has no Web Bluetooth (use Chrome or Edge on Android/Windows).', { fatal: true, kind: 'unsupported' });
    try {
      if (!this.device) this.device = await this.bt.requestDevice({ filters: [{ services: [SERVICE] }] });
      this.device.addEventListener('gattserverdisconnected', () => this.markDown({ code: 'gatt' }));
      const server = await this.device.gatt.connect();
      const svc = await server.getPrimaryService(SERVICE);
      this.rx = await svc.getCharacteristic(RX);
      this.tx = await svc.getCharacteristic(TX);
      this.tx.addEventListener('characteristicvaluechanged', e => this.onValue(e.target.value));
      await this.tx.startNotifications();
    } catch (e) {
      if (e && (e.name === 'NotFoundError' || e.name === 'NotAllowedError')) throw new LinkError('No Bluetooth device was chosen. Make sure NOVA Host has Bluetooth turned on.', { fatal: true, kind: 'cancelled' });
      throw new LinkError(e && e.message ? e.message : 'Bluetooth connection failed');
    }
    const info = await this.authenticate();
    this.info = { ...info, transport: 'bluetooth' };
    return this.info;
  }
  authenticate() {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.waiter = null; reject(new LinkError('The laptop did not answer over Bluetooth', {})); }, 10000);
      this.waiter = m => {
        if (m.type === 'authed') { clearTimeout(timer); this.waiter = null; resolve(m); }
        else if (m.type === 'error') { clearTimeout(timer); this.waiter = null; reject(new LinkError(m.message, { fatal: m.code === 'auth_failed' || m.code === 'rate_limited', kind: 'auth' })); }
      };
      this.enqueue(this.token ? { type: 'auth', token: this.token } : { type: 'pair', code: this.code, name: this.name, protocol: 2 });
    });
  }
  onValue(dv) {
    let data;
    try { data = this.reasm.feed(dv); } catch { return; }
    if (!data) return;
    let m; try { m = decodeJson(data); } catch { return; }
    if (this.waiter) return this.waiter(m);
    if (m.type === 'revoked') this.markDown({ fatal: true, kind: 'auth' });
    this.onmessage(m);
  }
  send(o) { if (this.state !== 'up') return false; this.enqueue(o); return true; }
  /** Outgoing queue with coalescing: if the radio is busy, consecutive move/scroll deltas are merged instead of piling up latency. */
  enqueue(o) {
    const last = this.outbox[this.outbox.length - 1];
    if (last && last.type === o.type && (o.type === 'tp_move' ? last.mode === o.mode : o.type === 'tp_scroll')) {
      last.dx = Math.max(-500, Math.min(500, (last.dx || 0) + (o.dx || 0))); last.dy = Math.max(-500, Math.min(500, (last.dy || 0) + (o.dy || 0)));
    } else this.outbox.push({ ...o });
    this.pump();
  }
  async pump() {
    if (this.pumping) return; this.pumping = true;
    try {
      while (this.outbox.length) {
        const msg = this.outbox.shift();
        for (const pkt of encodeJson(msg)) {
          if (this.rx.writeValueWithoutResponse) await this.rx.writeValueWithoutResponse(pkt); else await this.rx.writeValue(pkt);
        }
      }
    } catch { this.outbox.length = 0; this.markDown({ code: 'write' }); }
    finally { this.pumping = false; }
  }
  close() { this.stopPing(); try { this.device && this.device.gatt.connected && this.device.gatt.disconnect(); } catch { /* noop */ } }
}
