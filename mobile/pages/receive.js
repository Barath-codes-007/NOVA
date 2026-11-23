import { h, toast, modal } from '../components/ui.js';
import { icon } from '../components/icons.js';
import { qrSvg } from '../components/qr.js';
import { ReceiverSocket } from '../connection/receiver.js';
import { buildWorkspace } from '../receiver/workspace.js';

export function renderReceive(root, { onBack }) {
  const sock = new ReceiverSocket(localStorage.getItem('nova.device') || 'Receiver');
  let ws = null, closeAsk = null, code = '', expiresAt = 0, timer = null, peer = '';

  // ---- waiting screen (code + QR) ----
  const codeEl = h('div', { class: 'code', id: 'recv-code' }, '········'), qrBox = h('div', { class: 'qr' }), left = h('div', { class: 'small muted', style: { textAlign: 'center' } });
  const link = () => `${location.origin}/#join=${code}`;
  const waiting = h('div', { class: 'pair' },
    h('div', { style: { textAlign: 'center' } }, h('div', { class: 'logo' }, 'NOVA'), h('div', { class: 'muted small' }, 'Receiving')),
    h('div', { class: 'card stack' },
      h('p', { class: 'small muted', style: { margin: 0, textAlign: 'center' } }, 'On the other device open this website → Transmit → enter the code or scan the QR code.'),
      codeEl, qrBox, left,
      h('div', { class: 'row', style: { justifyContent: 'center' } },
        h('button', { class: 'btn', onclick: () => navigator.clipboard && navigator.clipboard.writeText(code).then(() => toast('Code copied', 'ok'), () => {}) }, icon('copy'), 'Copy code'),
        h('button', { class: 'btn', onclick: () => navigator.clipboard && navigator.clipboard.writeText(link()).then(() => toast('Link copied', 'ok'), () => {}) }, 'Copy link'),
        h('button', { class: 'btn', onclick: () => { paintCode(null); sock.newCode(); } }, 'New code')),
      h('p', { class: 'small muted', style: { margin: 0 } }, 'The code works for one device and expires if unused. You will be asked to approve before anything can control this screen.')),
    h('button', { class: 'btn', onclick: leave }, icon('arrow_left'), 'Back'));

  function paintCode(c, secs) {
    code = c || ''; codeEl.textContent = c || '········'; qrBox.replaceChildren();
    if (c) { qrBox.append(qrSvg(link(), 200)); expiresAt = Date.now() + (secs || 600) * 1000; }
    tick();
  }
  function tick() {
    const s = Math.max(0, Math.round((expiresAt - Date.now()) / 1000));
    left.textContent = code ? `Expires in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : 'Getting a code…';
  }
  timer = setInterval(tick, 1000);

  // ---- active screen ----
  function showActive() {
    if (ws) return;
    ws = buildWorkspace(window, { send: o => sock.send(o) });
    let paused = false;
    const status = h('span', {}, `Controlled by ${peer}`);
    const pauseBtn = h('button', { class: 'btn', onclick: () => { paused = !paused; ws.setPaused(paused); pauseBtn.textContent = paused ? 'Resume control' : 'Pause control'; sock.send({ type: 'input_state', enabled: !paused }); } }, 'Pause control');
    const bar = h('div', { class: 'toolbar ws-bar' }, h('span', { class: 'dot on' }), status, h('span', { style: { flex: 1 } }),
      pauseBtn, h('button', { class: 'btn danger', onclick: () => { sock.newCode(); endActive(); paintCode(null); } }, 'End session'));
    root.replaceChildren(h('div', { class: 'col', style: { display: 'flex', flexDirection: 'column', height: '100%' } }, bar, ws.el));
    ws.status = status;
  }
  function endActive() { if (ws) { ws.destroy(); ws = null; } root.replaceChildren(waiting); }
  function leave() { clearInterval(timer); closeAsk && closeAsk(); endActive(); sock.stop(); onBack(); }

  // ---- relay events ----
  sock.addEventListener('control', e => {
    const m = e.detail;
    switch (m.type) {
      case 'created':
        paintCode(m.code, m.expires_in || 600);
        if (m.state === 'pending') ask(m.tx_name); else if (m.state === 'active') { peer = m.tx_name || 'a device'; showActive(); }
        break;
      case 'request': ask(m.name); break;
      case 'request_cancelled': closeAsk && closeAsk(); break;
      case 'active': peer = m.tx_name || peer || 'a device'; showActive(); break;
      case 'peer_left': if (ws) { ws.engine.releaseAll(); ws.status.textContent = `${peer} disconnected — waiting for it to come back…`; } break;
      case 'peer_back': if (ws) ws.status.textContent = `Controlled by ${peer}`; break;
      case 'expired': toast('Code expired — new code ready'); endActive(); paintCode(null); break;
      case 'ended': endActive(); paintCode(null); break;
      case 'error': toast(m.message, 'error'); break;
    }
  });
  sock.addEventListener('input', e => { if (ws) ws.engine.handle(e.detail); });
  sock.addEventListener('status', e => { if (e.detail === 'closed' && !ws) left.textContent = 'Reconnecting…'; });

  function ask(name) {
    peer = name; closeAsk && closeAsk();
    closeAsk = modal('Allow control?', h('p', {}, `“${name}” wants to control this screen. Only allow devices you recognise.`),
      [{ label: 'Deny', onClick: () => { sock.send({ type: 'deny' }); } }, { label: 'Allow', kind: 'primary', onClick: () => { sock.send({ type: 'approve' }); } }]);
  }

  root.replaceChildren(waiting);
  sock.start();
  return leave;
}
