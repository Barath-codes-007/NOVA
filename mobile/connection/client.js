// NovaClient: REST helper + a small "transport manager" that keeps one or more Links (Bluetooth, Wi-Fi, Internet)
// alive, sends over the best one, fails over instantly when it drops, and reconnects the others in the background.
import { LanLink } from './links/lan.js';
import { RelayLink } from './links/relay.js';
import { BleLink } from './links/ble.js';

const TOKEN_KEY = 'nova.token';
export const PRIORITY = ['bluetooth', 'lan', 'internet'];        // lowest latency first
export class ApiError extends Error { constructor(msg, status) { super(msg); this.status = status; } }

function detailText(d) {
  if (typeof d === 'string') return d;
  if (Array.isArray(d) && d.length) { const e = d[0]; return `${(e.loc || []).slice(1).join('.')}: ${e.msg}`; }
  return 'Request failed';
}
const ss = { get: k => { try { return JSON.parse(sessionStorage.getItem(k)); } catch { return null; } }, set: (k, v) => { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } } };

export class NovaClient extends EventTarget {
  constructor() {
    super();
    this.token = localStorage.getItem(TOKEN_KEY);
    this.mode = localStorage.getItem('nova.mode') || 'auto';          // auto | bluetooth | lan | internet
    this.online = false;                                               // true when this page is served by the website (relay) instead of a host
    this.links = {}; this.active = null; this.status = 'disconnected'; this.want = false;
    this.pending = new Map(); this.nextId = 1; this.retry = {}; this.retryTimers = {};
    this.since = 0; this.offer = null; this.caps = { moveHz: 60 };
    this.relayTarget = ss.get('nova.relay'); this.bleTarget = null; this.deviceName = localStorage.getItem('nova.device') || 'Phone';
    addEventListener('online', () => this.want && this.connect());
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && this.want) this.connect(); });
  }
  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  setToken(t) { this.token = t; t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); }
  setStatus(s) { if (this.status !== s) { this.status = s; this.emit('status', s); } }
  activeLink() { return this.active ? this.links[this.active] : null; }
  get rtt() { const l = this.activeLink(); return l ? l.lastRtt : null; }
  get retries() { return Math.max(0, ...Object.values(this.retry)); }
  stats() { const l = this.activeLink(); return l ? l.stats() : null; }
  linkStats() { return PRIORITY.filter(t => this.links[t]).map(t => ({ id: t, label: this.links[t].label, state: this.links[t].state, active: t === this.active, stats: this.links[t].stats() })); }

  // ---- REST ---------------------------------------------------------------------------------------------------
  async api(path, { method = 'GET', body, auth = true } = {}) {
    let res;
    try {
      res = await fetch(path, { method, headers: { 'Content-Type': 'application/json', ...(auth && this.token ? { Authorization: 'Bearer ' + this.token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch { throw new ApiError('Host unavailable. Is NOVA running on the laptop (same Wi-Fi)?', 0); }
    if (res.status === 401 && auth) this.emit('unauthorized');
    if (!res.ok) { let d; try { d = (await res.json()).detail; } catch { /* non-JSON error */ } throw new ApiError(detailText(d) || `Error ${res.status}`, res.status); }
    return res.json();
  }
  async pair(code, deviceName) { const r = await this.api('/api/pair', { method: 'POST', body: { code, device_name: deviceName }, auth: false }); this.setToken(r.token); return r; }
  async localSession() { const r = await this.api('/api/local-session', { method: 'POST', body: { token: this.token }, auth: false }); this.setToken(r.token); return r; }
  async demoSession() { const r = await this.api('/api/demo-session', { method: 'POST', auth: false }); this.setToken(r.token); return r; }

  // ---- what we can use right now ------------------------------------------------------------------------------
  available() {
    return {
      lan: !this.online && !!this.token,
      internet: this.online && !!this.relayTarget,
      bluetooth: BleLink.supported() && !!(this.bleTarget && (this.bleTarget.device || this.bleTarget.code)),
    };
  }
  supports() { return { lan: !this.online, internet: this.online, bluetooth: BleLink.supported() }; }   // static capability (for the UI)
  plan() {
    const can = this.available(), m = this.mode;
    if (m !== 'auto') return can[m] ? [m] : [];
    return PRIORITY.filter(t => can[t]);
  }
  setMode(m) {
    this.mode = m; localStorage.setItem('nova.mode', m);
    if (m !== 'auto') for (const t of Object.keys(this.links)) if (t !== m) this.dropLink(t);   // strict modes use ONLY that transport
    this.reselect('mode');
    if (this.want) this.connect();
  }
  useRelay(code, name) { this.relayTarget = { code, name, resume: null }; ss.set('nova.relay', this.relayTarget); }
  clearRelay() { this.relayTarget = null; ss.set('nova.relay', null); }

  // ---- connecting ---------------------------------------------------------------------------------------------
  connect() {
    this.want = true;
    const plan = this.plan();
    if (!plan.length) { if (!this.active) this.setStatus('disconnected'); return; }
    for (const t of plan) this.startLink(t);
  }
  disconnect() {
    this.want = false;
    for (const t of Object.keys(this.retryTimers)) clearTimeout(this.retryTimers[t]);
    for (const t of Object.keys(this.links)) this.dropLink(t);
    this.reselect('manual');
  }
  makeLink(t) {
    if (t === 'lan') return new LanLink({ token: this.token });
    if (t === 'internet') { const l = new RelayLink(this.relayTarget); l.onwait = m => this.emit('relay', { state: 'waiting', ...m }); return l; }
    return new BleLink({ ...this.bleTarget, name: this.deviceName });
  }
  async startLink(t) {
    const cur = this.links[t];
    if (cur && (cur.state === 'connecting' || cur.state === 'up' || cur.state === 'away')) return;
    const link = this.links[t] = this.makeLink(t);
    link.state = 'connecting';
    if (!this.active) this.setStatus(this.retry[t] ? 'reconnecting' : 'connecting');
    try {
      const info = await link.connect();
      if (this.links[t] !== link || !this.want) { link.close(); return; }
      this.linkUp(link, info);
    } catch (e) {
      if (this.links[t] !== link) return;
      link.state = 'down';
      this.linkFailed(link, e);
    }
  }
  linkUp(link, info) {
    const t = link.id; this.retry[t] = 0;
    link.onmessage = m => this.onLinkMessage(link, m);
    link.onclose = i => this.onLinkClose(link, i);
    link.onstate = () => this.reselect('peer');
    link.markUp();
    if (t === 'bluetooth') { this.bleTarget = { device: link.device, token: info.token || link.token, name: this.deviceName }; if (info.token) localStorage.setItem('nova.ble.token', info.token); }
    if (t === 'internet') ss.set('nova.relay', this.relayTarget);
    if (info.offer) this.setOffer(info.offer);
    this.reselect('up');
  }
  linkFailed(link, e) {
    this.emit('linkerror', { transport: link.id, message: e.message, kind: e.kind, fatal: !!e.fatal });
    if (e.fatal) this.fatal(link.id, e);
    else if (this.want && this.plan().includes(link.id)) this.scheduleRetry(link.id);
    this.reselect('failed');
  }
  onLinkClose(link, info) {
    for (const [id, p] of this.pending) if (p.link === link.id) { clearTimeout(p.t); this.pending.delete(id); p.res({ ok: false, error: 'Connection lost' }); }
    const was = this.active === link.id;
    this.reselect(was ? 'lost' : 'standby-lost');
    if (info && info.fatal) return this.fatal(link.id, info);
    if (this.want && this.plan().includes(link.id)) this.scheduleRetry(link.id);
  }
  fatal(t, e) {
    this.dropLink(t);
    if (t === 'lan' && e.kind === 'auth') { this.setToken(null); this.want = false; this.emit('unauthorized'); }
    else if (t === 'internet') { this.clearRelay(); this.emit('relay', { state: e.kind || 'ended', message: e.message }); }
    else if (t === 'bluetooth') { this.bleTarget = null; localStorage.removeItem('nova.ble.token'); }
    if (!Object.values(this.links).some(l => l && l.state !== 'down')) this.want = false;
    this.reselect('fatal');
  }
  scheduleRetry(t) {
    const n = this.retry[t] = (this.retry[t] || 0) + 1;
    clearTimeout(this.retryTimers[t]);
    this.retryTimers[t] = setTimeout(() => { if (this.want) this.startLink(t); }, Math.min(400 * 2 ** Math.min(n, 4), 5000));
  }
  dropLink(t) {
    const l = this.links[t]; delete this.links[t]; clearTimeout(this.retryTimers[t]);
    if (l) { l.onclose = () => {}; l.stopPing(); l.close(); }
  }
  /** choose the best usable link; announce changes */
  reselect(reason) {
    const best = PRIORITY.map(t => this.links[t]).find(l => l && l.usable());
    if (best) {
      const changed = this.active !== best.id, wasConnected = this.status === 'connected', from = this.active;
      this.active = best.id; this.caps = best.caps;
      if (!wasConnected) this.since = Date.now();
      this.setStatus('connected');
      if (changed) { this.labels = { ...(this.labels || {}), [best.id]: best.label }; this.emit('transport', { id: best.id, label: best.label, reason, from, fromLabel: from && this.labels && this.labels[from] }); this.emit('authed', best.info || {}); }
    } else {
      this.active = null;
      const trying = Object.values(this.links).some(l => l && l.state === 'connecting');
      this.setStatus(!this.want ? 'disconnected' : trying ? (this.retries ? 'reconnecting' : 'connecting') : 'reconnecting');
    }
  }
  setOffer(o) {
    if (!BleLink.supported() || (this.links.bluetooth && this.links.bluetooth.state === 'up') || this.mode === 'lan' || this.mode === 'internet') return;
    this.offer = { ...o, at: Date.now() };
    this.emit('offer', this.offer);
  }
  /** Must run from a click: the browser shows its Bluetooth chooser. */
  async connectBluetooth(code) {
    this.bleTarget = { code, name: this.deviceName, token: localStorage.getItem('nova.ble.token') || undefined };
    this.want = true;
    this.dropLink('bluetooth');
    await this.startLink('bluetooth');
    if (!this.links.bluetooth || this.links.bluetooth.state !== 'up') throw new Error('Bluetooth did not connect');
    this.offer = null; this.emit('offer', null);
  }
  upgradeToBluetooth() { return this.connectBluetooth(this.offer && this.offer.ticket); }

  // ---- messages -----------------------------------------------------------------------------------------------
  onLinkMessage(link, m) {
    switch (m.type) {
      case 'pong': { const r = link.pong(m); if (link.id === this.active) this.emit('rtt', r); break; }
      case 'result': { const p = this.pending.get(m.id); if (p) { clearTimeout(p.t); this.pending.delete(m.id); p.res(m); } break; }
      case 'revoked': case 'session_expired':
        this.want = false; if (link.id === 'lan') this.setToken(null);
        for (const t of Object.keys(this.links)) this.dropLink(t);
        this.reselect('revoked'); this.emit(m.type, m); break;
      case 'transport_offer': this.setOffer(m); break;
      default: if (link.id === this.active) this.emit('message', m);
    }
  }
  send(msg) { const l = this.activeLink(); return !!(l && l.send(msg)); }
  action(action, profileId) {
    const id = this.nextId++;
    return new Promise(res => {
      const link = this.active;
      const t = setTimeout(() => { this.pending.delete(id); res({ ok: false, error: 'The other device did not respond' }); }, 5000);
      this.pending.set(id, { res, t, link });
      if (!this.send({ type: 'action', id, action, profile_id: profileId })) { clearTimeout(t); this.pending.delete(id); res({ ok: false, error: 'Not connected' }); }
    });
  }
}
