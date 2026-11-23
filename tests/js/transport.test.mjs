// Transport layer tests (plain Node): Bluetooth link against a fake GATT peripheral, and the Auto/failover manager.
import assert from 'node:assert/strict';
const mem = () => { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
globalThis.localStorage = mem(); globalThis.sessionStorage = mem();
globalThis.document = { addEventListener() {} }; globalThis.addEventListener = () => {};
globalThis.window = { isSecureContext: true }; Object.defineProperty(globalThis, 'navigator', { value: { bluetooth: {} }, configurable: true });
const { BleLink, RX, TX } = await import('../../mobile/connection/links/ble.js');
const { Link } = await import('../../mobile/connection/links/link.js');
const { NovaClient } = await import('../../mobile/connection/client.js');
const { Reassembler, encodeJson, decodeJson } = await import('../../mobile/connection/framing.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let n = 0; const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };

// ---- fake GATT peripheral that behaves like host/bluetooth/bridge.py ---------------------------------------------
function fakePeripheral({ code = 'ABCDEFGH', writeDelay = 0 } = {}) {
  const got = [], reasm = new Reassembler();
  const tx = new EventTarget();
  const notify = obj => { for (const pkt of encodeJson(obj)) { tx.value = new DataView(pkt.buffer, pkt.byteOffset, pkt.byteLength); tx.dispatchEvent(new Event('characteristicvaluechanged')); } };
  const rx = { writeValueWithoutResponse: async pkt => {
    if (writeDelay) await sleep(writeDelay);
    const data = reasm.feed(pkt); if (!data) return;
    const m = decodeJson(data); got.push(m);
    if (m.type === 'pair') m.code.replace('-', '') === code ? notify({ type: 'authed', token: 'T'.repeat(30), device: { id: 'd1' }, transport: 'bluetooth' }) : notify({ type: 'error', code: 'auth_failed', message: 'Incorrect pairing code.' });
    else if (m.type === 'auth') notify({ type: 'authed', device: { id: 'd1' } });
  } };
  tx.startNotifications = async () => {};
  const device = Object.assign(new EventTarget(), { gatt: { connected: false } });
  device.gatt.connect = async () => { device.gatt.connected = true; return { getPrimaryService: async () => ({ getCharacteristic: async u => u === RX ? rx : tx }) }; };
  device.gatt.disconnect = () => { device.gatt.connected = false; device.dispatchEvent(new Event('gattserverdisconnected')); };
  return { bluetooth: { requestDevice: async () => device }, device, got, notify };
}

await t('ble: pairs with a code and returns a token', async () => {
  const p = fakePeripheral(); const l = new BleLink({ code: 'ABCD-EFGH', name: 'Pixel', bluetooth: p.bluetooth });
  const info = await l.connect(); l.markUp();
  assert.equal(info.transport, 'bluetooth'); assert.equal(info.token.length, 30); assert.equal(p.got[0].name, 'Pixel'); l.close();
});
await t('ble: wrong code is a fatal auth error', async () => {
  const l = new BleLink({ code: 'ZZZZZZZZ', name: 'P', bluetooth: fakePeripheral().bluetooth });
  await assert.rejects(l.connect(), e => e.fatal && e.kind === 'auth');
});
await t('ble: long messages are chunked and reassembled by the peripheral', async () => {
  const p = fakePeripheral(); const l = new BleLink({ code: 'ABCDEFGH', name: 'P', bluetooth: p.bluetooth }); await l.connect(); l.markUp();
  const macro = { type: 'macro_run', macro: { id: 'm', name: 'M', steps: [{ type: 'text', text: 'x'.repeat(500) }] } };
  l.send(macro); await sleep(30);
  assert.deepEqual(p.got.at(-1), macro); l.close();
});
await t('ble: when the radio is busy, move deltas are merged instead of queueing latency', async () => {
  const p = fakePeripheral({ writeDelay: 15 }); const l = new BleLink({ code: 'ABCDEFGH', name: 'P', bluetooth: p.bluetooth }); await l.connect(); l.markUp();
  for (let i = 0; i < 20; i++) l.send({ type: 'tp_move', dx: 1, dy: 2, mode: 'normal' });
  await sleep(120);
  const moves = p.got.filter(m => m.type === 'tp_move');
  assert.ok(moves.length < 20 && moves.length >= 1, 'merged: ' + moves.length);
  assert.equal(moves.reduce((a, m) => a + m.dx, 0), 20); assert.equal(moves.reduce((a, m) => a + m.dy, 0), 40);   // nothing lost
  l.close();
});
await t('ble: losing the GATT connection marks the link down', async () => {
  const p = fakePeripheral(); const l = new BleLink({ code: 'ABCDEFGH', name: 'P', bluetooth: p.bluetooth }); await l.connect(); l.markUp();
  let info = null; l.onclose = i => { info = i; }; p.device.gatt.disconnect();
  assert.equal(l.state, 'down'); assert.equal(info.code, 'gatt');
});
await t('ble: reports clearly when the browser has no Web Bluetooth', async () => {
  const l = new BleLink({ code: 'ABCDEFGH', name: 'P', bluetooth: null }); l.bt = null;
  await assert.rejects(l.connect(), e => e.kind === 'unsupported' && e.fatal);
});

// ---- Auto mode: priority + instant failover + background recovery -----------------------------------------------
class FakeLink extends Link {
  constructor(id, world) { super(id, { bluetooth: 'Bluetooth', internet: 'Internet', lan: 'Wi-Fi' }[id]); this.world = world; this.sent = []; this.device = {}; }
  async connect() { await sleep(5); if (this.world.fail[this.id]) throw Object.assign(new Error('down'), { fatal: false }); this.info = { transport: this.id }; this.world.live[this.id] = this; return this.info; }
  send(m) { this.sent.push(m); if (m.type === 'action') queueMicrotask(() => this.onmessage({ type: 'result', id: m.id, ok: true })); return true; }
  close() {}
}
const setup = mode => {
  const world = { fail: {}, live: {} }, c = new NovaClient();
  c.online = true; c.relayTarget = { code: 'ABCDEFGH', name: 'P' }; c.bleTarget = { device: {}, token: 'x' }; c.token = 'tok'; c.mode = mode;
  c.makeLink = id => new FakeLink(id, world);
  const events = []; c.addEventListener('transport', e => events.push(e.detail));
  return { c, world, events };
};
await t('auto: connects both, uses Bluetooth, keeps Internet warm as standby', async () => {
  const { c, events } = setup('auto'); c.connect(); await sleep(40);
  assert.equal(c.status, 'connected'); assert.equal(c.active, 'bluetooth'); assert.equal(c.links.internet.state, 'up');
  const r = await c.action({ type: 'key', key: 'a' }, 'general'); assert.ok(r.ok);
  assert.equal(c.links.bluetooth.sent.at(-1).type, 'action'); assert.equal(c.links.internet.sent.filter(m => m.type === 'action').length, 0);
  c.disconnect();
});
await t('auto: Bluetooth drops -> instantly continues on Internet, then returns to Bluetooth', async () => {
  const { c, world, events } = setup('auto'); c.connect(); await sleep(40);
  world.fail.bluetooth = true; c.links.bluetooth.markDown({ code: 'gatt' });
  assert.equal(c.active, 'internet'); assert.equal(c.status, 'connected');             // no gap, no reconnect wait
  assert.equal(events.at(-1).id, 'internet'); assert.equal(events.at(-1).reason, 'lost'); assert.equal(events.at(-1).fromLabel, 'Bluetooth');
  assert.ok((await c.action({ type: 'key', key: 'b' })).ok);
  world.fail.bluetooth = false; await sleep(1200);
  assert.equal(c.active, 'bluetooth'); c.disconnect();
});
await t('strict Internet mode never touches Bluetooth', async () => {
  const { c } = setup('internet'); c.connect(); await sleep(40);
  assert.deepEqual(Object.keys(c.links), ['internet']); assert.equal(c.active, 'internet'); c.disconnect();
});
await t('switching to a strict mode drops the other links', async () => {
  const { c } = setup('auto'); c.connect(); await sleep(40); c.setMode('bluetooth');
  assert.deepEqual(Object.keys(c.links), ['bluetooth']); assert.equal(c.active, 'bluetooth'); c.disconnect();
});
await t('receiver gone (peer_left) fails over / reports offline; back again resumes', async () => {
  const { c } = setup('internet'); c.connect(); await sleep(40);
  c.links.internet.state = 'away'; c.links.internet.onstate(); assert.equal(c.active, null); assert.notEqual(c.status, 'connected');
  assert.equal(c.send({ type: 'tp_move', dx: 1, dy: 1 }), false);
  c.links.internet.state = 'up'; c.links.internet.onstate(); assert.equal(c.active, 'internet'); c.disconnect();
});
await t('in-flight actions are failed (not hung) when the link dies', async () => {
  const { c } = setup('internet'); c.connect(); await sleep(40);
  c.links.internet.send = m => { c.links.internet.sent.push(m); return true; };            // never answers
  const p = c.action({ type: 'key', key: 'a' }); c.links.internet.markDown({});
  assert.deepEqual(await p, { ok: false, error: 'Connection lost' }); c.disconnect();
});
await t('offer to upgrade is only made when Bluetooth can actually be used', async () => {
  const { c } = setup('auto'); let offers = 0; c.addEventListener('offer', () => offers++);
  c.setOffer({ ticket: 'ABCD-EFGH' }); assert.equal(offers, 1);
  c.mode = 'internet'; c.setOffer({ ticket: 'ABCD-EFGH' }); assert.equal(offers, 1);
});
console.log(`${n} transport checks passed`); process.exit(0);
