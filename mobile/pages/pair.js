import { h } from '../components/ui.js';
import { client } from '../app/state.js';

export function renderPair(root, onPaired, notice = '') {
  const err = h('div', { class: 'hint-bad' }, notice);
  const code = h('input', { type: 'text', inputmode: 'text', autocomplete: 'off', autocorrect: 'off', maxlength: 9, placeholder: 'ABCD-EFGH', autocapitalize: 'characters', style: { textAlign: 'center', fontSize: '24px', letterSpacing: '.15em' } });
  const name = h('input', { type: 'text', maxlength: 40, value: localStorage.getItem('nova.device') || 'My phone' });
  const go = h('button', { class: 'btn primary', onclick: async () => {
    err.textContent = ''; go.disabled = true;
    try { localStorage.setItem('nova.device', name.value.trim() || 'Phone'); await client.pair(code.value.trim(), name.value.trim() || 'Phone'); onPaired(); }
    catch (e) { err.textContent = e.message; go.disabled = false; }
  } }, 'Pair this phone');
  root.replaceChildren(h('div', { class: 'pair' },
    h('div', { style: { textAlign: 'center' } }, h('div', { class: 'logo' }, 'NOVA'), h('div', { class: 'muted small' }, 'Your Phone. Your Controls. Your Laptop.')),
    h('div', { class: 'card stack' },
      h('p', { class: 'small muted', style: { margin: 0 } }, 'On the laptop, open NOVA Host and click “New pairing code”. Enter the 8-character code here. Codes work once and expire after a couple of minutes.'),
      h('div', { class: 'field' }, h('label', {}, 'Pairing code'), code), h('div', { class: 'field' }, h('label', {}, 'This phone’s name'), name), err, go),
    h('p', { class: 'small muted', style: { textAlign: 'center' } }, 'Phone and laptop must be on the same Wi-Fi network.')));
}

export function renderUnavailable(root, retry, message) {
  root.replaceChildren(h('div', { class: 'pair' }, h('div', { style: { textAlign: 'center' } }, h('div', { class: 'logo' }, 'NOVA')),
    h('div', { class: 'card stack' }, h('b', {}, 'Host unavailable'), h('p', { class: 'small muted', style: { margin: 0 } }, message || 'Could not reach NOVA on the laptop. Check that NOVA Host is running and that both devices are on the same Wi-Fi.'),
      h('button', { class: 'btn primary', onclick: retry }, 'Try again'))));
}
