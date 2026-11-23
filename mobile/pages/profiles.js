// Profile manager: switch, create, rename, duplicate, delete, reset, import, export, backup, restore.
import { h, toast, modal, confirmDialog, promptDialog, download, pickJsonFile } from '../components/ui.js';
import { icon } from '../components/icons.js';
import { client, S, on } from '../app/state.js';
import { switchProfile, refreshProfileList } from '../profiles/store.js';

const BUILTIN = ['general', 'coding', 'study', 'media', 'presentation', 'gaming', 'custom'];

export function renderProfiles(root) {
  const box = h('div', { class: 'pad stack' });
  root.append(h('div', { class: 'scroll' }, box));
  const act = async fn => { try { await fn(); } catch (e) { toast(e.message, 'error'); } await refreshProfileList(); draw(); };

  function draw() {
    box.replaceChildren(
      h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: create }, icon('plus'), 'New profile'),
        h('button', { class: 'btn', onclick: doImport }, 'Import…'), h('button', { class: 'btn', onclick: exportAll }, 'Export all'),
        h('button', { class: 'btn', onclick: backup }, 'Backup'), h('button', { class: 'btn', onclick: restore }, 'Restore…')),
      h('div', { class: 'card list' }, S.boot.profiles.map(p => h('div', { class: 'item' },
        h('div', { class: 'grow' }, h('b', {}, p.name), ' ', p.id === S.profile.id ? h('span', { class: 'chip acc' }, 'in use') : null, p.corrupted ? h('span', { class: 'chip bad' }, 'damaged') : null,
          h('div', { class: 'small muted' }, p.corrupted ? 'This profile is damaged. Reset it to defaults or delete it.' : `${p.pages} pages · ${p.macros} macros`)),
        !p.corrupted && p.id !== S.profile.id ? h('button', { class: 'btn primary', onclick: async () => { await switchProfile(p.id); draw(); toast(`Switched to ${p.name}`, 'ok'); } }, 'Use') : null,
        h('button', { class: 'btn icon', 'aria-label': 'More', onclick: () => menu(p) }, icon('more'))))));
  }
  function menu(p) {
    const item = (label, fn, kind = '') => h('button', { class: 'btn ' + kind, style: { width: '100%', marginBottom: '8px' }, onclick: () => { close(); fn(); } }, label);
    const close = modal(p.name, h('div', {},
      !p.corrupted ? item('Rename', () => act(async () => { const n = await promptDialog('Rename profile', 'Name', p.name); if (n) await client.api('/api/profiles/' + p.id, { method: 'PATCH', body: { name: n } }); if (p.id === S.profile.id && n) S.profile.name = n; })) : null,
      !p.corrupted ? item('Duplicate', () => act(() => client.api(`/api/profiles/${p.id}/duplicate`, { method: 'POST' }))) : null,
      !p.corrupted ? item('Export…', async () => { try { download(`nova-${p.name.replace(/\W+/g, '-').toLowerCase()}.json`, await client.api('/api/export?ids=' + p.id)); } catch (e) { toast(e.message, 'error'); } }) : null,
      BUILTIN.includes(p.id) ? item('Reset to defaults', async () => {
        if (!await confirmDialog(`Reset “${p.name}” to its factory layout? Your changes to it will be lost.`, 'Reset', true)) return;
        await act(() => client.api(`/api/profiles/${p.id}/reset`, { method: 'POST' }));
        if (p.id === S.profile.id) await switchProfile(p.id);
      }, 'danger') : null,
      item('Delete', async () => {
        if (!await confirmDialog(`Delete “${p.name}”? This cannot be undone.`, 'Delete', true)) return;
        const wasCurrent = p.id === S.profile.id;
        await act(() => client.api('/api/profiles/' + p.id, { method: 'DELETE' }));
        if (wasCurrent) { const next = S.boot.profiles.find(x => !x.corrupted); if (next) await switchProfile(next.id); draw(); }
      }, 'danger')), [{ label: 'Close' }]);
  }
  async function create() {
    const name = await promptDialog('New profile', 'Name'); if (!name) return;
    act(async () => { const p = await client.api('/api/profiles', { method: 'POST', body: { name, from_id: S.profile.id } }); toast('Created from the current profile', 'ok'); await switchProfile(p.id); });
  }
  async function exportAll() { try { download('nova-profiles.json', await client.api('/api/export')); } catch (e) { toast(e.message, 'error'); } }
  async function backup() { try { download(`nova-backup-${new Date().toISOString().slice(0, 10)}.json`, await client.api('/api/backup')); toast('Backup downloaded', 'ok'); } catch (e) { toast(e.message, 'error'); } }
  async function doImport() {
    let bundle; try { bundle = await pickJsonFile(); } catch (e) { return toast(e.message, 'error'); }
    if (!bundle) return;
    let prev; try { prev = await client.api('/api/import/preview', { method: 'POST', body: { bundle } }); } catch (e) { return toast(e.message, 'error'); }
    const chosen = new Set(prev.profiles.filter(p => p.valid).map(p => p.index));
    const list = h('div', { class: 'list' }, prev.profiles.map(p => h('label', { class: 'item' },
      h('input', { type: 'checkbox', checked: p.valid, disabled: !p.valid, onchange: e => e.target.checked ? chosen.add(p.index) : chosen.delete(p.index) }),
      h('div', { class: 'grow' }, h('b', {}, p.name), h('div', { class: p.valid ? 'small muted' : 'hint-bad' }, p.valid ? `${p.pages} pages · ${p.buttons} buttons · ${p.macros} macros${p.name_exists ? ' · name exists, will be renamed' : ''}` : 'Invalid: ' + p.error)))));
    modal('Import preview', h('div', {}, h('p', { class: 'small muted' }, 'Imported files can only contain layouts and approved actions; nothing in them can run code.'), list),
      [{ label: 'Cancel' }, { label: 'Import selected', kind: 'primary', onClick: () => { act(async () => { const r = await client.api('/api/import/commit', { method: 'POST', body: { bundle, selected: [...chosen] } }); toast(`Imported ${r.imported.length} profile(s)`, 'ok'); }); } }]);
  }
  async function restore() {
    let bundle; try { bundle = await pickJsonFile(); } catch (e) { return toast(e.message, 'error'); }
    if (!bundle) return;
    if (!await confirmDialog('Restoring replaces ALL profiles with the ones in the backup. (The current set is saved to the laptop first.)', 'Restore', true)) return;
    act(async () => { const r = await client.api('/api/restore', { method: 'POST', body: bundle }); const list = await client.api('/api/profiles'); await switchProfile(list.profiles.find(x => !x.corrupted).id); toast(`Restored ${r.restored} profiles`, 'ok'); });
  }
  draw();
  const un = on('profile-switched', draw);
  return () => un();
}
