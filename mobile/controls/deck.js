// Control mode: renders a page's buttons and sends their actions. No layout changes are possible here.
import { h, toast } from '../components/ui.js';
import { icon } from '../components/icons.js';
import { client, S, on } from '../app/state.js';
import { navigate } from '../profiles/store.js';

let lastOffline = 0;
export function offlineToast() { const n = Date.now(); if (n - lastOffline > 1500) { lastOffline = n; toast('Not connected to the laptop', 'error'); } }
export const haptic = (ms = 8) => { if (S.profile && S.profile.preferences.haptics && navigator.vibrate) navigator.vibrate(ms); };

export function runAction(a) {
  if (!a) return;
  if (a.type === 'page') { navigate(a.target); return; }
  if (S.status !== 'connected') { offlineToast(); return; }
  if (a.type === 'macro' && client.active !== 'lan') {
    const m = S.profile.macros.find(x => x.id === a.macro_id);
    if (!m) return toast('That macro no longer exists', 'error');
    client.send({ type: 'macro_run', macro: m }); return;
  }
  client.action(a, S.profile.id).then(r => { if (!r.ok) toast(r.error || 'Action failed', 'error'); });
}
export function styleKey(el, b) {
  for (const [prop, v] of [['--kbg', b.bg], ['--kcolor', b.color], ['--kborder', b.border]]) v ? el.style.setProperty(prop, v) : el.style.removeProperty(prop);
}
export function faceOf(b) {
  const kids = [];
  if (b.icon) kids.push(icon(b.icon));
  if (b.label) kids.push(h('span', { class: 'lbl' }, b.label));
  return kids;
}
export function placeKey(el, b) { el.style.gridColumn = `${b.x + 1} / span ${b.w}`; el.style.gridRow = `${b.y + 1} / span ${b.h}`; }

/** Keep the grid filling the available height (min row height keeps keys tappable; the wrapper scrolls if needed). */
export function watchFit(wrap, deck, rows, minRow = 40, maxRow = 150) {
  const fit = () => {
    const gap = parseFloat(getComputedStyle(deck).rowGap) || 6;
    const rh = Math.min(maxRow, Math.max(minRow, Math.floor((wrap.clientHeight - gap * (rows + 1)) / rows)));
    deck.style.setProperty('--rh', rh + 'px');
  };
  const ro = new ResizeObserver(fit); ro.observe(wrap); fit();
  return () => ro.disconnect();
}

const timerState = { running: false, t0: 0, acc: 0 };
const fmtT = ms => { const s = Math.floor(ms / 1000); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

export function renderDeck(page) {
  const deck = h('div', { class: 'deck', style: { '--cols': page.cols } });
  const refreshers = [];
  for (const b of page.buttons) deck.append(controlKey(b, refreshers));
  const refresh = () => refreshers.forEach(f => f());
  const un = on('toggles', refresh); // also cleaned up when the deck leaves the DOM
  const obs = setInterval(() => { if (!deck.isConnected) { clearInterval(obs); un(); } }, 2000);
  return deck;
}

function controlKey(b, refreshers) {
  const el = h('div', { class: 'key' + (!b.action && b.kind === 'button' ? ' empty' : ''), role: 'button', 'aria-label': b.label || b.id });
  placeKey(el, b); styleKey(el, b);
  if (b.kind === 'volume') return volumeWidget(el, b);
  if (b.kind === 'timer') return timerWidget(el, b);
  el.append(...faceOf(b));
  const a = b.action, lp = b.long_press;

  if (a && a.type === 'key' && a.mode === 'toggle') {
    const paint = () => el.classList.toggle('on', S.toggles.has(a.key));
    refreshers.push(paint); paint();
    el.addEventListener('pointerdown', e => {
      e.preventDefault(); haptic();
      if (S.toggles.has(a.key)) { client.send({ type: 'key_up', key: a.key }); S.toggles.delete(a.key); }
      else if (client.send({ type: 'key_down', key: a.key })) S.toggles.add(a.key); else offlineToast();
      paint();
    });
    return el;
  }
  if (a && a.type === 'key' && a.mode === 'hold') {
    let held = false;
    el.addEventListener('pointerdown', e => {
      e.preventDefault(); el.setPointerCapture(e.pointerId);
      if (client.send({ type: 'key_down', key: a.key })) { held = true; el.classList.add('down'); haptic(); } else offlineToast();
    });
    const up = () => { if (held) { client.send({ type: 'key_up', key: a.key }); held = false; } el.classList.remove('down'); };
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(ev, up);
    return el;
  }
  let timer = null, fired = false, sx = 0, sy = 0;
  el.addEventListener('pointerdown', e => {
    fired = false; sx = e.clientX; sy = e.clientY; el.classList.add('down');
    if (lp) timer = setTimeout(() => { fired = true; haptic(18); runAction(lp); }, 520);
  });
  const end = () => { clearTimeout(timer); el.classList.remove('down'); };
  el.addEventListener('pointercancel', end); el.addEventListener('pointerleave', end);
  el.addEventListener('pointerup', e => {
    end(); if (fired || Math.hypot(e.clientX - sx, e.clientY - sy) > 14) return;
    if (!a) return;
    haptic(); runAction(a); el.classList.add('ok'); setTimeout(() => el.classList.remove('ok'), 160);
  });
  return el;
}

function volumeWidget(el, b) {
  el.classList.add('widget');
  let last = 50;
  const input = h('input', { type: 'range', min: 0, max: 100, value: 50, 'aria-label': 'Volume' });
  input.addEventListener('input', () => {
    const steps = Math.round((+input.value - last) / 2);
    if (!steps) return;
    runAction({ type: 'media', command: steps > 0 ? 'vol_up' : 'vol_down', steps: Math.min(25, Math.abs(steps)) });
    last += steps * 2;
  });
  const recentre = () => { input.value = 50; last = 50; };
  input.addEventListener('pointerup', recentre); input.addEventListener('pointercancel', recentre);
  el.append(h('span', { class: 'lbl small' }, (b.label || 'Volume') + ' — slide to adjust'), input);
  return el;
}

function timerWidget(el, b) {
  const label = h('span', { class: 'lbl' });
  const paint = () => { label.textContent = fmtT(timerState.acc + (timerState.running ? Date.now() - timerState.t0 : 0)); el.classList.toggle('on', timerState.running); };
  el.append(icon(b.icon || 'clock'), label, h('span', { class: 'small muted' }, 'tap start/stop · hold reset'));
  paint();
  const iv = setInterval(() => { if (!el.isConnected) clearInterval(iv); else paint(); }, 500);
  let t = null, long = false;
  el.addEventListener('pointerdown', () => { long = false; t = setTimeout(() => { long = true; timerState.running = false; timerState.acc = 0; haptic(18); paint(); }, 700); });
  el.addEventListener('pointerup', () => {
    clearTimeout(t); if (long) return;
    if (timerState.running) { timerState.acc += Date.now() - timerState.t0; timerState.running = false; }
    else { timerState.t0 = Date.now(); timerState.running = true; }
    haptic(); paint();
  });
  el.addEventListener('pointercancel', () => clearTimeout(t));
  return el;
}
