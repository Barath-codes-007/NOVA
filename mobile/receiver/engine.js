// The receiving page's "input engine": turns the phone's messages into real effects ON THIS PAGE —
// a virtual cursor that clicks/scrolls/drags what is under it, keystrokes into the focused field, media and slides.
// (A web page cannot move the operating system's cursor; the NOVA Host app does that.)
import { MODIFIERS } from '../components/keys.js';

const CHARS = { minus: ['-', '_'], equals: ['=', '+'], lbracket: ['[', '{'], rbracket: [']', '}'], semicolon: [';', ':'], quote: ["'", '"'], comma: [',', '<'], period: ['.', '>'], slash: ['/', '?'], backslash: ['\\', '|'], backtick: ['`', '~'], space: [' ', ' '] };
const SHIFTED_DIGIT = ')!@#$%^&*(';
const CLICKABLE = 'button, a[href], label, input, select, textarea, summary, [role=button], [data-click]';
const MODS = new Set(MODIFIERS);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const label = (key, m) => [m.ctrl && 'Ctrl', m.alt && 'Alt', m.shift && key.length > 1 && 'Shift', m.win && 'Win'].filter(Boolean).concat(key.length === 1 ? key.toUpperCase() : key[0].toUpperCase() + key.slice(1)).join('+');
const UNSUPPORTED = what => ({ ok: false, code: 'unsupported', error: `A web page can't ${what}. Run the NOVA Host app to control the whole computer.` });

export const isEditable = el => !!el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && ['text', 'search', 'url', 'email', 'password', 'tel', ''].includes(el.type)));

export class ReceiverEngine {
  constructor(win, hooks) {
    this.win = win; this.doc = win.document; this.h = hooks;
    this.x = Math.round(win.innerWidth / 2); this.y = Math.round(win.innerHeight / 2);
    this.cfg = { cursor_speed: 1, scroll_speed: 1, acceleration: true, invert_scroll: false, invert_x: false, invert_y: false, precision_factor: 0.35, fast_factor: 2 };
    this.rx = this.ry = 0; this.held = new Set(); this.repeat = new Map(); this.paused = false; this.clipboard = ''; this.drag = null; this.macroCancel = false;
    this.h.cursor(this.x, this.y);
  }

  handle(m) {
    switch (m.type) {
      case 'ping': return this.h.send({ type: 'pong', t: m.t });
      case 'tp_config': return void Object.assign(this.cfg, m.settings);
      case 'release_all': return this.releaseAll();
      case 'macro_cancel': this.macroCancel = true; return;
    }
    if (this.paused) { if (m.type === 'action') this.h.send({ type: 'result', id: m.id, ok: false, code: 'input_paused', error: 'Control is paused on the receiving device.' }); return; }
    switch (m.type) {
      case 'tp_move': return this.move(m.dx, m.dy, m.mode);
      case 'tp_scroll': return this.scroll(m.dx, m.dy);
      case 'tp_click': return this.pointer(m.button, m.kind);
      case 'key_down': return this.keyDown(m.key);
      case 'key_up': return this.keyUp(m.key);
      case 'action': return void this.runAction(m.action).then(r => this.h.send({ type: 'result', id: m.id, ...r }));
      case 'macro_run': return void this.runMacro(m.macro);
    }
  }

  // ---- pointer ------------------------------------------------------------------------------------------------
  move(dx, dy, mode = 'normal') {
    const c = this.cfg;
    if (c.invert_x) dx = -dx; if (c.invert_y) dy = -dy;
    let gain = c.cursor_speed * ({ normal: 1, precision: c.precision_factor, fast: c.fast_factor }[mode] || 1);
    if (c.acceleration) gain *= 1 + Math.min(Math.hypot(dx, dy), 40) / 80;
    this.rx += dx * gain; this.ry += dy * gain;
    const ix = Math.trunc(this.rx), iy = Math.trunc(this.ry);
    this.rx -= ix; this.ry -= iy;
    this.x = clamp(this.x + ix, 0, this.win.innerWidth - 1); this.y = clamp(this.y + iy, 0, this.win.innerHeight - 1);
    this.h.cursor(this.x, this.y);
    if (this.drag && this.drag.el.type === 'range') this.setRange(this.drag.el);
  }
  target() { return (this.doc.elementFromPoint && this.doc.elementFromPoint(this.x, this.y)) || this.doc.body; }
  scroll(dx, dy) {
    let el = this.target();
    const scrollable = e => { const cs = this.win.getComputedStyle(e); return /(auto|scroll)/.test(cs.overflowY) && e.scrollHeight > e.clientHeight; };
    while (el && el !== this.doc.body && !scrollable(el)) el = el.parentElement;
    if (!el || el === this.doc.body) el = this.h.scroller || this.doc.scrollingElement || this.doc.body;
    const k = 1.2 * this.cfg.scroll_speed * (this.cfg.invert_scroll ? -1 : 1);
    el.scrollTop -= dy * k; el.scrollLeft -= dx * k;
  }
  pointer(button, kind) {
    if (kind === 'click') return void this.click(button, 1);
    if (kind === 'double') return void this.click(button, 2);
    if (button !== 'left') return;
    if (kind === 'down') { const el = this.target(); this.drag = { el }; this.fire(el.closest(CLICKABLE) || el, 'mousedown'); if (el.type === 'range') this.setRange(el); }
    else if (kind === 'up' && this.drag) { const el = this.drag.el; this.drag = null; this.fire(el, 'mouseup'); }
  }
  fire(el, type, button = 0) { return el.dispatchEvent(new this.win.MouseEvent(type, { bubbles: true, cancelable: true, clientX: this.x, clientY: this.y, button })); }
  setRange(el) {
    const r = el.getBoundingClientRect(); if (!r.width) return;
    const f = clamp((this.x - r.left) / r.width, 0, 1), min = +el.min || 0, max = +el.max || 100;
    el.value = String(Math.round(min + f * (max - min))); el.dispatchEvent(new this.win.Event('input', { bubbles: true })); el.dispatchEvent(new this.win.Event('change', { bubbles: true }));
  }
  click(button, count) {
    const el = this.target(); this.h.ripple(this.x, this.y, button);
    if (button === 'right') { this.fire(el, 'contextmenu', 2); return; }
    if (button !== 'left') return;
    const hit = el.closest(CLICKABLE) || el;
    this.fire(hit, 'mousedown');
    if (isEditable(hit)) { const was = this.doc.activeElement === hit; hit.focus(); if (!was && hit.setSelectionRange) hit.setSelectionRange(hit.value.length, hit.value.length); }
    else { const a = this.doc.activeElement; if (isEditable(a)) a.blur(); if (hit.tabIndex >= 0 && hit.focus) hit.focus(); }
    this.fire(hit, 'mouseup');
    for (let i = 0; i < count; i++) {
      if (hit.type === 'range') this.setRange(hit);
      else if (hit.matches && hit.matches(CLICKABLE)) hit.click(); else this.fire(hit, 'click');
    }
    if (count === 2) this.fire(hit, 'dblclick');
  }

  // ---- keyboard -----------------------------------------------------------------------------------------------
  mods() { return { shift: this.held.has('shift'), ctrl: this.held.has('ctrl'), alt: this.held.has('alt'), win: this.held.has('win') }; }
  keyDown(k) {
    if (this.held.has(k)) return;
    this.held.add(k); this.h.held && this.h.held([...this.held]);
    if (MODS.has(k)) return;
    this.press(k, this.mods()); this.h.feed(label(k, this.mods()));
    const t = setTimeout(() => { const iv = setInterval(() => this.press(k, this.mods()), 60); this.repeat.set(k, iv); }, 400);   // typematic repeat while held
    this.repeat.set(k, t);
  }
  keyUp(k) {
    this.held.delete(k); this.h.held && this.h.held([...this.held]);
    const r = this.repeat.get(k); if (r) { clearTimeout(r); clearInterval(r); this.repeat.delete(k); }
  }
  releaseAll() { for (const k of [...this.held]) this.keyUp(k); this.drag = null; }
  tapKey(k) { const m = this.mods(); this.h.feed(label(k, m)); if (!MODS.has(k)) this.press(k, m); return { ok: true }; }
  combo(keys) {
    const m = this.mods(); let key = null;
    for (const k of keys) { if (MODS.has(k)) m[k] = true; else key = k; }
    this.h.feed(keys.map(k => label(k, {})).join('+'));
    if (key) this.press(key, m);
    return { ok: true };
  }
  press(key, m) {
    const el = this.doc.activeElement, target = isEditable(el) ? el : null;
    const ev = new this.win.KeyboardEvent('keydown', { key: key.length === 1 ? (m.shift ? key.toUpperCase() : key) : key, code: key, ctrlKey: m.ctrl, shiftKey: m.shift, altKey: m.alt, metaKey: m.win, bubbles: true, cancelable: true });
    if (!(target || this.doc.body).dispatchEvent(ev)) return;               // the page handled it itself
    if (target) this.editKey(target, key, m); else this.pageKey(key, m);
  }
  insert(text) {
    const el = this.doc.activeElement; if (!isEditable(el)) return false;
    const s = el.selectionStart ?? el.value.length, e = el.selectionEnd ?? s;
    el.setRangeText(text, s, e, 'end'); el.dispatchEvent(new this.win.InputEvent('input', { bubbles: true, inputType: 'insertText', data: text })); return true;
  }
  editKey(el, key, m) {
    const v = el.value, s = el.selectionStart, e = el.selectionEnd, sel = (a, b) => el.setSelectionRange(Math.max(0, a), Math.min(el.value.length, b));
    const del = (a, b) => { el.setRangeText('', a, b, 'end'); el.dispatchEvent(new this.win.InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' })); };
    if (m.ctrl) {
      if (key === 'a') el.select();
      else if (key === 'c') this.clipboard = v.slice(s, e);
      else if (key === 'x') { this.clipboard = v.slice(s, e); del(s, e); }
      else if (key === 'v') this.insert(this.clipboard);
      else this.h.notify(`Shortcut ${label(key, m)} has no effect in a text box`);
      return;
    }
    if (m.alt || m.win) return;
    if (key.length === 1 || CHARS[key]) {
      const ch = CHARS[key] ? CHARS[key][m.shift ? 1 : 0] : /[0-9]/.test(key) ? (m.shift ? SHIFTED_DIGIT[+key] : key) : (m.shift ? key.toUpperCase() : key);
      return void this.insert(ch);
    }
    const pos = el.selectionEnd, ls = v.lastIndexOf('\n', pos - 1) + 1;
    switch (key) {
      case 'enter': return void (el.tagName === 'TEXTAREA' ? this.insert('\n') : el.dispatchEvent(new this.win.Event('change', { bubbles: true })));
      case 'tab': return void this.insert('\t');
      case 'backspace': return void (s !== e ? del(s, e) : s > 0 && del(s - 1, s));
      case 'delete': return void (s !== e ? del(s, e) : s < v.length && del(s, s + 1));
      case 'left': return m.shift ? sel(s, Math.max(0, e - 1)) : sel(s !== e ? s : s - 1, s !== e ? s : s - 1);
      case 'right': return m.shift ? sel(s, e + 1) : sel(s !== e ? e : e + 1, s !== e ? e : e + 1);
      case 'home': return sel(ls, ls);
      case 'end': { const le = v.indexOf('\n', pos); const p = le < 0 ? v.length : le; return sel(p, p); }
      case 'up': { if (ls === 0) return sel(0, 0); const pe = ls - 1, ps = v.lastIndexOf('\n', pe - 1) + 1; const p = Math.min(ps + (pos - ls), pe); return sel(p, p); }
      case 'down': { const ne = v.indexOf('\n', pos); if (ne < 0) return sel(v.length, v.length); const ee = v.indexOf('\n', ne + 1), end = ee < 0 ? v.length : ee; const p = Math.min(ne + 1 + (pos - ls), end); return sel(p, p); }
    }
  }
  pageKey(key, m) {
    if (this.h.slides && this.h.slides.handleKey(key, m)) return;
    const sc = this.h.scroller; const step = { up: -80, down: 80, pgup: -400, pgdn: 400, space: 400 }[key];
    if (sc && step !== undefined) sc.scrollTop += step; else if (sc && key === 'home') sc.scrollTop = 0; else if (sc && key === 'end') sc.scrollTop = sc.scrollHeight;
    else if (key.length === 1 || CHARS[key]) this.h.notify('Click a text box (move the cursor, then tap) to type into it');
  }

  // ---- actions ------------------------------------------------------------------------------------------------
  async runAction(a) {
    switch (a.type) {
      case 'key': return this.tapKey(a.key);
      case 'combo': return this.combo(a.keys);
      case 'text': return this.insert(a.text) ? (this.h.feed(`“${a.text.slice(0, 14)}”`), { ok: true }) : { ok: false, code: 'no_focus', error: 'No text box is focused. Move the cursor onto one and tap it first.' };
      case 'mouse':
        if (a.kind === 'scroll_up') this.scroll(0, 120); else if (a.kind === 'scroll_down') this.scroll(0, -120); else this.pointer(a.button, a.kind);
        return { ok: true };
      case 'media': return this.h.media(a.command, a.steps);
      case 'page': return { ok: true };
      case 'system': return UNSUPPORTED(`run “${a.command.replace('_', ' ')}”`);
      case 'app': case 'folder': return UNSUPPORTED('open apps or folders');
      default: return { ok: false, code: 'unsupported', error: 'Unsupported action' };
    }
  }
  async runMacro(macro) {
    const send = o => this.h.send(o), base = { type: 'macro_status', macro_id: macro.id, total: macro.steps.length };
    this.macroCancel = false; send({ ...base, state: 'running', step: 0 });
    let n = 0;
    for (const s of macro.steps) {
      if (this.macroCancel) return send({ ...base, state: 'cancelled', step: n });
      n++;
      if (s.type === 'delay') await sleep(s.ms);
      else if (s.type === 'page') send({ type: 'navigate', target: s.target });
      else { const r = await this.runAction(s); if (!r.ok) return send({ ...base, state: 'error', step: n, message: r.error }); }
      send({ ...base, state: 'running', step: n });
    }
    send({ ...base, state: 'done', step: n });
  }
}
