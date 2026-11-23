// Universal action picker. Produces only structured actions the host schema accepts.
import { h } from './ui.js';
import { KEY_NAMES, keyLabel, parseCombo } from './keys.js';
import { S } from '../app/state.js';

export const TYPE_LABELS = { '': 'None', key: 'Key', combo: 'Key combination', text: 'Type text', mouse: 'Mouse', media: 'Media', app: 'Open application', folder: 'Open folder', system: 'System', macro: 'Run macro', page: 'Go to page', delay: 'Delay' };
const DEFAULTS = {
  key: () => ({ type: 'key', key: 'a', mode: 'tap' }), combo: () => ({ type: 'combo', keys: ['ctrl', 'c'] }),
  text: () => ({ type: 'text', text: 'Hello' }), mouse: () => ({ type: 'mouse', button: 'left', kind: 'click' }),
  media: () => ({ type: 'media', command: 'play_pause', steps: 1 }), app: () => ({ type: 'app', app_id: (S.boot.apps[0] || {}).id || '' }),
  folder: () => ({ type: 'folder', folder_id: (S.boot.folders[0] || {}).id || '' }), system: () => ({ type: 'system', command: 'show_desktop' }),
  macro: () => ({ type: 'macro', macro_id: (S.profile.macros[0] || {}).id || '' }), page: () => ({ type: 'page', target: 'next' }),
  delay: () => ({ type: 'delay', ms: 500 }),
};
const SYSTEM = { show_desktop: 'Show desktop', lock: 'Lock computer', screenshot: 'Screenshot (Win+Shift+S)', switch_window: 'Switch window (Alt+Tab)', task_view: 'Task view (Win+Tab)', open_browser: 'Open browser' };
const MEDIA = { play_pause: 'Play / Pause', next: 'Next track', prev: 'Previous track', vol_up: 'Volume up', vol_down: 'Volume down', mute: 'Mute' };

const sel = (opts, value, onch) => h('select', { onchange: e => onch(e.target.value) }, opts.map(([v, l]) => h('option', { value: v, selected: v === value }, l)));
const field = (label, el) => h('div', { class: 'field' }, h('label', {}, label), el);

/** types: allowed action types (default: all except delay). onChange receives the new action or null. */
export function actionEditor(value, onChange, { types } = {}) {
  const allowed = types || ['', 'key', 'combo', 'text', 'mouse', 'media', 'app', 'folder', 'system', 'macro', 'page'];
  const wrap = h('div');
  let cur = value ? JSON.parse(JSON.stringify(value)) : null;
  const set = a => { cur = a; onChange(a); };
  function draw() {
    wrap.replaceChildren();
    wrap.append(field('Action', sel(allowed.map(t => [t, TYPE_LABELS[t]]), cur ? cur.type : '', t => { set(t ? DEFAULTS[t]() : null); draw(); })));
    if (!cur) return;
    const a = cur, upd = patch => { Object.assign(a, patch); set({ ...a }); };
    switch (a.type) {
      case 'key':
        wrap.append(field('Key', sel(KEY_NAMES.map(k => [k, keyLabel(k)]), a.key, v => upd({ key: v }))),
          field('Behaviour', sel([['tap', 'Tap (press and release)'], ['toggle', 'Toggle (stays down until tapped again)'], ['hold', 'Hold (down while pressed)']], a.mode, v => upd({ mode: v }))));
        break;
      case 'combo': {
        const hint = h('div', { class: 'hint-bad' });
        const inp = h('input', { type: 'text', value: a.keys.join('+'), placeholder: 'ctrl+shift+s', autocapitalize: 'off', oninput: () => {
          const r = parseCombo(inp.value); hint.textContent = r.error || '';
          if (r.keys) upd({ keys: r.keys });
        } });
        wrap.append(field('Keys (joined with +)', inp), hint);
        break;
      }
      case 'text': {
        const hint = h('div', { class: 'small muted' }, `${a.text.length}/500`);
        const ta = h('textarea', { rows: 3, maxlength: 500, value: a.text, oninput: () => { hint.textContent = `${ta.value.length}/500`; if (ta.value) upd({ text: ta.value }); else hint.textContent = 'Text cannot be empty'; } });
        wrap.append(field('Text to type', ta), hint);
        break;
      }
      case 'mouse':
        wrap.append(field('Button', sel([['left', 'Left'], ['right', 'Right'], ['middle', 'Middle']], a.button, v => upd({ button: v }))),
          field('Kind', sel([['click', 'Click'], ['double', 'Double click'], ['down', 'Press and hold'], ['up', 'Release'], ['scroll_up', 'Scroll up'], ['scroll_down', 'Scroll down']], a.kind, v => upd({ kind: v }))));
        break;
      case 'media':
        wrap.append(field('Command', sel(Object.entries(MEDIA), a.command, v => upd({ command: v }))));
        if (a.command.startsWith('vol')) wrap.append(field('Steps (each ≈ 2%)', h('input', { type: 'number', min: 1, max: 25, value: a.steps, onchange: e => upd({ steps: Math.min(25, Math.max(1, +e.target.value || 1)) }) })));
        break;
      case 'app': case 'folder': {
        const list = a.type === 'app' ? S.boot.apps : S.boot.folders, key = a.type === 'app' ? 'app_id' : 'folder_id';
        if (!list.length) wrap.append(h('p', { class: 'small muted' }, `No ${a.type === 'app' ? 'applications' : 'folders'} are allowed yet. Add them in Settings → Security (on the laptop).`));
        else wrap.append(field(a.type === 'app' ? 'Allowed application' : 'Allowed folder', sel(list.map(x => [x.id, x.name]), a[key], v => upd({ [key]: v }))));
        break;
      }
      case 'system': wrap.append(field('Command', sel(Object.entries(SYSTEM), a.command, v => upd({ command: v })))); break;
      case 'macro':
        if (!S.profile.macros.length) wrap.append(h('p', { class: 'small muted' }, 'No macros yet. Create one in the Macros tab.'));
        else wrap.append(field('Macro', sel(S.profile.macros.map(m => [m.id, m.name]), a.macro_id, v => upd({ macro_id: v }))));
        break;
      case 'page':
        wrap.append(field('Page', sel([['next', 'Next page'], ['prev', 'Previous page'], ...S.profile.pages.map(p => [p.id, p.name])], a.target, v => upd({ target: v }))));
        break;
      case 'delay':
        wrap.append(field('Wait (milliseconds, 10–5000)', h('input', { type: 'number', min: 10, max: 5000, step: 50, value: a.ms, onchange: e => upd({ ms: Math.min(5000, Math.max(10, +e.target.value || 10)) }) })));
        break;
    }
  }
  draw();
  return wrap;
}
export const describeAction = a => {
  if (!a) return 'No action';
  switch (a.type) {
    case 'key': return `Key ${keyLabel(a.key)}${a.mode !== 'tap' ? ' (' + a.mode + ')' : ''}`;
    case 'combo': return a.keys.map(keyLabel).join(' + ');
    case 'text': return `Type "${a.text.length > 18 ? a.text.slice(0, 18) + '…' : a.text}"`;
    case 'mouse': return `Mouse ${a.button} ${a.kind.replace('_', ' ')}`;
    case 'media': return MEDIA[a.command] + (a.steps > 1 ? ` ×${a.steps}` : '');
    case 'app': return 'Open ' + ((S.boot.apps.find(x => x.id === a.app_id) || {}).name || a.app_id);
    case 'folder': return 'Open ' + ((S.boot.folders.find(x => x.id === a.folder_id) || {}).name || a.folder_id);
    case 'system': return SYSTEM[a.command];
    case 'macro': return 'Macro: ' + ((S.profile.macros.find(m => m.id === a.macro_id) || {}).name || a.macro_id);
    case 'page': return 'Page: ' + (a.target === 'next' || a.target === 'prev' ? a.target : (S.profile.pages.find(p => p.id === a.target) || {}).name);
    case 'delay': return `Wait ${a.ms} ms`;
  }
  return a.type;
};
