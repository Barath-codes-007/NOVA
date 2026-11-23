// Current-profile state: load, mutate (with undo/redo), debounced autosave, page navigation.
import { client, S, emit, curPage } from '../app/state.js';
import { toast } from '../components/ui.js';
const undo = [], redo = [];
let timer = null;
const snap = () => JSON.stringify(S.profile);

export async function loadProfile(id) {
  S.profile = await client.api('/api/profiles/' + id);
  undo.length = 0; redo.length = 0; S.selected = null; S.saveState = 'saved';
  S.pageIdx = Math.min(S.pageIdx, S.profile.pages.length - 1);
  localStorage.setItem('nova.profile', id);
  emit('rebuild');
}
export function pushUndo() { undo.push(snap()); if (undo.length > 60) undo.shift(); redo.length = 0; }
export function mutate(fn, { history = true } = {}) {
  if (history) pushUndo();
  fn(S.profile); schedule(); emit('profile');
}
function restore(json) {
  S.profile = JSON.parse(json);
  S.pageIdx = Math.min(S.pageIdx, S.profile.pages.length - 1);
  if (!curPage().buttons.some(b => b.id === S.selected)) S.selected = null;
  schedule(); emit('rebuild');
}
export function undoEdit() { if (undo.length) { redo.push(snap()); restore(undo.pop()); } }
export function redoEdit() { if (redo.length) { undo.push(snap()); restore(redo.pop()); } }
export const canUndo = () => undo.length > 0;
export const canRedo = () => redo.length > 0;

function schedule() { S.saveState = 'saving'; emit('save'); clearTimeout(timer); timer = setTimeout(flush, 400); }
export async function flush() {
  clearTimeout(timer);
  if (S.saveState !== 'saving') return;
  const p = S.profile;
  try { await client.api('/api/profiles/' + p.id, { method: 'PUT', body: p }); S.saveState = 'saved'; emit('save'); }
  catch (e) {
    S.saveState = 'error'; emit('save'); toast('Could not save: ' + e.message, 'error');
    try { await loadProfile(p.id); } catch { /* keep local copy */ }
  }
}
addEventListener('pagehide', () => { if (S.saveState === 'saving') flush(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && S.saveState === 'saving') flush(); });

export function navigate(target) {
  const pages = S.profile.pages;
  let i = S.pageIdx;
  if (target === 'next') i = (i + 1) % pages.length;
  else if (target === 'prev') i = (i - 1 + pages.length) % pages.length;
  else { const j = pages.findIndex(p => p.id === target); if (j < 0) return; i = j; }
  setPage(i);
}
export function setPage(i) {
  S.pageIdx = i; S.selected = null; emit('page');
  client.send({ type: 'state', profile_id: S.profile.id, page_id: curPage().id });
}

export async function switchProfile(id) {
  await flush();
  await loadProfile(id);
  S.pageIdx = 0;
  try { await client.api(`/api/profiles/${id}/activate`, { method: 'POST' }); S.boot.active_profile = id; } catch { /* non-fatal */ }
  client.send({ type: 'state', profile_id: id, page_id: curPage().id });
  client.send({ type: 'tp_config', settings: S.profile.trackpad });
  emit('profile-switched');
}
export async function refreshProfileList() {
  const r = await client.api('/api/profiles');
  S.boot.profiles = r.profiles; S.boot.active_profile = r.active;
}
/** Remove every reference to a page/macro so the profile stays valid after deleting it. */
export function purgeRefs(profile, kind, id) {
  const bad = a => a && ((kind === 'page' && a.type === 'page' && a.target === id) || (kind === 'macro' && a.type === 'macro' && a.macro_id === id));
  for (const p of profile.pages) for (const b of p.buttons) { if (bad(b.action)) b.action = null; if (bad(b.long_press)) b.long_press = null; }
  for (const g of Object.keys(profile.gestures)) if (bad(profile.gestures[g])) profile.gestures[g] = null;
  for (const m of profile.macros) m.steps = m.steps.filter(s => !bad(s));
}
