// Key names — must match shared/schemas/keys.py (a test compares them).
const LETTERS = 'abcdefghijklmnopqrstuvwxyz'.split('');
const DIGITS = '0123456789'.split('');
const FKEYS = Array.from({ length: 12 }, (_, i) => 'f' + (i + 1));
const NAMED = ['enter', 'space', 'esc', 'tab', 'backspace', 'delete', 'insert', 'home', 'end', 'pgup', 'pgdn', 'up', 'down', 'left', 'right',
  'shift', 'ctrl', 'alt', 'win', 'capslock', 'printscreen', 'minus', 'equals', 'lbracket', 'rbracket', 'semicolon', 'quote', 'comma', 'period',
  'slash', 'backslash', 'backtick'];
export const KEY_NAMES = [...LETTERS, ...DIGITS, ...FKEYS, ...NAMED];
export const MODIFIERS = ['shift', 'ctrl', 'alt', 'win'];
const ALIASES = { control: 'ctrl', windows: 'win', meta: 'win', cmd: 'win', super: 'win', return: 'enter', escape: 'esc', del: 'delete',
  ins: 'insert', pageup: 'pgup', pagedown: 'pgdn', prtsc: 'printscreen', caps: 'capslock', '-': 'minus', '=': 'equals', '[': 'lbracket',
  ']': 'rbracket', ';': 'semicolon', "'": 'quote', ',': 'comma', '.': 'period', '/': 'slash', '\\': 'backslash', '`': 'backtick' };
export function normalizeKey(name) {
  const n0 = String(name).trim().toLowerCase();
  const n = ALIASES[n0] || n0;
  return KEY_NAMES.includes(n) ? n : null;
}
/** "Ctrl + Shift + S" -> {keys:[...]} or {error} */
export function parseCombo(text) {
  const parts = text.split('+').map(s => s.trim()).filter(Boolean);
  const keys = [];
  for (const p of parts) {
    const k = normalizeKey(p);
    if (!k) return { error: `Unknown key "${p}"` };
    if (!keys.includes(k)) keys.push(k);
  }
  if (keys.length < 2) return { error: 'Use at least two keys, e.g. ctrl+c' };
  if (keys.length > 5) return { error: 'At most 5 keys' };
  return { keys };
}
export const keyLabel = k => ({ backspace: '⌫', enter: '⏎', up: '↑', down: '↓', left: '←', right: '→', pgup: 'PgUp', pgdn: 'PgDn', printscreen: 'PrtSc', capslock: 'Caps', space: 'Space', esc: 'Esc' }[k] || (k.length === 1 ? k.toUpperCase() : k[0].toUpperCase() + k.slice(1)));
