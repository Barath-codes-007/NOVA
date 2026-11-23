// Transmit: choose how to connect (Auto / Bluetooth / Internet), enter the code or scan the QR.
import { h, toast, modal } from '../components/ui.js';
import { icon } from '../components/icons.js';
import { client } from '../app/state.js';
import { BleLink } from '../connection/links/ble.js';
import { extractCode, scannerSupported, startScanner } from '../components/qr.js';

const MODES = [
  ['auto', 'Auto', 'bluetooth', 'Connects instantly, then offers Bluetooth for the smoothest control and falls back automatically.'],
  ['bluetooth', 'Bluetooth', 'bluetooth', 'Direct link to NOVA Host on a nearby Windows PC. Lowest delay, works without internet. Needs Chrome/Edge.'],
  ['internet', 'Internet', 'globe', 'Works from anywhere through this website. The other device must approve.'],
];

export function renderJoin(root, { prefill = '', onSubmit, onBack }) {
  let mode = localStorage.getItem('nova.mode') || 'auto';
  if (!MODES.some(m => m[0] === mode)) mode = 'auto';
  const code = h('input', { type: 'text', id: 'join-code', maxlength: 9, autocomplete: 'off', autocapitalize: 'characters', placeholder: 'ABCD-EFGH', value: prefill, style: { textAlign: 'center', fontSize: '24px', letterSpacing: '.15em' } });
  const name = h('input', { type: 'text', id: 'join-name', maxlength: 40, value: localStorage.getItem('nova.device') || 'My phone' });
  const err = h('div', { class: 'hint-bad' }), info = h('div', { class: 'small muted' });
  const fmt = () => { const raw = code.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8); code.value = raw.length > 4 ? raw.slice(0, 4) + '-' + raw.slice(4) : raw; };
  code.addEventListener('input', fmt); fmt();

  const seg = h('div', { class: 'seg', style: { padding: 0 } });
  const help = h('p', { class: 'small muted', style: { margin: 0 } });
  const paint = () => {
    seg.replaceChildren(...MODES.map(([id, label, ic]) => {
      const dis = id === 'bluetooth' && !BleLink.supported();
      return h('button', { class: id === mode ? 'active' : '', 'data-mode': id, disabled: dis, onclick: () => { mode = id; localStorage.setItem('nova.mode', id); paint(); } }, icon(ic), ' ', label);
    }));
    const cur = MODES.find(m => m[0] === mode);
    help.textContent = cur[3] + (!BleLink.supported() && mode !== 'bluetooth' ? '' : '');
    if (!BleLink.supported()) info.textContent = 'Bluetooth needs Chrome or Edge on an HTTPS page; it is unavailable here.'; else info.textContent = '';
    go.textContent = mode === 'bluetooth' ? 'Find NOVA Host…' : 'Connect';
  };
  const go = h('button', { class: 'btn primary', id: 'join-go', onclick: async () => {
    err.textContent = ''; const c = code.value.replace('-', '');
    if (c.length !== 8) { err.textContent = 'The code has 8 letters/numbers (like ABCD-EFGH).'; return; }
    go.disabled = true; status('Connecting…');
    const waitHandler = e => { if (e.detail.state === 'waiting') status('Waiting for approval on the other device…'); };
    client.addEventListener('relay', waitHandler);
    try { await onSubmit({ mode, code: code.value, name: name.value.trim() || 'Phone' }); }
    catch (e) { err.textContent = e.message; status(''); go.disabled = false; }
    finally { client.removeEventListener('relay', waitHandler); }
  } }, 'Connect');
  const statusEl = h('div', { class: 'small', style: { color: 'var(--accent)' } });
  const status = t => { statusEl.textContent = t; };

  const scan = h('button', { class: 'btn', id: 'join-scan', onclick: () => {
    const video = h('video', { class: 'scan-video', muted: true, playsinline: true });
    const msg = h('p', { class: 'small muted' }, 'Point the camera at the QR code shown on the other device.');
    let stop = null;
    const close = modal('Scan QR code', h('div', {}, video, msg), [{ label: 'Cancel', onClick: () => { stop && stop(); } }]);
    startScanner(video, text => {
      const c = extractCode(text);
      if (!c) { msg.textContent = 'That QR code is not a NOVA code.'; return; }
      code.value = c; fmt(); close(); toast('Code scanned', 'ok');
    }).then(s => { stop = s; }, e => { msg.textContent = 'Camera unavailable: ' + (e.message || e.name) + '. Type the code instead.'; });
  } }, icon('qr'), 'Scan QR');
  if (!scannerSupported()) scan.disabled = true;

  paint();
  root.replaceChildren(h('div', { class: 'pair' },
    h('div', { style: { textAlign: 'center' } }, h('div', { class: 'logo' }, 'NOVA'), h('div', { class: 'muted small' }, 'Transmit — be the remote')),
    h('div', { class: 'card stack' },
      h('div', { class: 'field', style: { margin: 0 } }, h('label', {}, 'Connection'), seg), help, info,
      h('div', { class: 'field', style: { margin: 0 } }, h('label', {}, 'Code from the other device'), code),
      h('div', { class: 'row' }, scan), h('div', { class: 'field', style: { margin: 0 } }, h('label', {}, 'This device’s name'), name), err, statusEl, go),
    h('button', { class: 'btn', onclick: onBack }, icon('arrow_left'), 'Back')));
  return () => {};
}
