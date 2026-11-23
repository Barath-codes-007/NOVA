import { h, modal, toast } from './ui.js';
import { client } from '../app/state.js';
import { BleLink } from '../connection/links/ble.js';

/** Pair over Bluetooth. Must be opened from a click (the browser's device chooser needs a user gesture). */
export function bleDialog(after) {
  if (!BleLink.supported()) { toast('Bluetooth needs Chrome or Edge on an HTTPS page', 'error'); return; }
  const code = h('input', { type: 'text', id: 'ble-code', maxlength: 9, autocapitalize: 'characters', placeholder: 'ABCD-EFGH', value: client.offer ? client.offer.ticket : '', style: { textAlign: 'center', fontSize: '22px', letterSpacing: '.15em' } });
  code.addEventListener('input', () => { const r = code.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8); code.value = r.length > 4 ? r.slice(0, 4) + '-' + r.slice(4) : r; });
  const err = h('div', { class: 'hint-bad' });
  modal('Connect over Bluetooth', h('div', {},
    h('p', { class: 'small muted' }, 'On the Windows PC open NOVA Host, switch Bluetooth on and click “New pairing code”. Enter that code here, then choose the PC in the browser’s list.'),
    h('div', { class: 'field' }, h('label', {}, 'Pairing code'), code), err),
  [{ label: 'Cancel' }, { label: 'Find NOVA Host…', kind: 'primary', onClick: close => {
    if (code.value.replace('-', '').length !== 8) { err.textContent = 'Enter the 8-character code.'; return false; }
    err.textContent = 'Connecting…';
    client.connectBluetooth(code.value).then(() => { close(); toast('Bluetooth connected', 'ok'); after && after(); }, e => { err.textContent = e.message; });
    return false;
  } }]);
}
