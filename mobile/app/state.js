import { NovaClient } from '../connection/client.js';
export const client = new NovaClient();
export const S = {
  boot: null, profile: null, pageIdx: 0, view: 'deck', editing: false, selected: null,
  status: 'disconnected', toggles: new Set(), isLocal: false, inputEnabled: true,
  macroStatus: null, saveState: 'saved',
};
const bus = new EventTarget();
export const emit = (name, detail) => bus.dispatchEvent(new CustomEvent(name, { detail }));
/** subscribe; returns an unsubscribe function */
export function on(name, fn) { const f = e => fn(e.detail); bus.addEventListener(name, f); return () => bus.removeEventListener(name, f); }
export const curPage = () => S.profile && S.profile.pages[Math.min(S.pageIdx, S.profile.pages.length - 1)];
