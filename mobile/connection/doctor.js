// "Connection Doctor": honest checks with fixes, so users never have to guess why a transport is unavailable.
import { BleLink } from './links/ble.js';
export async function diagnose(client) {
  const out = [], add = (id, label, ok, detail, hint = '') => out.push({ id, label, ok, detail, hint });
  add('secure', 'Secure page (HTTPS)', window.isSecureContext, window.isSecureContext ? 'Yes' : 'No — Bluetooth, camera and install are blocked on plain http://',
    'Open the HTTPS NOVA website, or enable HTTPS on the host (scripts/make_https_cert.md).');
  add('ble', 'Web Bluetooth in this browser', !!navigator.bluetooth, navigator.bluetooth ? 'Available' : 'Not available', 'Use Chrome or Edge (Android or Windows). iPhone/Safari does not support Web Bluetooth.');
  add('camera', 'Camera for QR scanning', !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) && window.isSecureContext, 'Needs a secure page and permission', 'Allow camera access, or type the code instead.');
  const t0 = performance.now();
  try { const r = await fetch('/api/status', { cache: 'no-store' }); add('server', client.online ? 'NOVA website reachable' : 'NOVA host reachable', r.ok, `${Math.round(performance.now() - t0)} ms`, 'Check your Wi-Fi / internet connection.'); }
  catch { add('server', client.online ? 'NOVA website reachable' : 'NOVA host reachable', false, 'No answer', client.online ? 'Check your internet connection. Free Render sites need ~30 s to wake up.' : 'Is NOVA Host running? Same Wi-Fi? Firewall allows Python on Private networks?'); }
  for (const l of client.linkStats()) {
    const s = l.stats;
    add('link-' + l.id, `${l.label} link${l.active ? ' (active)' : ''}`, l.state === 'up', l.state === 'up' ? (s ? `${s.avg.toFixed(0)} ms avg, ${s.jitter.toFixed(1)} ms jitter` : 'Measuring…') : l.state, l.state === 'up' ? '' : 'Will reconnect automatically.');
  }
  add('mode', 'Connection mode', true, { auto: 'Auto (best available, with instant fallback)', bluetooth: 'Bluetooth only', lan: 'Wi-Fi only', internet: 'Internet only' }[client.mode]);
  return out;
}
