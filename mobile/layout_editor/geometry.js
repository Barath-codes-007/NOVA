// Pure grid maths for the Layout Studio.
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const overlaps = (buttons, id, r) => buttons.some(b => b.id !== id && r.x < b.x + b.w && r.x + r.w > b.x && r.y < b.y + b.h && r.y + r.h > b.y);
export const moveTarget = (page, b, dx, dy) => ({ x: clamp(b.x + dx, 0, page.cols - b.w), y: clamp(b.y + dy, 0, page.rows - b.h), w: b.w, h: b.h });
export const resizeTarget = (page, b, dw, dh) => ({ x: b.x, y: b.y, w: clamp(b.w + dw, 1, page.cols - b.x), h: clamp(b.h + dh, 1, page.rows - b.y) });
export const fitsPage = (page, cols, rows) => page.buttons.every(b => b.x + b.w <= cols && b.y + b.h <= rows);
export function freeCells(page) {
  const used = new Set();
  for (const b of page.buttons) for (let x = b.x; x < b.x + b.w; x++) for (let y = b.y; y < b.y + b.h; y++) used.add(x + ',' + y);
  const out = [];
  for (let y = 0; y < page.rows; y++) for (let x = 0; x < page.cols; x++) if (!used.has(x + ',' + y)) out.push({ x, y });
  return out;
}
