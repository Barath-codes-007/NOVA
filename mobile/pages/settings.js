import { h, toast, confirmDialog, modal } from '../components/ui.js';
import { icon } from '../components/icons.js';
import { actionEditor } from '../components/action_editor.js';
import { client, S, emit } from '../app/state.js';
import { mutate, switchProfile } from '../profiles/store.js';
import { applyTheme } from '../app/theme.js';
import { bleDialog } from '../components/ble_dialog.js';
import { diagnose } from '../connection/doctor.js';
import { BleLink } from '../connection/links/ble.js';

const TABS = [['connection', 'Connection'], ['touchpad', 'Touchpad'], ['appearance', 'Appearance'], ['security', 'Security'], ['general', 'General']];
const GESTURES = [['double_tap', 'Double tap'], ['long_press', 'Long press'], ['swipe3_up', 'Three-finger swipe up'], ['swipe3_down', 'Three-finger swipe down'], ['swipe3_left', 'Three-finger swipe left'],
  ['swipe3_right', 'Three-finger swipe right'], ['pinch_out', 'Pinch out (spread)'], ['pinch_in', 'Pinch in']];
const BUILTIN = ['general', 'coding', 'study', 'media', 'presentation', 'gaming', 'custom'];
let tab = 'connection';

export function renderSettings(root) {
  const seg = h('div', { class: 'seg' }), box = h('div', { class: 'pad stack' });
  root.append(seg, h('div', { class: 'scroll' }, box));
  let host = null; // owner settings from the laptop
  async function loadHost() { try { host = await client.api('/api/settings'); } catch (e) { toast(e.message, 'error'); } }
  const draw = async () => {
    seg.replaceChildren(...TABS.map(([id, l]) => h('button', { class: id === tab ? 'active' : '', onclick: () => { tab = id; draw(); } }, l)));
    if (!host) await loadHost();
    box.replaceChildren(({ connection, touchpad, appearance, security, general })[tab]());
  };
  const putHost = async patch => {
    try { host = await client.api('/api/settings', { method: 'PUT', body: patch }); if (host.restart_required) toast('Restart NOVA Host to apply the new port', 'ok'); S.boot.permissions = host.permissions; S.boot.apps = Object.entries(host.apps).map(([id, a]) => ({ id, name: a.name })); S.boot.folders = Object.entries(host.folders).map(([id, a]) => ({ id, name: a.name })); }
    catch (e) { toast(e.message, 'error'); await loadHost(); }
    draw();
  };
  const sw = (label, checked, onch, disabled) => h('label', { class: 'switch' }, label, h('input', { type: 'checkbox', checked, disabled, onchange: e => onch(e.target.checked) }));
  const card = (title, ...kids) => h('div', { class: 'card' }, h('h3', {}, title), ...kids);
  const prof = (fn, history = false) => mutate(p => fn(p), { history });
  const owner = () => host && host.owner;
  const ownerNote = () => owner() ? null : h('p', { class: 'small muted' }, 'These host settings can only be changed on the laptop itself (open NOVA there).');

  // ---- Connection ---------------------------------------------------------
  function connection() {
    const code = h('div', { class: 'code hidden' }), left = h('div', { class: 'small muted', style: { textAlign: 'center' } });
    let timer = null;
    const showCode = (c, secs) => {
      code.textContent = c; code.classList.remove('hidden'); clearInterval(timer);
      let s = secs; left.textContent = `Expires in ${s}s`;
      timer = setInterval(() => { s--; left.textContent = s > 0 ? `Expires in ${s}s` : 'Expired'; if (s <= 0) { clearInterval(timer); code.classList.add('hidden'); } }, 1000);
    };
    return h('div', { class: 'stack' },
      card('This device', h('dl', { class: 'grid2' }, h('dt', { class: 'muted' }, 'Address'), h('dd', {}, location.host), h('dt', { class: 'muted' }, 'Host'), h('dd', {}, S.boot.host), h('dt', { class: 'muted' }, 'Protocol'), h('dd', {}, 'v' + S.boot.protocol))),
      transportCard(),
      card('Reconnection', sw('Reconnect automatically when the connection drops', localStorage.getItem('nova.autoreconnect') !== '0', v => { localStorage.setItem('nova.autoreconnect', v ? '1' : '0'); toast(v ? 'Auto-reconnect on' : 'Auto-reconnect off — use Dashboard → Reconnect'); })),
      card('Pair another phone', owner() ? h('div', { class: 'stack' }, code, left,
        h('button', { class: 'btn primary', onclick: async () => { try { const r = await client.api('/api/local/pairing', { method: 'POST' }); showCode(r.code, r.expires_in); } catch (e) { toast(e.message, 'error'); } } }, 'New pairing code'),
        h('p', { class: 'small muted', style: { margin: 0 } }, 'On the other phone open this laptop’s NOVA address and enter the code. It works once.'))
        : h('p', { class: 'small muted' }, 'Open NOVA Host on the laptop and click “New pairing code”.')),
      card('Port', owner() ? h('div', { class: 'row' }, h('input', { type: 'number', id: 'port', min: 1024, max: 65535, value: host.port, style: { width: '130px' } }),
        h('button', { class: 'btn', onclick: () => putHost({ port: +document.getElementById('port').value }) }, 'Save')) : h('b', {}, String(host && host.port || location.port)), ownerNote()));
  }

  function transportCard() {
    const online = client.online, modes = [['auto', 'Auto'], ['bluetooth', 'Bluetooth'], online ? ['internet', 'Internet'] : ['lan', 'Wi-Fi']];
    const blurb = { auto: 'Best available link. Starts instantly, offers Bluetooth, and fails over by itself if a link drops.', bluetooth: 'Bluetooth only — no internet needed, lowest delay.', lan: 'Wi-Fi only, directly to the laptop.', internet: 'Internet only, through the NOVA website.' };
    const btUp = () => client.links.bluetooth && client.links.bluetooth.state === 'up';
    const seg = h('div', { class: 'seg', style: { padding: 0 } }, modes.map(([id, l]) => h('button', { class: client.mode === id ? 'active' : '', 'data-mode': id, onclick: () => {
      if (id === 'bluetooth' && !btUp()) return bleDialog(() => { client.setMode('bluetooth'); draw(); });
      client.setMode(id); draw();
    } }, l)));
    const links = client.linkStats();
    const rows = h('div', { class: 'list' }, links.length ? links.map(l => h('div', { class: 'item' }, h('span', { class: 'dot ' + (l.state === 'up' ? 'on' : l.state === 'connecting' ? 'wait' : '') }),
      h('div', { class: 'grow' }, h('b', {}, l.label), l.active ? h('span', { class: 'chip acc', style: { marginLeft: '6px' } }, 'active') : null, h('div', { class: 'small muted' }, l.state === 'up' ? (l.stats ? `${l.stats.avg.toFixed(0)} ms avg · ${l.stats.jitter.toFixed(1)} ms jitter` : 'measuring…') : l.state)))) : h('p', { class: 'small muted' }, 'No link yet.'));
    return card('Connection mode', seg, h('p', { class: 'small muted' }, blurb[client.mode]), rows,
      h('div', { class: 'row', style: { marginTop: '8px' } },
        BleLink.supported() ? h('button', { class: 'btn', onclick: () => bleDialog(draw) }, icon('bluetooth'), btUp() ? 'Re-pair Bluetooth…' : 'Connect Bluetooth…') : null,
        h('button', { class: 'btn', id: 'doctor-btn', onclick: runDoctor }, icon('activity'), 'Connection Doctor')),
      !BleLink.supported() ? h('p', { class: 'small muted' }, 'Bluetooth is unavailable in this browser/page (needs Chrome or Edge on HTTPS).') : null);
  }
  async function runDoctor() {
    const list = h('div', { class: 'list' }, h('p', { class: 'muted' }, 'Checking…'));
    modal('Connection Doctor', list, [{ label: 'Close' }]);
    const res = await diagnose(client);
    list.replaceChildren(...res.map(r => h('div', { class: 'item' }, h('span', { class: 'dot ' + (r.ok ? 'on' : '') }),
      h('div', { class: 'grow' }, h('b', {}, r.label), h('div', { class: 'small muted' }, r.detail), !r.ok && r.hint ? h('div', { class: 'small hint-bad' }, r.hint) : null))));
  }

  // ---- Touchpad -----------------------------------------------------------
  function touchpad() {
    const t = S.profile.trackpad;
    const slider = (label, key, min, max, step) => { const v = h('b', {}, t[key]); const i = h('input', { type: 'range', min, max, step, value: t[key], oninput: () => { v.textContent = i.value; prof(p => { p.trackpad[key] = +i.value; }); client.send({ type: 'tp_config', settings: S.profile.trackpad }); } }); return h('div', { class: 'field' }, h('label', {}, label + ' ', v), i); };
    const tg = (label, key) => sw(label, t[key], v => { prof(p => { p.trackpad[key] = v; }); client.send({ type: 'tp_config', settings: S.profile.trackpad }); });
    return h('div', { class: 'stack' },
      card('Cursor and scrolling', slider('Cursor speed', 'cursor_speed', 0.2, 5, 0.1), slider('Scroll speed', 'scroll_speed', 0.2, 5, 0.1),
        slider('Precision mode factor', 'precision_factor', 0.1, 1, 0.05), slider('Fast mode factor', 'fast_factor', 1, 5, 0.1),
        tg('Tap to click', 'tap_to_click'), tg('Pointer acceleration', 'acceleration'), tg('Reverse scroll direction', 'invert_scroll'), tg('Invert cursor left/right', 'invert_x'), tg('Invert cursor up/down', 'invert_y')),
      card('Gestures', slider('Gesture sensitivity', 'gesture_sensitivity', 0.5, 2, 0.1),
        h('p', { class: 'small muted' }, 'Tap = left click, two-finger tap = right click, two-finger drag = scroll. Assign extra actions to these gestures (they apply to this profile):'),
        GESTURES.map(([id, label]) => h('details', { class: 'item', style: { display: 'block' } }, h('summary', {}, label),
          actionEditor(S.profile.gestures[id] || null, a => prof(p => { p.gestures[id] = a; }, true)))),
        h('p', { class: 'small muted' }, 'Swipes use three fingers because one finger moves the cursor.')));
  }

  // ---- Appearance ---------------------------------------------------------
  function appearance() {
    const th = S.profile.theme;
    const sel = (label, key, opts) => h('div', { class: 'field' }, h('label', {}, label), h('select', { onchange: e => { prof(p => { p.theme[key] = e.target.value; }); applyTheme(); } }, opts.map(([v, l]) => h('option', { value: v, selected: th[key] === v }, l))));
    const colors = ['#22d3ee', '#60a5fa', '#a78bfa', '#f472b6', '#f87171', '#fbbf24', '#34d399'];
    return h('div', { class: 'stack' }, card('Theme (saved per profile)', sel('Mode', 'mode', [['dark', 'Dark'], ['light', 'Light']]),
      h('div', { class: 'field' }, h('label', {}, 'Accent colour'), h('div', { class: 'sw' }, colors.map(c => h('button', { style: { background: c }, class: th.accent === c ? 'sel' : '', 'aria-label': c, onclick: () => { prof(p => { p.theme.accent = c; }); applyTheme(); draw(); } })),
        h('input', { type: 'color', value: th.accent, onchange: e => { prof(p => { p.theme.accent = e.target.value; }); applyTheme(); draw(); } }))),
      sel('Button style', 'button_style', [['soft', 'Soft'], ['flat', 'Flat'], ['outline', 'Outline']]), sel('Layout density', 'density', [['compact', 'Compact'], ['comfortable', 'Comfortable'], ['spacious', 'Spacious']])));
  }

  // ---- Security -----------------------------------------------------------
  function security() {
    const perms = host && host.permissions || S.boot.permissions;
    const names = { keyboard: 'Keyboard keys and shortcuts', mouse: 'Mouse and trackpad', media: 'Media and volume', text: 'Typing text', apps: 'Launching allowed apps / folders', system: 'System actions (lock, screenshot…)', macros: 'Macros' };
    const apps = host ? Object.entries(host.apps) : [], folders = host ? Object.entries(host.folders) : [];
    const entry = (kind, id, e) => h('div', { class: 'item' }, h('div', { class: 'grow' }, h('b', {}, e.name), h('div', { class: 'small muted' }, e.path + (e.args && e.args.length ? ' ' + e.args.join(' ') : ''))),
      owner() ? h('button', { class: 'btn icon', 'aria-label': 'Remove', onclick: () => { const cur = { ...host[kind] }; delete cur[id]; putHost({ [kind]: cur }); } }, icon('trash')) : null);
    const addForm = kind => h('button', { class: 'btn', onclick: () => {
      const name = h('input', { type: 'text', maxlength: 40, placeholder: 'Display name' }), path = h('input', { type: 'text', maxlength: 500, placeholder: kind === 'apps' ? 'C:\\Program Files\\App\\app.exe' : 'C:\\Users\\You\\Documents' }), args = h('input', { type: 'text', placeholder: 'Arguments (optional, space separated)' });
      modal(kind === 'apps' ? 'Allow an application' : 'Allow a folder', h('div', {}, h('div', { class: 'field' }, h('label', {}, 'Name'), name), h('div', { class: 'field' }, h('label', {}, 'Full path'), path), kind === 'apps' ? h('div', { class: 'field' }, h('label', {}, 'Arguments'), args) : null),
        [{ label: 'Cancel' }, { label: 'Allow', kind: 'primary', onClick: () => {
          if (!name.value.trim() || !path.value.trim()) { toast('Name and path are required', 'error'); return false; }
          const id = name.value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'item';
          const e = { name: name.value.trim(), path: path.value.trim(), ...(kind === 'apps' ? { args: args.value.trim() ? args.value.trim().split(/\s+/) : [] } : {}) };
          putHost({ [kind]: { ...host[kind], [id]: e } });
        } }]);
    } }, icon('plus'), 'Add');
    return h('div', { class: 'stack' }, ownerNote(),
      card('What phones may do', Object.entries(names).map(([k, l]) => sw(l, perms[k], v => putHost({ permissions: { ...perms, [k]: v } }), !owner()))),
      card('Allowed applications', h('p', { class: 'small muted' }, 'Buttons can only launch programs listed here. Phones can never run arbitrary commands.'), h('div', { class: 'list' }, apps.map(([id, e]) => entry('apps', id, e)), !apps.length ? h('p', { class: 'small muted' }, 'None') : null), owner() ? addForm('apps') : null),
      card('Allowed folders', h('div', { class: 'list' }, folders.map(([id, e]) => entry('folders', id, e)), !folders.length ? h('p', { class: 'small muted' }, 'None') : null), owner() ? addForm('folders') : null),
      card('Sessions', owner() ? h('div', { class: 'field' }, h('label', {}, 'A phone stays paired for (hours)'), h('input', { type: 'number', min: 1, max: 720, value: host.session_hours, onchange: e => putHost({ session_hours: +e.target.value }) }),
        h('label', { style: { marginTop: '8px' } }, 'Auto-release held keys after (seconds)'), h('input', { type: 'number', min: 5, max: 600, value: host.max_hold_seconds, onchange: e => putHost({ max_hold_seconds: +e.target.value }) }),
        h('label', { style: { marginTop: '8px' } }, 'Pairing code lifetime (seconds)'), h('input', { type: 'number', min: 30, max: 600, value: host.pairing_ttl_seconds, onchange: e => putHost({ pairing_ttl_seconds: +e.target.value }) }))
        : h('p', { class: 'small muted' }, `This phone stays paired for ${host && host.session_hours || '—'} hours. Manage devices in Dashboard.`)),
      card('Network', sw('Only accept connections from the local network (recommended)', host ? host.lan_only : true, async v => { if (!v && !await confirmDialog('Allow connections from outside your local network? Only do this if you understand the risk.', 'Allow', true)) return draw(); putHost({ lan_only: v }); }, !owner())));
  }

  // ---- General ------------------------------------------------------------
  function general() {
    const pr = S.profile.preferences;
    return h('div', { class: 'stack' },
      card('Behaviour', sw('Haptic feedback', pr.haptics, v => prof(p => { p.preferences.haptics = v; })), sw('Keep screen on while connected', pr.keep_awake, v => { prof(p => { p.preferences.keep_awake = v; }); emit('wake'); }),
        owner() ? sw('Host notifications', host.notifications, v => putHost({ notifications: v })) : null,
        h('p', { class: 'small muted' }, '“Start NOVA with Windows” is in the NOVA Host window on the laptop.')),
      card('Reset', h('div', { class: 'stack' },
        BUILTIN.includes(S.profile.id) ? h('button', { class: 'btn danger', onclick: async () => { if (!await confirmDialog(`Reset “${S.profile.name}” to its factory layout?`, 'Reset', true)) return; await client.api(`/api/profiles/${S.profile.id}/reset`, { method: 'POST' }); await switchProfile(S.profile.id); toast('Profile reset', 'ok'); } }, 'Reset this profile to defaults') : h('p', { class: 'small muted' }, 'Custom profiles can be duplicated or deleted in the Profiles tab.'),
        owner() ? h('button', { class: 'btn danger', onclick: async () => { if (!await confirmDialog('Reset host settings (permissions, allowed apps, timeouts) to defaults?', 'Reset', true)) return; await putHost({ session_hours: 168, pairing_ttl_seconds: 120, max_hold_seconds: 60, lan_only: true, notifications: true, permissions: { keyboard: true, mouse: true, media: true, text: true, apps: true, system: true, macros: true }, apps: { notepad: { name: 'Notepad', path: 'notepad.exe', args: [] }, calculator: { name: 'Calculator', path: 'calc.exe', args: [] } }, folders: {} }); toast('Host settings reset', 'ok'); } }, 'Reset host settings') : null)),
      card('About NOVA', h('div', { class: 'stack' }, h('div', { class: 'logo', style: { padding: 0 } }, 'NOVA'), h('div', {}, 'Neural Operating & Virtual Access'), h('div', { class: 'muted' }, 'Your Phone. Your Controls. Your Laptop.'),
        h('div', { class: 'small muted' }, 'Version 1.0.0 · protocol v' + S.boot.protocol + ' · Developer: Barath'), h('div', { class: 'small muted' }, 'Bluetooth transport: not implemented (Wi-Fi only).'))));
  }
  draw();
  return () => {};
}
