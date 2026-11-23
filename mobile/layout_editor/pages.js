// Page management for the Layout Studio: add, rename, icon, size, reorder, duplicate, delete.
import { h, modal, toast, confirmDialog, uid } from '../components/ui.js';
import { icon, ICON_NAMES } from '../components/icons.js';
import { S, curPage } from '../app/state.js';
import { mutate, setPage, purgeRefs } from '../profiles/store.js';
import { fitsPage } from './geometry.js';

export function addPage() {
  if (S.profile.pages.length >= 30) return toast('Page limit reached (30)', 'error');
  mutate(p => { p.pages.push({ id: uid('p'), name: 'New page', icon: 'grid', kind: 'deck', cols: 6, rows: 6, buttons: [] }); });
  setPage(S.profile.pages.length - 1);
}

export function pageSettings() {
  const page = curPage(), idx = S.pageIdx, n = S.profile.pages.length;
  const live = () => S.profile.pages.find(p => p.id === page.id);
  const name = h('input', { type: 'text', maxlength: 24, value: page.name, oninput: () => name.value.trim() && mutate(() => { live().name = name.value.trim(); }, { history: false }) });
  const step = (label, key, min, max) => {
    const val = h('b', {}, live()[key]);
    const go = d => {
      const v = live()[key] + d; if (v < min || v > max) return;
      const cols = key === 'cols' ? v : live().cols, rows = key === 'rows' ? v : live().rows;
      if (!fitsPage(live(), cols, rows)) return toast('Move or remove buttons first — one would fall outside', 'error');
      mutate(() => { live()[key] = v; }); val.textContent = v;
    };
    return h('div', { class: 'row' }, h('span', { class: 'small muted', style: { width: '90px' } }, label),
      h('div', { class: 'stepper' }, h('button', { class: 'btn icon', onclick: () => go(-1) }, '−'), val, h('button', { class: 'btn icon', onclick: () => go(1) }, '+')));
  };
  const icons = h('div', { class: 'icon-grid' }, ICON_NAMES.map(nm => h('button', { class: page.icon === nm ? 'sel' : '', title: nm, onclick: () => { mutate(() => { live().icon = nm; }); close(); } }, icon(nm))));
  const body = h('div', {}, h('div', { class: 'field' }, h('label', {}, 'Page name'), name),
    page.kind === 'deck' ? h('div', {}, step('Columns', 'cols', 2, 12), step('Rows', 'rows', 1, 16)) : h('p', { class: 'small muted' }, 'The trackpad page has a fixed layout; tune it in Settings → Touchpad.'),
    h('div', { class: 'field' }, h('label', {}, 'Page icon'), icons),
    h('div', { class: 'row' },
      h('button', { class: 'btn', disabled: idx === 0, onclick: () => { mutate(p => { [p.pages[idx - 1], p.pages[idx]] = [p.pages[idx], p.pages[idx - 1]]; }); S.pageIdx = idx - 1; close(); } }, icon('arrow_left'), 'Move earlier'),
      h('button', { class: 'btn', disabled: idx === n - 1, onclick: () => { mutate(p => { [p.pages[idx + 1], p.pages[idx]] = [p.pages[idx], p.pages[idx + 1]]; }); S.pageIdx = idx + 1; close(); } }, 'Move later', icon('arrow_right')),
      h('button', { class: 'btn', onclick: () => {
        if (n >= 30) return toast('Page limit reached (30)', 'error');
        const copy = JSON.parse(JSON.stringify(live())); copy.id = uid('p'); copy.name = (copy.name + ' copy').slice(0, 24);
        mutate(p => { p.pages.splice(idx + 1, 0, copy); }); close(); setPage(idx + 1);
      } }, icon('copy'), 'Duplicate'),
      h('button', { class: 'btn danger', onclick: async () => {
        if (n <= 1) return toast('A profile needs at least one page', 'error');
        if (!await confirmDialog(`Delete page “${page.name}”?`, 'Delete', true)) return;
        close(); mutate(p => { purgeRefs(p, 'page', page.id); p.pages = p.pages.filter(x => x.id !== page.id); }); setPage(Math.max(0, idx - 1));
      } }, icon('trash'), 'Delete')));
  const close = modal('Page settings', body, [{ label: 'Done', kind: 'primary' }]);
}
