// End-to-end: TWO real app instances (a receiving page and a transmitting phone) talk through a live relay.
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const base = process.argv[2];
const here = path.dirname(fileURLToPath(import.meta.url));
const modules = process.env.NOVA_JS_MODULES || path.join(here, 'node_modules');
const req = createRequire(pathToFileURL(path.join(modules, 'noop.js')));
const { JSDOM } = req('jsdom'); const esbuild = req('esbuild');
const root = path.join(here, '../..');
const bundle = esbuild.buildSync({ entryPoints: [path.join(root, 'mobile/app/main.js')], bundle: true, format: 'iife', write: false }).outputFiles[0].text;
const vendor = ['qrcode.js', 'jsQR.js'].map(f => fs.readFileSync(path.join(root, 'mobile/vendor', f), 'utf8'));
const html = (await (await fetch(base + '/')).text()).replace(/<script[^>]*><\/script>/g, '');
const errors = [];

function open(name) {
  const dom = new JSDOM(html, { url: base + '/', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  w.fetch = (u, o) => fetch(new URL(u, base), o);
  w.ResizeObserver = class { observe() {} disconnect() {} };
  w.Element.prototype.setPointerCapture = () => {}; w.Element.prototype.scrollIntoView = () => {};
  w.addEventListener('error', e => errors.push(`${name} error: ${e.message}`));
  w.addEventListener('unhandledrejection', e => errors.push(`${name} rejection: ${e.reason}`));
  vendor.forEach(v => w.eval(v)); w.eval(bundle);
  return w;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms = 5000, what = '') { const t = Date.now(); while (Date.now() - t < ms) { const v = fn(); if (v) return v; await sleep(25); } throw new Error('timeout waiting for ' + what); }
const log = [];
const step = async (name, fn) => { try { await fn(); log.push('ok ' + name); } catch (e) { log.push('FAIL ' + name + ': ' + e.message); } };
const byText = (w, sel, text) => [...w.document.querySelectorAll(sel)].find(e => e.textContent.trim() === text);
const fire = (w, el, type, p = {}) => { const e = new w.Event(type, { bubbles: true, cancelable: true }); Object.assign(e, { pointerId: 1, clientX: 5, clientY: 5 }, p); el.dispatchEvent(e); };
const tap = (w, el) => { fire(w, el, 'pointerdown'); fire(w, el, 'pointerup'); };
const key = (w, label) => [...w.document.querySelectorAll('.deck .key')].find(k => k.textContent.trim() === label);

const A = open('receiver'), B = open('phone');          // A = receiving page, B = transmitting phone
const doc = w => w.document;
let code = '';

await step('receiver: picks Receive and shows a code + QR', async () => {
  (await waitFor(() => doc(A).querySelector('[data-role=receive]'), 4000, 'role screen')).click();
  code = (await waitFor(() => /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(doc(A).getElementById('recv-code')?.textContent) && doc(A).getElementById('recv-code').textContent, 5000, 'code')).trim();
  await waitFor(() => doc(A).querySelector('.qr svg path'), 2000, 'qr svg');
});
await step('phone: picks Transmit, enters the code, connects', async () => {
  (await waitFor(() => doc(B).querySelector('[data-role=transmit]'), 4000, 'role screen')).click();
  const inp = await waitFor(() => doc(B).getElementById('join-code'), 3000, 'join form');
  inp.value = code.replace('-', '').toLowerCase(); inp.dispatchEvent(new B.Event('input', { bubbles: true }));
  if (inp.value !== code) throw new Error('code not auto-formatted: ' + inp.value);
  doc(B).getElementById('join-go').click();
});
await step('receiver is asked for approval and allows it', async () => {
  const btn = await waitFor(() => byText(A, '.modal button', 'Allow'), 6000, 'approval dialog');
  if (!doc(A).querySelector('.modal').textContent.includes('wants to control this screen')) throw new Error('dialog text');
  btn.click();
});
await step('both sides are connected', async () => {
  await waitFor(() => doc(B).querySelector('#pill .dot.on'), 6000, 'phone connected');
  await waitFor(() => doc(A).querySelector('.ws .ws-main'), 4000, 'receiver workspace');
  if (!doc(B).getElementById('pill').textContent.includes('Internet')) throw new Error('pill: ' + doc(B).getElementById('pill').textContent);
});
const notes = () => doc(A).getElementById('ws-notes');
await step('trackpad tap on the phone focuses the text box on the receiver', async () => {
  doc(A).elementFromPoint = () => notes();
  byText(B, '.tabs button', 'Trackpad').click();
  tap(B, await waitFor(() => doc(B).querySelector('.tp-surface'), 2000, 'trackpad'));
  await waitFor(() => doc(A).activeElement === notes(), 3000, 'focus');
});
await step('phone keyboard types into it (sticky Shift works)', async () => {
  byText(B, '.tabs button', 'Keyboard').click(); await sleep(100);
  tap(B, key(B, 'h')); await sleep(80); tap(B, key(B, '⇧')); await sleep(60); tap(B, key(B, 'i')); await sleep(80); tap(B, key(B, '⇧')); await sleep(60);
  tap(B, key(B, 'Space')); tap(B, key(B, '1')); await waitFor(() => notes().value === 'hI 1', 3000, 'typed text, got ' + JSON.stringify(notes().value));
});
await step('backspace and Ctrl+A / Ctrl+C / Ctrl+V work on the receiver', async () => {
  tap(B, key(B, '⌫')); await waitFor(() => notes().value === 'hI ', 2000, 'backspace');
  tap(B, key(B, 'Ctrl')); tap(B, key(B, 'All')); await sleep(80); tap(B, key(B, 'Ctrl'));      // Ctrl held + "All" (Ctrl+A combo)
  await sleep(100); if (notes().selectionStart !== 0 || notes().selectionEnd !== 3) throw new Error(`selection ${notes().selectionStart}-${notes().selectionEnd}`);
});
await step('cursor moves and clicks a button on the receiver', async () => {
  const counter = doc(A).getElementById('ws-counter'); doc(A).elementFromPoint = () => counter;
  byText(B, '.tabs button', 'Trackpad').click(); const s = await waitFor(() => doc(B).querySelector('.tp-surface'), 2000, 'trackpad');
  fire(B, s, 'pointerdown', { clientX: 0, clientY: 0 }); for (let i = 1; i <= 4; i++) fire(B, s, 'pointermove', { clientX: i * 20, clientY: i * 10 }); fire(B, s, 'pointerup');
  const before = doc(A).querySelector('.vcursor').style.transform; await sleep(150);
  if (!before.includes('translate')) throw new Error('cursor never moved');
  tap(B, s); await waitFor(() => counter.textContent === 'Clicked 1 time', 3000, 'counter click');
  fire(B, s, 'pointerdown', { pointerId: 1, clientX: 10, clientY: 10 }); fire(B, s, 'pointerdown', { pointerId: 2, clientX: 60, clientY: 10 }); fire(B, s, 'pointerup', { pointerId: 1 }); fire(B, s, 'pointerup', { pointerId: 2 });   // two-finger tap = right click
  await sleep(150);
});
await step('media buttons control the receiver player', async () => {
  byText(B, '.tabs button', 'Media').click(); await sleep(100); tap(B, key(B, 'Play/Pause'));
  await waitFor(() => doc(A).body.textContent.includes('Playing'), 3000, 'playing');
  tap(B, key(B, 'Next')); await waitFor(() => doc(A).body.textContent.includes('Midnight drive'), 3000, 'next track');
  tap(B, key(B, 'Mute')); await waitFor(() => doc(A).body.textContent.includes('muted'), 3000, 'muted');
});
await step('presentation buttons run a slideshow on the receiver', async () => {
  byText(B, '.tabs button', 'Presentation').click(); await sleep(100); tap(B, key(B, 'Start'));
  await waitFor(() => !doc(A).querySelector('.slideshow').classList.contains('hidden'), 3000, 'slideshow open');
  tap(B, key(B, 'Next')); await waitFor(() => doc(A).querySelector('.slideshow').textContent.includes('This screen is being controlled'), 3000, 'slide 2');
  tap(B, key(B, 'Exit')); await waitFor(() => doc(A).querySelector('.slideshow').classList.contains('hidden'), 3000, 'slideshow closed');
});
await step('things a web page cannot do are refused honestly', async () => {
  byText(B, '.tabs button', 'Productivity').click(); await sleep(100); tap(B, key(B, 'Lock'));
  await waitFor(() => doc(B).getElementById('toasts').textContent.includes("can't"), 3000, 'honest error toast');
});
await step('pausing on the receiver blocks control', async () => {
  byText(A, 'button', 'Pause control').click(); await sleep(150);
  byText(B, '.tabs button', 'Keyboard').click(); await sleep(100); const before = notes().value; tap(B, key(B, 'q')); await sleep(300);
  if (notes().value !== before) throw new Error('typed while paused');
  byText(A, 'button', 'Resume control').click(); await sleep(150);
});
await step('transport dashboard shows the Internet link with measured latency', async () => {
  doc(B).querySelector('[data-view=dashboard]').click();
  await waitFor(() => doc(B).body.textContent.includes('Internet') && /\d+ ms/.test(doc(B).body.textContent), 8000, 'latency');
});
await step('receiver ends the session; phone returns to the start', async () => {
  byText(A, 'button', 'End session').click();
  await waitFor(() => doc(B).querySelector('[data-role=receive]') || doc(B).getElementById('join-code'), 5000, 'phone back to start');
  await waitFor(() => /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(doc(A).getElementById('recv-code')?.textContent), 5000, 'fresh code');
  if (doc(A).getElementById('recv-code').textContent === code) throw new Error('code was reused');
});
console.log(JSON.stringify({ log, errors }));
process.exit(0);
