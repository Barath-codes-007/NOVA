// Tiny DOM helpers. Text is always inserted as text nodes (never innerHTML) so imported profiles cannot inject markup.
const PROPS = new Set(['value', 'checked', 'disabled', 'selected', 'textContent', 'className', 'id']);
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') for (const [sk, sv] of Object.entries(v)) sk.startsWith('--') ? el.style.setProperty(sk, sv) : (el.style[sk] = sv);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (PROPS.has(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
export function toast(msg, kind = '') {
  const box = document.getElementById('toasts');
  const t = h('div', { class: 'toast ' + kind }, msg);
  box.append(t);
  setTimeout(() => t.remove(), kind === 'error' ? 4500 : 2200);
}
export function modal(title, body, actions = []) {
  const bg = h('div', { class: 'modal-bg' });
  const close = () => bg.remove();
  const acts = h('div', { class: 'actions' }, actions.map(a => h('button', { class: 'btn ' + (a.kind || ''), onclick: () => { if (a.onClick ? a.onClick(close) !== false : true) { if (!a.keepOpen) close(); } } }, a.label)));
  bg.append(h('div', { class: 'modal', role: 'dialog' }, h('h2', {}, title), body, actions.length ? acts : null));
  bg.addEventListener('pointerdown', e => { if (e.target === bg) close(); });
  document.body.append(bg);
  return close;
}
export function confirmDialog(message, okLabel = 'OK', danger = false) {
  return new Promise(res => {
    let done = false;
    const fin = v => { if (!done) { done = true; res(v); } };
    const close = modal('Confirm', h('p', {}, message), [
      { label: 'Cancel', onClick: () => fin(false) }, { label: okLabel, kind: danger ? 'danger' : 'primary', onClick: () => fin(true) }]);
  });
}
export function promptDialog(title, label, value = '') {
  return new Promise(res => {
    const input = h('input', { type: 'text', value, maxlength: 40 });
    let done = false;
    const fin = v => { if (!done) { done = true; res(v); } };
    modal(title, h('div', { class: 'field' }, h('label', {}, label), input), [
      { label: 'Cancel', onClick: () => fin(null) }, { label: 'OK', kind: 'primary', onClick: () => { fin(input.value.trim() || null); } }]);
    setTimeout(() => input.focus(), 50);
  });
}
export const uid = (p = 'b') => p + Math.random().toString(36).slice(2, 8);
export function download(filename, obj) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' }));
  const a = h('a', { href: url, download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
export function pickJsonFile() {
  return new Promise((res, rej) => {
    const inp = h('input', { type: 'file', accept: '.json,application/json' });
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return res(null);
      if (f.size > 2_000_000) return rej(new Error('File is too large (max 2 MB)'));
      try { res(JSON.parse(await f.text())); } catch { rej(new Error('That file is not valid JSON')); }
    };
    inp.click();
  });
}
export const fmtDur = s => { s = Math.max(0, Math.floor(s)); const m = Math.floor(s / 60); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : m ? `${m}m ${s % 60}s` : `${s}s`; };
