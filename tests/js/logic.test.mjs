import assert from 'node:assert/strict';
import { GestureRecognizer } from '../../mobile/touchpad/gestures.js';
import { overlaps, moveTarget, resizeTarget, fitsPage, freeCells } from '../../mobile/layout_editor/geometry.js';
import { normalizeKey, parseCombo, KEY_NAMES } from '../../mobile/components/keys.js';

const run = (g, script) => script.flatMap(([op, ...a]) => g[op](...a));
const types = ev => ev.map(e => e.type);
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok -', name); };

t('single tap -> tap', () => {
  const g = new GestureRecognizer();
  assert.deepEqual(types(run(g, [['down', 1, 10, 10, 0], ['move', 1, 12, 11, 20], ['up', 1, 100]])), ['tap']);
});
t('slow press is not a tap', () => {
  const g = new GestureRecognizer();
  assert.deepEqual(run(g, [['down', 1, 10, 10, 0], ['up', 1, 600]]), []);
});
t('movement beyond slop emits move including swallowed distance, no tap', () => {
  const g = new GestureRecognizer();
  const ev = run(g, [['down', 1, 0, 0, 0], ['move', 1, 4, 0, 10], ['move', 1, 20, 0, 20], ['move', 1, 25, 5, 30], ['up', 1, 40]]);
  assert.deepEqual(ev, [{ type: 'move', dx: 20, dy: 0 }, { type: 'move', dx: 5, dy: 5 }]);
});
t('double tap', () => {
  const g = new GestureRecognizer();
  const ev = run(g, [['down', 1, 5, 5, 0], ['up', 1, 60], ['down', 1, 6, 5, 150], ['up', 1, 200]]);
  assert.deepEqual(types(ev), ['tap', 'tap', 'double_tap']);
});
t('two taps far apart in time are not a double tap', () => {
  const g = new GestureRecognizer();
  assert.deepEqual(types(run(g, [['down', 1, 5, 5, 0], ['up', 1, 60], ['down', 1, 5, 5, 900], ['up', 1, 950]])), ['tap', 'tap']);
});
t('long press fires once via tick', () => {
  const g = new GestureRecognizer();
  g.down(1, 0, 0, 0);
  assert.deepEqual(g.tick(100), []);
  assert.deepEqual(types(g.tick(600)), ['long_press']);
  assert.deepEqual(g.tick(700), []);
  assert.deepEqual(g.up(1, 800), []);          // no tap after long press
});
t('long press cancelled by movement', () => {
  const g = new GestureRecognizer();
  g.down(1, 0, 0, 0); g.move(1, 30, 0, 100);
  assert.deepEqual(g.tick(900), []);
});
t('two-finger tap -> two_tap', () => {
  const g = new GestureRecognizer();
  assert.deepEqual(types(run(g, [['down', 1, 0, 0, 0], ['down', 2, 50, 0, 5], ['up', 1, 100], ['up', 2, 110]])), ['two_tap']);
});
t('two-finger drag -> scroll deltas, no right click', () => {
  const g = new GestureRecognizer();
  const ev = run(g, [['down', 1, 0, 0, 0], ['down', 2, 50, 0, 5], ['move', 1, 0, 10, 20], ['move', 2, 50, 10, 21], ['up', 1, 300], ['up', 2, 310]]);
  assert.ok(ev.every(e => e.type === 'scroll') && ev.length >= 1);
  assert.equal(ev.reduce((a, e) => a + e.dy, 0), 10);
});
t('pinch out / in', () => {
  let g = new GestureRecognizer();
  let ev = run(g, [['down', 1, 100, 100, 0], ['down', 2, 140, 100, 1], ['move', 1, 70, 100, 20], ['move', 2, 170, 100, 21]]);
  assert.ok(types(ev).includes('pinch') && ev.find(e => e.type === 'pinch').dir === 'out');
  g = new GestureRecognizer();
  ev = run(g, [['down', 1, 50, 100, 0], ['down', 2, 200, 100, 1], ['move', 1, 100, 100, 20], ['move', 2, 150, 100, 21]]);
  assert.equal(ev.find(e => e.type === 'pinch').dir, 'in');
});
t('three-finger swipes in four directions', () => {
  const sw = (dx, dy) => {
    const g = new GestureRecognizer();
    const s = [['down', 1, 100, 100, 0], ['down', 2, 130, 100, 1], ['down', 3, 160, 100, 2]];
    for (const id of [1, 2, 3]) s.push(['move', id, (id - 1) * 30 + 100 + dx, 100 + dy, 100]);
    s.push(['up', 1, 200], ['up', 2, 201], ['up', 3, 202]);
    return run(g, s).find(e => e.type === 'swipe3')?.dir;
  };
  assert.deepEqual([sw(0, -120), sw(0, 120), sw(-120, 0), sw(120, 0)], ['up', 'down', 'left', 'right']);
});
t('short three-finger movement is not a swipe (accidental-gesture guard)', () => {
  const g = new GestureRecognizer();
  const s = [['down', 1, 0, 0, 0], ['down', 2, 30, 0, 1], ['down', 3, 60, 0, 2], ['move', 1, 10, 0, 50], ['move', 2, 40, 0, 51], ['move', 3, 70, 0, 52], ['up', 1, 100], ['up', 2, 101], ['up', 3, 102]];
  assert.deepEqual(run(g, s), []);
});
t('gesture sensitivity lowers swipe threshold', () => {
  const mk = sens => { const g = new GestureRecognizer({ sensitivity: sens });
    const s = [['down', 1, 0, 0, 0], ['down', 2, 30, 0, 1], ['down', 3, 60, 0, 2]];
    for (const id of [1, 2, 3]) s.push(['move', id, (id - 1) * 30 + 45, 0, 50]);
    s.push(['up', 1, 100], ['up', 2, 101], ['up', 3, 102]); return run(g, s).length; };
  assert.equal(mk(1), 0); assert.equal(mk(2), 1);
});
t('lifting one of two fingers does not move the cursor', () => {
  const g = new GestureRecognizer();
  const ev = run(g, [['down', 1, 0, 0, 0], ['down', 2, 50, 0, 1], ['up', 1, 400], ['move', 2, 90, 40, 410]]);
  assert.ok(!types(ev).includes('move'));
});

t('geometry: overlap, move/resize clamping, free cells', () => {
  const page = { cols: 4, rows: 3, buttons: [{ id: 'a', x: 0, y: 0, w: 2, h: 1 }, { id: 'b', x: 2, y: 0, w: 1, h: 1 }] };
  assert.ok(overlaps(page.buttons, 'a', { x: 1, y: 0, w: 2, h: 1 }));
  assert.ok(!overlaps(page.buttons, 'a', { x: 0, y: 1, w: 2, h: 1 }));
  assert.deepEqual(moveTarget(page, page.buttons[0], 9, 9), { x: 2, y: 2, w: 2, h: 1 });
  assert.deepEqual(resizeTarget(page, page.buttons[1], 9, 9), { x: 2, y: 0, w: 2, h: 3 });
  assert.ok(fitsPage(page, 4, 3) && !fitsPage(page, 2, 3));
  assert.equal(freeCells(page).length, 12 - 3);
});
t('keys: aliases, combos, validation', () => {
  assert.equal(normalizeKey('Control'), 'ctrl'); assert.equal(normalizeKey('.'), 'period'); assert.equal(normalizeKey('nope'), null);
  assert.deepEqual(parseCombo('Ctrl + Shift + S').keys, ['ctrl', 'shift', 's']);
  assert.ok(parseCombo('ctrl').error && parseCombo('ctrl+zzz').error);
});

import { createRequire } from 'node:module';
import { encode, Reassembler } from '../../mobile/connection/framing.js';
import { extractCode } from '../../mobile/components/qr.js';
const te = new TextEncoder();
t('framing: same vectors as the Python tests', () => {
  assert.deepEqual(encode(te.encode('{"a":1}')).map(p => [...p]), [[0, ...te.encode('{"a":1}')]]);
  assert.deepEqual(encode(te.encode('abcdefghij'), 4).map(p => new TextDecoder().decode(p)), ['\x01abcd', '\x02efgh', '\x03ij']);
  const r = new Reassembler(), big = te.encode(JSON.stringify({ x: 'é'.repeat(900) }));
  let out = null; for (const p of encode(big)) out = r.feed(p) || out;
  assert.deepEqual([...out], [...big]);
  assert.throws(() => new Reassembler().feed(Uint8Array.from([2, 65]))); assert.throws(() => new Reassembler().feed(Uint8Array.from([9, 65])));
});
t('qr: join links and bare codes are understood', () => {
  assert.equal(extractCode('https://nova.onrender.com/#join=ABCD-EFGH'), 'ABCD-EFGH');
  assert.equal(extractCode(' abcd-efgh '), 'ABCD-EFGH'); assert.equal(extractCode('abcdefgh'), 'ABCD-EFGH');
  assert.equal(extractCode('hello world'), null);
});
t('qr: generated codes decode back (vendored generator + vendored scanner)', () => {
  const req = createRequire(import.meta.url);
  const qrcode = req('../../mobile/vendor/qrcode.js'), jsQR = req('../../mobile/vendor/jsQR.js');
  for (const text of ['https://nova-demo.onrender.com/#join=K7M2-QX9P', 'ABCD-EFGH']) {
    const q = qrcode(0, 'M'); q.addData(text); q.make();
    const n = q.getModuleCount(), scale = 4, quiet = 4, size = (n + quiet * 2) * scale, data = new Uint8ClampedArray(size * size * 4).fill(255);
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) for (let y = 0; y < scale; y++) for (let x = 0; x < scale; x++) { const i = (((r + quiet) * scale + y) * size + (c + quiet) * scale + x) * 4; data[i] = data[i + 1] = data[i + 2] = 0; }
    assert.equal(jsQR(data, size, size).data, text);
  }
});
if (process.argv[2] === '--keys') console.log(JSON.stringify(KEY_NAMES));
console.log(`${n} JS checks passed`);
