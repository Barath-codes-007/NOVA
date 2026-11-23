import { h } from '../components/ui.js';
import { icon } from '../components/icons.js';
import { client, S, on, curPage } from '../app/state.js';
import { renderDeck, watchFit } from '../controls/deck.js';
import { renderTrackpad } from '../touchpad/trackpad.js';
import { renderEditorDeck } from '../layout_editor/editor.js';
import { renderInspector } from '../layout_editor/inspector.js';
import { addPage, pageSettings } from '../layout_editor/pages.js';
import { undoEdit, redoEdit, canUndo, canRedo, setPage, switchProfile, flush } from '../profiles/store.js';

export function renderDeckView(root) {
  const banner = h('div'), bar = h('div', { class: 'toolbar' }), tabs = h('div', { class: 'tabs' });
  const body = h('div', { class: 'deck-wrap' }), side = h('div', { class: 'sheet' });
  root.append(banner, h('div', { class: 'deckpane' }, h('div', { class: 'left' }, bar, tabs, body), side));
  let cleanup = null, unfit = null;
  const saveEl = h('span', { class: 'save' });
  const paintSave = () => { saveEl.textContent = { saved: 'Saved ✓', saving: 'Saving…', error: 'Not saved' }[S.saveState]; };

  function drawBanner() {
    banner.replaceChildren();
    if (S.boot.demo) banner.append(h('div', { class: 'banner' }, 'Online demo — everything is simulated; no real computer is controlled. Download NOVA to control your own laptop.'));
    if (!S.inputEnabled) banner.append(h('div', { class: 'banner bad' }, 'Input is paused on the laptop. Controls will not work until it is resumed.'));
    else if (S.status !== 'connected') banner.append(h('div', { class: 'banner' }, S.status === 'reconnecting' ? 'Connection lost — reconnecting…' : S.status === 'connecting' ? 'Connecting…' : 'Offline. Open Dashboard to reconnect.'));
  }
  function drawBar() {
    const profileSel = h('select', { 'aria-label': 'Profile', onchange: e => switchProfile(e.target.value) },
      S.boot.profiles.filter(p => !p.corrupted).map(p => h('option', { value: p.id, selected: p.id === S.profile.id }, p.name)));
    bar.replaceChildren(profileSel);
    if (S.editing) {
      paintSave();
      bar.append(h('button', { class: 'btn icon', 'aria-label': 'Undo', disabled: !canUndo(), onclick: undoEdit }, icon('undo')),
        h('button', { class: 'btn icon', 'aria-label': 'Redo', disabled: !canRedo(), onclick: redoEdit }, icon('redo')),
        h('button', { class: 'btn', onclick: addPage }, icon('plus'), 'Page'),
        h('button', { class: 'btn', onclick: pageSettings }, icon('sliders'), 'Page'),
        saveEl,
        h('button', { class: 'btn primary', style: { marginLeft: 'auto' }, onclick: () => { S.editing = false; S.selected = null; flush(); drawAll(); } }, icon('check'), 'Done'));
    } else {
      bar.append(h('button', { class: 'btn', style: { marginLeft: 'auto' }, onclick: () => { S.editing = true; drawAll(); } }, icon('pencil'), 'Edit layout'));
    }
  }
  function drawTabs() {
    tabs.replaceChildren(...S.profile.pages.map((p, i) => h('button', { class: i === S.pageIdx ? 'active' : '', onclick: () => setPage(i) }, icon(p.icon), p.name)));
    tabs.children[S.pageIdx]?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }
  function drawBody() {
    cleanup && cleanup(); unfit && unfit(); cleanup = unfit = null; body.replaceChildren();
    const page = curPage(), tp = page.kind === 'trackpad';
    body.className = 'deck-wrap' + (tp && !S.editing ? ' tpwrap' : '');
    if (tp) {
      if (S.editing) body.append(h('div', { class: 'pad' }, h('div', { class: 'card' }, 'The trackpad page has a fixed layout. Use “Page” to rename or reorder it, and Settings → Touchpad to tune speed and gestures.')));
      else cleanup = renderTrackpad(body);
      return;
    }
    const deck = S.editing ? renderEditorDeck(page) : renderDeck(page);
    body.append(deck); unfit = watchFit(body, deck, page.rows, page.rows >= 8 ? 40 : 56);
  }
  function drawSide() { side.classList.toggle('hidden', !S.editing); if (S.editing) side.replaceChildren(renderInspector()); }
  const drawAll = () => { drawBanner(); drawBar(); drawTabs(); drawBody(); drawSide(); };
  drawAll();

  const unsubs = [
    on('profile', () => { drawBar(); drawTabs(); drawBody(); }), on('rebuild', drawAll), on('profile-switched', drawAll),
    on('page', () => { drawTabs(); drawBody(); drawSide(); }), on('select', drawSide), on('save', () => { if (S.editing) paintSave(); }),
    on('status', drawBanner), on('input', drawBanner),
  ];
  return () => { unsubs.forEach(u => u()); cleanup && cleanup(); unfit && unfit(); };
}
