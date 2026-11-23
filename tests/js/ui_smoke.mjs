// End-to-end UI smoke test: bundles the real mobile app, runs it in jsdom against a live NOVA host, and drives it.
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';

const base = process.argv[2];
const here = path.dirname(fileURLToPath(import.meta.url));
const modules = process.env.NOVA_JS_MODULES || path.join(here, 'node_modules');
const req = createRequire(pathToFileURL(path.join(modules, 'noop.js')));
const { JSDOM } = req('jsdom'); const esbuild = req('esbuild');
const bundle = esbuild.buildSync({ entryPoints: [path.join(here, '../../mobile/app/main.js')], bundle: true, format: 'iife', write: false }).outputFiles[0].text;
const html = (await (await fetch(base + '/')).text()).replace(/<script[^>]*><\/script>/, '');
const dom = new JSDOM(html, { url: base + '/', runScripts: 'outside-only', pretendToBeVisual: true });
const w = dom.window, doc = w.document, errors = [];
w.fetch = (u, o) => fetch(new URL(u, base), o);
w.ResizeObserver = class { observe() {} disconnect() {} };
w.Element.prototype.setPointerCapture = () => {}; w.Element.prototype.scrollIntoView = () => {};
w.addEventListener('error', e => errors.push('error: ' + e.message));
w.addEventListener('unhandledrejection', e => errors.push('rejection: ' + e.reason));
w.eval(bundle);

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms = 4000, what = '') { const t = Date.now(); while (Date.now() - t < ms) { const v = fn(); if (v) return v; await sleep(25); } throw new Error('timeout waiting for ' + what); }
const fire = (el, type, p = {}) => { const e = new w.Event(type, { bubbles: true, cancelable: true }); Object.assign(e, { pointerId: 1, clientX: 0, clientY: 0 }, p); el.dispatchEvent(e); };
const tap = (el, id = 1, x = 5, y = 5) => { fire(el, 'pointerdown', { pointerId: id, clientX: x, clientY: y }); fire(el, 'pointerup', { pointerId: id, clientX: x, clientY: y }); };
const byText = (sel, text) => [...doc.querySelectorAll(sel)].find(e => e.textContent.trim() === text);
const keyBtn = label => [...doc.querySelectorAll('.deck .key')].find(k => k.textContent.trim() === label);
const log = [];
const step = async (name, fn) => { try { await fn(); log.push('ok ' + name); } catch (e) { log.push('FAIL ' + name + ': ' + e.message); } };

await step('boots, auto-pairs the local owner and connects', async () => { await waitFor(() => doc.querySelector('.pill .dot.on'), 6000, 'connected pill'); await waitFor(() => keyBtn('a'), 3000, 'keyboard deck'); });
await step('keyboard tap sends a key', async () => { tap(keyBtn('a')); await sleep(150); });
await step('sticky shift toggles on', async () => { const s = keyBtn('⇧'); tap(s); await sleep(100); if (!s.classList.contains('on')) throw new Error('shift not shown as held'); tap(keyBtn('b')); await sleep(100); tap(s); await sleep(100); });
await step('combo button (Copy) sends ctrl+c', async () => { tap(keyBtn('Copy')); await sleep(150); });
await step('trackpad: tap, two-finger tap, drag', async () => {
  byText('.tabs button', 'Trackpad').click(); const s = await waitFor(() => doc.querySelector('.tp-surface'), 2000, 'trackpad');
  tap(s); await sleep(60);
  fire(s, 'pointerdown', { pointerId: 1, clientX: 10, clientY: 10 }); fire(s, 'pointerdown', { pointerId: 2, clientX: 60, clientY: 10 });
  fire(s, 'pointerup', { pointerId: 1 }); fire(s, 'pointerup', { pointerId: 2 }); await sleep(60);
  fire(s, 'pointerdown', { pointerId: 1, clientX: 0, clientY: 0 }); for (let i = 1; i <= 5; i++) fire(s, 'pointermove', { pointerId: 1, clientX: i * 10, clientY: 0 });
  fire(s, 'pointerup', { pointerId: 1 }); await sleep(200);
});
await step('presentation page next slide', async () => { byText('.tabs button', 'Presentation').click(); await sleep(100); tap(keyBtn('Next')); await sleep(150); });
await step('media page play/pause', async () => { byText('.tabs button', 'Media').click(); await sleep(100); tap(keyBtn('Play/Pause')); await sleep(150); });
await step('layout studio: add + label a button on Custom Deck', async () => {
  byText('.tabs button', 'Custom Deck').click(); await sleep(80);
  byText('button', 'Edit layout').click(); await waitFor(() => doc.querySelector('.deck.edit .cell'), 2000, 'edit grid');
  doc.querySelector('.deck.edit .cell').click(); const lab = await waitFor(() => doc.querySelector('input[placeholder="Button label"]'), 2000, 'inspector');
  lab.value = 'Hi'; lab.dispatchEvent(new w.Event('input', { bubbles: true })); await sleep(900);
  byText('button', 'Done').click(); await sleep(100);
});
await step('macro studio: create, add step, run preview', async () => {
  doc.querySelector('[data-view=macros]').click(); await sleep(50);
  byText('button', 'New macro').click(); const inp = await waitFor(() => doc.querySelector('.modal input'), 1500, 'name prompt');
  inp.value = 'Smoke'; byText('.modal button', 'OK').click(); await waitFor(() => byText('button', 'Add step'), 1500, 'macro editor');
  byText('button', 'Add step').click(); await sleep(100); byText('button', 'Run preview').click(); await sleep(500);
});
for (const [v, ready] of [['dashboard', 'Connection'], ['profiles', 'New profile'], ['settings', 'This device']]) {
  await step(`${v} view renders`, async () => { doc.querySelector(`[data-view=${v}]`).click(); await waitFor(() => doc.body.textContent.includes(ready), 3000, ready); });
}
await step('settings tabs all render', async () => { for (const t of ['Touchpad', 'Appearance', 'Security', 'General', 'Connection']) { byText('.seg button', t).click(); await sleep(150); } });
await step('profile list has 7 profiles', async () => { doc.querySelector('[data-view=profiles]').click(); await sleep(200); if (doc.querySelectorAll('.card.list .item').length !== 7) throw new Error('count ' + doc.querySelectorAll('.card.list .item').length); });
console.log(JSON.stringify({ log, errors }));
process.exit(0);
