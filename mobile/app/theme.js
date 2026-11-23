import { S } from './state.js';
export function applyTheme() {
  const t = S.profile ? S.profile.theme : { mode: 'dark', accent: '#22d3ee', density: 'comfortable', button_style: 'soft' };
  const r = document.documentElement;
  r.dataset.theme = t.mode; r.dataset.density = t.density; r.dataset.bstyle = t.button_style;
  r.style.setProperty('--accent', t.accent);
  document.querySelector('meta[name=theme-color]').setAttribute('content', t.mode === 'dark' ? '#0a0c10' : '#f2f4f8');
}
