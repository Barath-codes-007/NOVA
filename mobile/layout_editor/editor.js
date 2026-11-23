// Layout Studio canvas: drag to move, handle to resize, tap an empty cell to add a button. Overlaps are refused.
import { h, toast, uid } from '../components/ui.js';
import { S, emit, curPage } from '../app/state.js';
import { mutate } from '../profiles/store.js';
import { faceOf, placeKey, styleKey } from '../controls/deck.js';
import { freeCells, moveTarget, resizeTarget, overlaps } from './geometry.js';

export const newButton = (x, y) => ({ id: uid('b'), label: '', icon: '', color: '', bg: '', border: '', x, y, w: 1, h: 1, kind: 'button', action: null, long_press: null });

export function select(id, deck) {
  S.selected = id;
  deck && deck.querySelectorAll('.key').forEach(k => { const on = k.dataset.id === id; k.classList.toggle('sel', on); k.querySelector('.handle')?.remove(); if (on) k.append(h('div', { class: 'handle' })); });
  emit('select');
}

export function renderEditorDeck(page) {
  const deck = h('div', { class: 'deck edit', style: { '--cols': page.cols } });
  for (const c of freeCells(page)) {
    deck.append(h('div', { class: 'cell', style: { gridColumn: String(c.x + 1), gridRow: String(c.y + 1) }, onclick: () => {
      if (page.buttons.length >= 120) return toast('Page is full (120 buttons)', 'error');
      const b = newButton(c.x, c.y);
      mutate(() => { curPage().buttons.push(b); }); select(b.id);
    } }, '+'));
  }
  for (const b of page.buttons) deck.append(editKey(page, b, deck));
  return deck;
}

function editKey(page, b, deck) {
  const el = h('div', { class: 'key' + (S.selected === b.id ? ' sel' : ''), 'data-id': b.id }, ...faceOf(b));
  if (b.kind !== 'button') el.append(h('span', { class: 'lbl small' }, b.kind === 'volume' ? 'volume slider' : 'timer'));
  if (!b.label && !b.icon && b.kind === 'button') el.append(h('span', { class: 'lbl muted' }, '·'));
  placeKey(el, b); styleKey(el, b);
  if (S.selected === b.id) el.append(h('div', { class: 'handle' }));

  let mode = null, start = null, orig = null, draft = null;
  el.addEventListener('pointerdown', e => {
    e.preventDefault();
    mode = e.target.classList.contains('handle') ? 'resize' : 'move';
    if (S.selected !== b.id) select(b.id, deck);
    el.setPointerCapture(e.pointerId);
    start = { x: e.clientX, y: e.clientY }; orig = { x: b.x, y: b.y, w: b.w, h: b.h }; draft = null;
  });
  el.addEventListener('pointermove', e => {
    if (!mode) return;
    const cs = getComputedStyle(deck), gap = parseFloat(cs.columnGap) || 6, rh = parseFloat(cs.getPropertyValue('--rh')) || 56;
    const cw = (deck.getBoundingClientRect().width - gap * (page.cols - 1)) / page.cols + gap, ch = rh + (parseFloat(cs.rowGap) || gap);
    const dx = Math.round((e.clientX - start.x) / cw), dy = Math.round((e.clientY - start.y) / ch);
    const t = mode === 'move' ? moveTarget(page, orig, dx, dy) : resizeTarget(page, orig, dx, dy);
    if (!overlaps(page.buttons, b.id, t)) { draft = t; placeKey(el, t); }
  });
  const end = () => {
    if (!mode) return; mode = null;
    if (draft && (draft.x !== orig.x || draft.y !== orig.y || draft.w !== orig.w || draft.h !== orig.h)) {
      mutate(() => { Object.assign(curPage().buttons.find(x => x.id === b.id), draft); });
    }
    draft = null;
  };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  return el;
}
