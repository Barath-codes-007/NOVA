import { h } from '../components/ui.js';
import { icon } from '../components/icons.js';

export function renderRole(root, onPick) {
  const card = (role, ic, title, text) => h('button', { class: 'role-card', 'data-role': role, onclick: () => onPick(role) },
    h('span', { class: 'role-ic' }, icon(ic)), h('b', {}, title), h('span', { class: 'small muted' }, text));
  root.replaceChildren(h('div', { class: 'pair' },
    h('div', { style: { textAlign: 'center' } }, h('div', { class: 'logo' }, 'NOVA'), h('div', { class: 'muted small' }, 'Your Phone. Your Controls. Your Laptop.')),
    h('p', { style: { textAlign: 'center', margin: '4px 0' } }, 'What is this device?'),
    h('div', { class: 'role-grid' },
      card('receive', 'monitor', 'Receive', 'This screen gets controlled. It shows a code and a QR code.'),
      card('transmit', 'send', 'Transmit', 'This device is the remote. Enter the code or scan the QR.')),
    h('p', { class: 'small muted', style: { textAlign: 'center' } }, 'Want to control a whole Windows PC (real mouse and keyboard)? Install NOVA Host on it — see the README — then choose Transmit here.')));
}
