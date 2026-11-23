// NOVA mobile: app shell, boot sequences (Wi-Fi host / online website), navigation, transport status.
import { h, toast } from '../components/ui.js';
import { icon } from '../components/icons.js';
import { client, S, on, emit, curPage } from './state.js';
import { loadProfile, navigate } from '../profiles/store.js';
import { applyTheme } from './theme.js';
import { renderDeckView } from '../pages/deck_view.js';
import { renderDashboard } from '../pages/dashboard.js';
import { renderProfiles } from '../pages/profiles.js';
import { renderMacros } from '../pages/macros.js';
import { renderSettings } from '../pages/settings.js';
import { renderPair, renderUnavailable } from '../pages/pair.js';
import { renderRole } from '../pages/role.js';
import { renderReceive } from '../pages/receive.js';
import { renderJoin } from '../pages/join.js';

const app = document.getElementById('app');
const VIEWS = [['deck', 'Deck', 'keyboard', renderDeckView], ['dashboard', 'Status', 'activity', renderDashboard], ['profiles', 'Profiles', 'layers', renderProfiles], ['macros', 'Macros', 'zap', renderMacros], ['settings', 'Settings', 'settings', renderSettings]];
let cleanup = null, wake = null, shellShown = false, leaveReceive = null;

async function loadBootstrapAndProfile() {
  S.boot = await client.api('/api/bootstrap');
  S.inputEnabled = S.boot.input_enabled;
  const saved = localStorage.getItem('nova.profile');
  const ok = id => S.boot.profiles.find(p => p.id === id && !p.corrupted);
  const id = ok(saved) ? saved : ok(S.boot.active_profile) ? S.boot.active_profile : (S.boot.profiles.find(p => !p.corrupted) || {}).id;
  if (!id) throw new Error('All profiles are damaged. Restore a backup or reset a profile from the laptop.');
  await loadProfile(id); applyTheme();
}

// ---------------------------------------------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------------------------------------------
async function boot() {
  applyTheme();
  let who;
  try { who = await (await fetch('/api/whoami')).json(); } catch { return renderUnavailable(app, boot); }
  S.isLocal = who.local; S.demo = !!who.demo; client.online = S.demo;
  if (S.demo) return bootOnline();
  if (!client.token && S.isLocal) { try { await client.localSession(); } catch (e) { return renderUnavailable(app, boot, e.message); } }
  if (!client.token) return renderPair(app, boot);
  try { await loadBootstrapAndProfile(); }
  catch (e) {
    if (e.status === 401) { client.setToken(null); return S.isLocal ? boot() : renderPair(app, boot, 'Your session expired. Pair again.'); }
    return renderUnavailable(app, boot, e.message);
  }
  shell(); showView(S.view);
  client.connect();
}

/** The website: pick a role, then Receive (show code + QR) or Transmit (connect and control). */
async function bootOnline() {
  const join = new URLSearchParams(location.hash.slice(1)).get('join');
  if (join) { sessionStorage.setItem('nova.role', 'transmit'); history.replaceState(null, '', location.pathname); }
  const role = sessionStorage.getItem('nova.role');
  if (!role) return renderRole(app, r => { sessionStorage.setItem('nova.role', r); bootOnline(); });
  if (role === 'receive') { leaveReceive = renderReceive(app, { onBack: resetRole }); return; }
  if (client.relayTarget && client.relayTarget.resume && !join) {            // page reload during a session: rejoin silently
    try { await prepareTransmit(); client.setMode(client.mode); shell(); showView(S.view); client.connect(); return; } catch { /* fall through to join screen */ }
  }
  renderJoin(app, { prefill: join || '', onSubmit: startTransmit, onBack: resetRole });
}
function resetRole() { client.disconnect(); client.clearRelay(); sessionStorage.removeItem('nova.role'); shellShown = false; bootOnline(); }

async function prepareTransmit() {
  if (!client.token) await client.demoSession();
  try { await loadBootstrapAndProfile(); }
  catch (e) { if (e.status !== 401) throw e; client.setToken(null); await client.demoSession(); await loadBootstrapAndProfile(); }
}
const FRIENDLY = { denied: 'The other device declined the connection.', timeout: 'The other device did not answer in time.', ended: 'The other device ended the session.' };
async function startTransmit({ mode, code, name }) {
  client.deviceName = name; localStorage.setItem('nova.device', name);
  client.setMode(mode);
  if (mode === 'bluetooth') {
    await client.connectBluetooth(code);                                      // first: the browser's chooser needs the click gesture
    await prepareTransmit();
    client.send({ type: 'state', profile_id: S.profile.id, page_id: curPage().id }); client.send({ type: 'tp_config', settings: S.profile.trackpad });
  } else {
    await prepareTransmit();
    client.useRelay(code, name);
    await new Promise((res, rej) => {
      const off = () => { client.removeEventListener('authed', ok); client.removeEventListener('relay', bad); client.removeEventListener('linkerror', fail); };
      const ok = () => { off(); res(); };
      const bad = e => { if (e.detail.state !== 'waiting') { off(); client.disconnect(); rej(new Error(FRIENDLY[e.detail.state] || e.detail.message || 'Could not connect')); } };
      const fail = e => { if (e.detail.fatal) { off(); client.disconnect(); rej(new Error(FRIENDLY[e.detail.kind] || e.detail.message)); } };
      client.addEventListener('authed', ok); client.addEventListener('relay', bad); client.addEventListener('linkerror', fail);
      client.connect();
    });
  }
  shell(); showView('deck');
}

// ---------------------------------------------------------------------------------------------------------------
// Shell
// ---------------------------------------------------------------------------------------------------------------
const pill = h('div', { class: 'pill', id: 'pill' });
const offerBar = h('div', { class: 'offer hidden' });
const content = h('main');
const nav = h('nav', { class: 'bottom' });
function shell() {
  shellShown = true;
  nav.replaceChildren(...VIEWS.map(([id, label, ic]) => h('button', { 'data-view': id, onclick: () => showView(id) }, icon(ic), label)));
  const fs = h('button', { class: 'btn icon', style: { minHeight: '32px', width: '32px' }, 'aria-label': 'Fullscreen', onclick: () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.().catch(() => {}) }, icon('monitor'));
  const leave = S.demo ? h('button', { class: 'btn icon', style: { minHeight: '32px', width: '32px' }, 'aria-label': 'Change role', title: 'Disconnect and change role', onclick: resetRole }, icon('power')) : null;
  app.replaceChildren(h('div', { class: 'col' }, h('header', { class: 'top' }, h('div', { class: 'logo' }, 'NOVA'), pill, leave, fs), offerBar, content), nav);
  paintPill(); paintOffer();
}
function showView(id) {
  cleanup && cleanup(); cleanup = null; S.view = id; S.editing = id === 'deck' ? S.editing : false;
  content.replaceChildren();
  nav.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.view === id));
  cleanup = VIEWS.find(v => v[0] === id)[3](content);
}
function paintPill() {
  if (!S.boot) return;
  const map = { connected: ['on', S.boot.host], connecting: ['wait', 'Connecting…'], reconnecting: ['wait', 'Reconnecting…'], disconnected: ['', 'Offline'] };
  const [cls, text] = map[S.status];
  const link = client.activeLink();
  const label = S.status === 'connected' ? `${link ? link.label : ''}${client.rtt != null ? ' · ' + Math.round(client.rtt) + ' ms' : ''}` : text;
  pill.replaceChildren(h('span', { class: 'dot ' + cls }), label);
  pill.dataset.transport = client.active || '';
}
function paintOffer() {
  const o = client.offer;
  offerBar.classList.toggle('hidden', !o);
  if (!o) return;
  offerBar.replaceChildren(icon('bluetooth'), h('span', { style: { flex: 1 } }, 'Bluetooth is available — smoother and works without internet.'),
    h('button', { class: 'btn primary', style: { minHeight: '34px' }, onclick: async () => {
      try { await client.upgradeToBluetooth(); toast('Switched to Bluetooth', 'ok'); } catch (e) { toast(e.message, 'error'); }
    } }, 'Switch'),
    h('button', { class: 'btn icon', style: { minHeight: '34px', width: '34px' }, 'aria-label': 'Dismiss', onclick: () => { client.offer = null; paintOffer(); } }, icon('x')));
}
async function keepAwake() {
  try {
    if (S.status === 'connected' && S.profile && S.profile.preferences.keep_awake && 'wakeLock' in navigator && !wake) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); }
    else if ((S.status !== 'connected' || !S.profile || !S.profile.preferences.keep_awake) && wake) { await wake.release(); wake = null; }
  } catch { /* not allowed (needs a secure context on some browsers) */ }
}

// ---------------------------------------------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------------------------------------------
client.addEventListener('status', e => {
  S.status = e.detail;
  if (S.status !== 'connected') { S.toggles.clear(); emit('toggles'); }   // the receiver already released every held key
  if (S.boot) paintPill();
  emit('status'); keepAwake();
});
client.addEventListener('rtt', () => S.boot && paintPill());
client.addEventListener('transport', e => {
  paintPill();
  const { label, fromLabel, reason } = e.detail;
  if (fromLabel && fromLabel !== label) toast(reason === 'lost' ? `${fromLabel} dropped — switched to ${label}` : `Now using ${label}`, reason === 'lost' ? 'error' : 'ok');
});
client.addEventListener('offer', () => shellShown && paintOffer());
client.addEventListener('authed', e => {
  if (!S.profile) return;
  S.inputEnabled = e.detail.input_enabled !== false; emit('input');
  client.send({ type: 'state', profile_id: S.profile.id, page_id: curPage().id });
  client.send({ type: 'tp_config', settings: S.profile.trackpad });
});
client.addEventListener('unauthorized', () => { client.disconnect(); S.isLocal || S.demo ? boot() : renderPair(app, boot, 'Your session expired or was removed. Pair again.'); });
for (const t of ['revoked', 'session_expired']) client.addEventListener(t, e => { toast(e.detail.message, 'error'); S.demo ? resetRole() : renderPair(app, boot, e.detail.message); });
client.addEventListener('relay', e => {
  if (!shellShown || e.detail.state === 'waiting') return;
  toast(FRIENDLY[e.detail.state] || e.detail.message || 'Session ended', 'error');
  resetRole();
});
client.addEventListener('message', e => {
  const m = e.detail;
  if (m.type === 'macro_status') { S.macroStatus = m; emit('macro'); }
  else if (m.type === 'navigate') navigate(m.target);
  else if (m.type === 'input_state') { S.inputEnabled = m.enabled; emit('input'); toast(m.enabled ? 'Input resumed' : 'Input paused on the other device', m.enabled ? 'ok' : 'error'); }
  else if (m.type === 'error' && m.code !== 'rate_limited') toast(m.message, 'error');
});
on('wake', keepAwake);
on('profile', () => applyTheme()); on('rebuild', () => applyTheme());
document.addEventListener('visibilitychange', keepAwake);
document.addEventListener('contextmenu', e => e.preventDefault());
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('/sw.js').catch(() => {});
boot();
