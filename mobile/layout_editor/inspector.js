// Button editor: live preview, label, icon, colours, size, kind and both actions.
import { h, modal, toast, confirmDialog, uid } from '../components/ui.js';
import { icon, ICON_NAMES } from '../components/icons.js';
import { actionEditor, describeAction } from '../components/action_editor.js';
import { S, emit, curPage } from '../app/state.js';
import { mutate, pushUndo } from '../profiles/store.js';
import { faceOf, styleKey } from '../controls/deck.js';
import { overlaps, resizeTarget } from './geometry.js';

const ACCENTS = ['#22d3ee', '#60a5fa', '#a78bfa', '#f472b6', '#f87171', '#fbbf24', '#34d399', '#e7ebf2'];

export function renderInspector() {
  const page = curPage(), b = page.buttons.find(x => x.id === S.selected);
  if (!b) return h('div', { class: 'stack' }, h('h3', { class: 'muted' }, 'Layout Studio'),
    h('p', { class: 'small muted' }, 'Tap a button to edit it. Drag to move, pull the round handle to resize, tap a “+” cell to add a button. Changes save automatically and can be undone.'));
  const live = () => curPage().buttons.find(x => x.id === b.id);
  const edit = (fn, history = true) => { mutate(() => fn(live()), { history }); paintPreview(); };
  const preview = h('div', { class: 'key', style: { width: '110px', height: '78px', margin: '0 auto 12px', gridColumn: 'auto' } });
  function paintPreview() { const cur = live(); if (!cur) return; preview.replaceChildren(...faceOf(cur)); styleKey(preview, cur); if (!cur.label && !cur.icon) preview.append(h('span', { class: 'muted' }, 'preview')); }
  paintPreview();

  const typed = (el, key) => { el.addEventListener('focus', () => pushUndo(), { once: false }); el.addEventListener('input', () => edit(x => { x[key] = el.value; }, false)); return el; };
  const label = typed(h('input', { type: 'text', maxlength: 24, value: b.label, placeholder: 'Button label' }), 'label');

  const color = (name, key) => {
    const inp = h('input', { type: 'color', value: b[key] || '#000000', onchange: () => edit(x => { x[key] = inp.value; }) });
    return h('div', { class: 'row' }, h('span', { class: 'small muted', style: { width: '90px' } }, name), inp,
      h('button', { class: 'btn', onclick: () => { edit(x => { x[key] = ''; }); inp.value = '#000000'; } }, 'Default'));
  };
  const stepper = (name, key, min, max) => h('div', { class: 'row' }, h('span', { class: 'small muted', style: { width: '90px' } }, name),
    h('div', { class: 'stepper' },
      h('button', { class: 'btn icon', onclick: () => size(key, -1) }, '−'), h('b', { 'data-size': key }, b[key]), h('button', { class: 'btn icon', onclick: () => size(key, 1) }, '+')));
  function size(key, d) {
    const cur = live(), t = resizeTarget(curPage(), cur, key === 'w' ? d : 0, key === 'h' ? d : 0);
    if (t.w === cur.w && t.h === cur.h) return toast(d > 0 ? 'No room to grow here' : 'Already the smallest size', 'error');
    if (overlaps(curPage().buttons, cur.id, t)) return toast('Another button is in the way', 'error');
    edit(x => { x.w = t.w; x.h = t.h; });
    document.querySelectorAll('[data-size]').forEach(n => { n.textContent = live()[n.dataset.size]; });
  }
  function pickIcon() {
    const grid = h('div', { class: 'icon-grid' }, h('button', { onclick: () => { edit(x => { x.icon = ''; }); close(); } }, '∅'),
      ICON_NAMES.map(n => h('button', { class: b.icon === n ? 'sel' : '', title: n, onclick: () => { edit(x => { x.icon = n; }); close(); } }, icon(n))));
    const close = modal('Choose an icon', grid, [{ label: 'Close' }]);
  }
  const kind = h('select', { onchange: e => edit(x => { x.kind = e.target.value; if (x.kind !== 'button') { x.action = null; x.long_press = null; } draw(); }) },
    [['button', 'Button'], ['volume', 'Volume slider'], ['timer', 'Presentation timer']].map(([v, l]) => h('option', { value: v, selected: v === b.kind }, l)));

  const root = h('div', { class: 'stack' });
  function draw() {
    const cur = live(); if (!cur) return;
    root.replaceChildren(preview,
      h('div', { class: 'field' }, h('label', {}, 'Label'), label),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: pickIcon }, icon(cur.icon || 'star'), cur.icon ? 'Icon: ' + cur.icon : 'Choose icon')),
      color('Text / icon', 'color'), color('Background', 'bg'), color('Border', 'border'),
      h('div', { class: 'sw' }, ACCENTS.map(c => h('button', { style: { background: c }, 'aria-label': c, onclick: () => edit(x => { x.color = c; x.border = c; }) }))),
      stepper('Width', 'w'), stepper('Height', 'h'),
      h('div', { class: 'field' }, h('label', {}, 'Type'), kind),
      cur.kind === 'button' ? h('div', {}, h('h3', { class: 'muted' }, 'On tap'), actionEditor(cur.action, a => edit(x => { x.action = a; })),
        h('h3', { class: 'muted' }, 'On long press (optional)'), actionEditor(cur.long_press, a => edit(x => { x.long_press = a; }))) : h('p', { class: 'small muted' }, cur.kind === 'volume' ? 'Slide to change volume in small steps. Windows does not report the current level, so it re-centres after release.' : 'Tap to start/stop, hold to reset.'),
      h('div', { class: 'row' },
        h('button', { class: 'btn', onclick: dup }, icon('copy'), 'Duplicate'),
        h('button', { class: 'btn danger', onclick: del }, icon('trash'), 'Delete')));
  }
  function dup() {
    const cur = live(), p = curPage();
    for (let y = 0; y + cur.h <= p.rows; y++) for (let x = 0; x + cur.w <= p.cols; x++) {
      if (!overlaps(p.buttons, '', { x, y, w: cur.w, h: cur.h })) {
        const copy = { ...JSON.parse(JSON.stringify(cur)), id: uid('b'), x, y };
        mutate(() => { curPage().buttons.push(copy); }); S.selected = copy.id; emit('select'); return;
      }
    }
    toast('No free space for a copy', 'error');
  }
  async function del() {
    if (!await confirmDialog('Delete this button?', 'Delete', true)) return;
    mutate(() => { const p = curPage(); p.buttons = p.buttons.filter(x => x.id !== b.id); }); S.selected = null; emit('select');
  }
  draw();
  return root;
}
