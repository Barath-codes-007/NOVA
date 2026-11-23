// Chunk framing for Bluetooth LE — mirror of shared/protocol/framing.py (same test vectors).
export const SINGLE = 0, FIRST = 1, MIDDLE = 2, LAST = 3, DEFAULT_CHUNK = 100, MAX_MESSAGE = 8192;
const te = new TextEncoder(), td = new TextDecoder();
const bytes = v => v instanceof Uint8Array ? v : v instanceof ArrayBuffer ? new Uint8Array(v) : new Uint8Array(v.buffer, v.byteOffset, v.byteLength);

export function encode(data, chunk = DEFAULT_CHUNK) {
  if (data.length > MAX_MESSAGE) throw new Error('message too large');
  const pkt = (flag, body) => { const o = new Uint8Array(body.length + 1); o[0] = flag; o.set(body, 1); return o; };
  if (data.length <= chunk) return [pkt(SINGLE, data)];
  const out = [];
  for (let i = 0, n = Math.ceil(data.length / chunk); i < n; i++) {
    out.push(pkt(i === 0 ? FIRST : i === n - 1 ? LAST : MIDDLE, data.subarray(i * chunk, (i + 1) * chunk)));
  }
  return out;
}
export const encodeJson = (obj, chunk) => encode(te.encode(JSON.stringify(obj)), chunk);

export class Reassembler {
  constructor() { this.buf = null; }
  /** returns Uint8Array when a whole message is complete, else null; throws (and resets) on garbage */
  feed(packet) {
    const p = bytes(packet);
    if (!p.length) return null;
    const flag = p[0], body = p.subarray(1);
    if (flag === SINGLE) { this.buf = null; return body.slice(); }
    if (flag === FIRST) { this.buf = [body.slice()]; this.len = body.length; return null; }
    if (flag === MIDDLE || flag === LAST) {
      if (!this.buf) throw new Error('unexpected continuation');
      this.buf.push(body.slice()); this.len += body.length;
      if (this.len > MAX_MESSAGE) { this.buf = null; throw new Error('message too large'); }
      if (flag === LAST) {
        const out = new Uint8Array(this.len); let o = 0;
        for (const b of this.buf) { out.set(b, o); o += b.length; }
        this.buf = null; return out;
      }
      return null;
    }
    this.buf = null; throw new Error('bad frame header');
  }
}
export const decodeJson = u8 => JSON.parse(td.decode(u8));
