import { h, toast, confirmDialog, fmtDur } from '../components/ui.js';
import { icon } from '../components/icons.js';
import { client, S, on, curPage, emit } from '../app/state.js';

function spark(vals) {
  const w = 280, hgt = 44, el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el.setAttribute('viewBox', `0 0 ${w} ${hgt}`); el.setAttribute('class', 'spark'); el.setAttribute('aria-label', 'Latency history');
  if (vals.length > 1) {
    const max = Math.max(...vals, 20), step = w / (vals.length - 1);
    const pl = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    pl.setAttribute('points', vals.map((v, i) => `${(i * step).toFixed(1)},${(hgt - 4 - (v / max) * (hgt - 8)).toFixed(1)}`).join(' '));
    pl.setAttribute('fill', 'none'); pl.setAttribute('stroke', 'var(--accent)'); pl.setAttribute('stroke-width', '2'); el.append(pl);
  }
  return el;
}
const quality = avg => avg < 35 ? ['Excellent', 'ok'] : avg < 90 ? ['Good', 'ok'] : avg < 180 ? ['Fair', ''] : ['Poor', 'bad'];

export function renderDashboard(root) {
  const box = h('div', { class: 'pad stack' });
  root.append(h('div', { class: 'scroll' }, box));
  let dash = null, devices = [], err = '', demoLog = [];
  async function load() {
    try { dash = await client.api('/api/dashboard'); devices = (await client.api('/api/devices')).devices; err = ''; }
    catch (e) { err = e.message; }
    draw();
  }
  function draw() {
    const st = client.stats(), dot = S.status === 'connected' ? 'on' : S.status === 'disconnected' ? '' : 'wait';
    const row = (k, v) => [h('dt', { class: 'muted' }, k), h('dd', {}, v)];
    const [qLabel, qCls] = st ? quality(st.avg) : ['—', ''];
    box.replaceChildren(
      err ? h('div', { class: 'banner bad' }, err) : null,
      h('div', { class: 'card' }, h('h3', {}, 'Connection'),
        h('div', { class: 'row', style: { marginBottom: '8px', fontSize: '17px' } }, h('span', { class: 'dot ' + dot }), h('b', {}, { connected: 'Connected', connecting: 'Connecting…', reconnecting: 'Reconnecting…', disconnected: 'Disconnected' }[S.status])),
        h('dl', { class: 'grid2' },
          row('Phone', S.boot.device.name), row('Receiver', S.boot.host), row('Transport', client.activeLink() ? client.activeLink().label : '—'),
          row('Connected for', S.status === 'connected' ? fmtDur((Date.now() - client.since) / 1000) : '—'),
          row('Latency', st ? `${st.last.toFixed(0)} ms (avg ${st.avg.toFixed(0)}, min ${st.min.toFixed(0)}, max ${st.max.toFixed(0)})` : S.status === 'connected' ? 'Measuring…' : '—'),
          row('Jitter', st && st.n > 1 ? st.jitter.toFixed(1) + ' ms' : '—'),
          row('Quality', st ? h('span', { class: 'chip ' + qCls }, qLabel) : '—'),
          row('Reconnection', S.status === 'reconnecting' ? `Retry #${client.retries}` : client.want ? 'Automatic' : 'Off')),
        spark(client.activeLink() ? client.activeLink().rtts : []),
        h('p', { class: 'small muted' }, 'Latency is the measured round trip to the laptop. Quality is a rough label derived from it; Wi-Fi signal strength is not available to a web page.'),
        h('div', { class: 'row' }, S.status === 'disconnected'
          ? h('button', { class: 'btn primary', onclick: () => client.connect() }, icon('wifi'), 'Reconnect')
          : h('button', { class: 'btn', onclick: () => client.disconnect() }, icon('power'), 'Disconnect'),
          h('button', { class: 'btn danger', onclick: forget }, 'Forget this phone'))),
      h('div', { class: 'card' }, h('h3', {}, 'Session'),
        h('dl', { class: 'grid2' }, row('Active profile', S.profile.name), row('Active page', curPage().name),
          row('Input', h('span', { class: 'chip ' + (S.inputEnabled ? 'ok' : 'bad') }, S.inputEnabled ? 'Enabled' : 'Paused on laptop'))),
        S.isLocal ? h('button', { class: 'btn ' + (S.inputEnabled ? 'danger' : 'primary'), onclick: toggleInput }, S.inputEnabled ? 'Pause all input now' : 'Resume input') : null),
      h('div', { class: 'card' }, h('h3', {}, 'Paired devices'),
        h('div', { class: 'list' }, devices.filter(d => !d.revoked).map(d => h('div', { class: 'item' },
          h('span', { class: 'dot ' + (d.online ? 'on' : '') }), h('div', { class: 'grow' }, h('b', {}, d.name), d.current ? h('span', { class: 'chip acc', style: { marginLeft: '6px' } }, 'this device') : null,
            h('div', { class: 'small muted' }, d.last_seen ? 'Last seen ' + new Date(d.last_seen * 1000).toLocaleString() : '')),
          (S.isLocal || d.current) ? h('button', { class: 'btn', onclick: () => revoke(d) }, 'Revoke') : null)),
          !devices.length ? h('p', { class: 'muted small' }, 'No devices.') : null)),
      h('div', { class: 'card' }, h('h3', {}, 'Links'),
        h('div', { class: 'list' }, client.linkStats().map(l => h('div', { class: 'item' }, h('span', { class: 'dot ' + (l.state === 'up' ? 'on' : l.state === 'connecting' ? 'wait' : '') }),
          h('div', { class: 'grow' }, h('b', {}, l.label), l.active ? h('span', { class: 'chip acc', style: { marginLeft: '6px' } }, 'active') : l.state === 'up' ? h('span', { class: 'chip', style: { marginLeft: '6px' } }, 'standby') : null),
          h('span', { class: 'small muted' }, l.stats ? l.stats.avg.toFixed(0) + ' ms' : l.state))))),
      dash && dash.connections.length ? h('div', { class: 'card' }, h('h3', {}, 'Live on the laptop'),
        h('div', { class: 'list' }, dash.connections.map(c => h('div', { class: 'item' }, h('div', { class: 'grow' }, h('b', {}, c.device_name), h('div', { class: 'small muted' }, `${c.profile_id || '—'} · ${c.page_id || '—'}`)),
          h('span', { class: 'chip' }, c.latency ? c.latency.avg_ms + ' ms' : 'no data'))))) : null);
  }
  async function forget() {
    if (!await confirmDialog('Remove this phone from the laptop? You will need a new pairing code to connect again.', 'Forget', true)) return;
    try { await client.api('/api/devices/' + S.boot.device.id, { method: 'DELETE' }); } catch (e) { return toast(e.message, 'error'); }
    client.disconnect(); client.setToken(null); location.reload();
  }
  async function revoke(d) {
    if (!await confirmDialog(`Revoke “${d.name}”? It will be disconnected immediately.`, 'Revoke', true)) return;
    try { await client.api('/api/devices/' + d.id, { method: 'DELETE' }); } catch (e) { return toast(e.message, 'error'); }
    if (d.current) { client.disconnect(); client.setToken(null); location.reload(); } else load();
  }
  async function toggleInput() {
    try { const r = await client.api('/api/local/input', { method: 'POST', body: { enabled: !S.inputEnabled } }); S.inputEnabled = r.enabled; emit('input'); draw(); }
    catch (e) { toast(e.message, 'error'); }
  }
  load(); draw();
  const iv = setInterval(load, 3000), iv2 = setInterval(draw, 1000);
  const unsubs = [on('status', draw), on('input', draw)];
  return () => { clearInterval(iv); clearInterval(iv2); unsubs.forEach(u => u()); };
}
