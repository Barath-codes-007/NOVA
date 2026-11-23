// Macro Studio: build sequences from approved actions, preview them for real, assign to buttons.
import { h, toast, modal, confirmDialog, promptDialog, uid } from '../components/ui.js';
import { icon } from '../components/icons.js';
import { actionEditor, describeAction } from '../components/action_editor.js';
import { client, S, on, curPage } from '../app/state.js';
import { mutate, pushUndo, purgeRefs } from '../profiles/store.js';

const MAX_STEPS = 50, MAX_DELAY = 30000;
const STEP_TYPES = ['key', 'combo', 'text', 'mouse', 'media', 'app', 'folder', 'system', 'page', 'delay'];
let openId = null;

export function renderMacros(root) {
  const box = h('div', { class: 'pad stack' });
  root.append(h('div', { class: 'scroll' }, box));
  const find = () => S.profile.macros.find(m => m.id === openId);
  const stats = m => ({ steps: m.steps.length, delay: m.steps.reduce((a, s) => a + (s.type === 'delay' ? s.ms : 0), 0) });

  function drawList() {
    box.replaceChildren(
      h('div', { class: 'row' }, h('h3', { style: { margin: 0, flex: 1 } }, `Macros in “${S.profile.name}”`),
        h('button', { class: 'btn primary', onclick: async () => {
          const name = await promptDialog('New macro', 'Name'); if (!name) return;
          if (S.profile.macros.length >= 50) return toast('Macro limit reached (50)', 'error');
          const m = { id: uid('m'), name, steps: [] }; mutate(p => { p.macros.push(m); }); openId = m.id; draw();
        } }, icon('plus'), 'New macro')),
      S.profile.macros.length ? h('div', { class: 'card list' }, S.profile.macros.map(m => h('div', { class: 'item' },
        h('div', { class: 'grow' }, h('b', {}, m.name), h('div', { class: 'small muted' }, `${m.steps.length} step${m.steps.length === 1 ? '' : 's'}`)),
        h('button', { class: 'btn', onclick: () => { openId = m.id; draw(); } }, icon('pencil'), 'Edit'),
        h('button', { class: 'btn primary', onclick: () => run(m) }, icon('play'), 'Run'))))
        : h('div', { class: 'card muted' }, 'No macros yet. A macro is a sequence of approved actions (keys, text, media, delays…) that you can put on any button. Nothing runs unless you press Run or a button that uses it.'));
  }

  function drawEditor() {
    const m = find(); if (!m) { openId = null; return drawList(); }
    const live = () => find();
    const statusEl = h('div', { class: 'small muted' });
    const paintStatus = () => {
      const s = S.macroStatus;
      if (!s || s.macro_id !== m.id) { statusEl.textContent = ''; return; }
      statusEl.textContent = s.state === 'running' ? `Running… step ${s.step}/${s.total}` : s.state === 'done' ? 'Finished ✓' : s.state === 'cancelled' ? 'Cancelled' : `Error at step ${s.step}: ${s.message}`;
      statusEl.className = 'small ' + (s.state === 'error' ? 'hint-bad' : s.state === 'done' ? '' : 'muted');
    };
    paintStatus(); macroPaint = paintStatus;
    const name = h('input', { type: 'text', value: m.name, maxlength: 40, onfocus: () => pushUndo(), oninput: () => name.value.trim() && mutate(() => { live().name = name.value.trim(); }, { history: false }) });
    const st = stats(m);
    const steps = m.steps.map((s, i) => {
      const wrap = h('div', { class: 'macro-step' }, h('div', { class: 'num' }, i + 1),
        h('div', { class: 'grow' }, actionEditor(s, a => { if (a) mutate(() => { live().steps[i] = a; }, { history: false }); }, { types: STEP_TYPES })),
        h('div', { class: 'stack', style: { gap: '4px' } },
          h('button', { class: 'btn icon', disabled: i === 0, 'aria-label': 'Move up', onclick: () => { mutate(() => { const a = live().steps; [a[i - 1], a[i]] = [a[i], a[i - 1]]; }); draw(); } }, icon('arrow_up')),
          h('button', { class: 'btn icon', disabled: i === m.steps.length - 1, 'aria-label': 'Move down', onclick: () => { mutate(() => { const a = live().steps; [a[i + 1], a[i]] = [a[i], a[i + 1]]; }); draw(); } }, icon('arrow_down')),
          h('button', { class: 'btn icon danger', 'aria-label': 'Delete step', onclick: () => { mutate(() => { live().steps.splice(i, 1); }); draw(); } }, icon('trash'))));
      return wrap;
    });
    box.replaceChildren(
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => { openId = null; macroPaint = null; draw(); } }, icon('arrow_left'), 'All macros'),
        h('button', { class: 'btn danger', style: { marginLeft: 'auto' }, onclick: async () => {
          if (!await confirmDialog(`Delete macro “${m.name}”? Buttons using it will become empty.`, 'Delete', true)) return;
          mutate(p => { purgeRefs(p, 'macro', m.id); p.macros = p.macros.filter(x => x.id !== m.id); }); openId = null; draw();
        } }, icon('trash'), 'Delete')),
      h('div', { class: 'field' }, h('label', {}, 'Macro name'), name),
      h('div', { class: 'small muted' }, `${st.steps}/${MAX_STEPS} steps · delays ${(st.delay / 1000).toFixed(1)}s of ${MAX_DELAY / 1000}s · stops after 60 s total`),
      ...steps, !steps.length ? h('div', { class: 'card muted' }, 'No steps yet. Add the first one below.') : null,
      h('div', { class: 'row' }, h('button', { class: 'btn', disabled: st.steps >= MAX_STEPS, onclick: () => { mutate(() => { live().steps.push({ type: 'key', key: 'a', mode: 'tap' }); }); draw(); } }, icon('plus'), 'Add step'),
        h('button', { class: 'btn', disabled: st.steps >= MAX_STEPS, onclick: () => { mutate(() => { live().steps.push({ type: 'delay', ms: 500 }); }); draw(); } }, icon('clock'), 'Add delay')),
      h('div', { class: 'card stack' }, h('h3', {}, 'Test and use'),
        h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: () => run(live()) }, icon('play'), 'Run preview'),
          h('button', { class: 'btn', onclick: () => client.send({ type: 'macro_cancel' }) }, icon('x'), 'Cancel'),
          h('button', { class: 'btn', onclick: () => assign(live()) }, icon('grid'), 'Put on a button…')),
        statusEl, h('p', { class: 'small muted', style: { margin: 0 } }, 'Run preview really performs the steps on the laptop, exactly as a button would.')));
  }
  function validate(m) {
    const s = stats(m);
    if (!s.steps) return 'Add at least one step first';
    if (s.steps > MAX_STEPS) return `Too many steps (max ${MAX_STEPS})`;
    if (s.delay > MAX_DELAY) return `Delays add up to more than ${MAX_DELAY / 1000}s`;
    return null;
  }
  function run(m) {
    const bad = validate(m); if (bad) return toast(bad, 'error');
    if (S.status !== 'connected') return toast('Not connected to the laptop', 'error');
    client.send({ type: 'macro_run', macro: m });
  }
  function assign(m) {
    const p = curPage();
    if (p.kind !== 'deck') return toast('Switch to a deck page first (Deck tab), then come back.', 'error');
    const list = h('div', { class: 'list' }, p.buttons.filter(b => b.kind === 'button').map(b => h('div', { class: 'item' },
      h('div', { class: 'grow' }, h('b', {}, b.label || b.icon || b.id), h('div', { class: 'small muted' }, describeAction(b.action))),
      h('button', { class: 'btn', onclick: () => { mutate(() => { curPage().buttons.find(x => x.id === b.id).action = { type: 'macro', macro_id: m.id }; }); close(); toast(`Assigned to “${b.label || b.id}”`, 'ok'); } }, 'Use'))));
    const close = modal(`Put “${m.name}” on a button (page “${p.name}”)`, p.buttons.length ? list : h('p', { class: 'muted' }, 'This page has no buttons. Add one in Edit layout first.'), [{ label: 'Close' }]);
  }
  const draw = () => (openId ? drawEditor() : drawList());
  let macroPaint = null;
  draw();
  const un = on('macro', () => macroPaint && macroPaint());
  return () => un();
}
