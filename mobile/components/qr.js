// QR generation (vendored qrcode-generator, drawn as an SVG we build ourselves) and scanning (BarcodeDetector or vendored jsQR).
const SVGNS = 'http://www.w3.org/2000/svg';

export function qrSvg(text, px = 220) {
  const qr = window.qrcode(0, 'M'); qr.addData(text); qr.make();
  const n = qr.getModuleCount(), quiet = 4;
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + quiet} ${r + quiet}h1v1h-1z`;
  const svg = document.createElementNS(SVGNS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${n + quiet * 2} ${n + quiet * 2}`); svg.setAttribute('width', px); svg.setAttribute('height', px);
  svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'QR code'); svg.setAttribute('shape-rendering', 'crispEdges');
  const bg = document.createElementNS(SVGNS, 'rect'); bg.setAttribute('width', '100%'); bg.setAttribute('height', '100%'); bg.setAttribute('fill', '#fff');
  const path = document.createElementNS(SVGNS, 'path'); path.setAttribute('d', d); path.setAttribute('fill', '#000');
  svg.append(bg, path);
  return svg;
}
/** matrix of booleans (for tests) */
export function qrMatrix(text) {
  const qr = window.qrcode(0, 'M'); qr.addData(text); qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => qr.isDark(r, c)));
}
/** Accepts a join URL (…#join=ABCD-EFGH) or a bare code */
export function extractCode(text) {
  const m = /join=([A-Za-z0-9-]{8,12})/.exec(text) || /^\s*([A-Za-z0-9]{4}-?[A-Za-z0-9]{4})\s*$/.exec(text);
  if (!m) return null;
  const raw = m[1].toUpperCase().replace(/-/g, '');
  return raw.length === 8 ? raw.slice(0, 4) + '-' + raw.slice(4) : null;
}
export const scannerSupported = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) && window.isSecureContext;

/** Starts the camera in `video`; calls onCode(text) once. Returns stop(). */
export async function startScanner(video, onCode) {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
  video.srcObject = stream; video.setAttribute('playsinline', ''); await video.play();
  const detector = 'BarcodeDetector' in window ? new window.BarcodeDetector({ formats: ['qr_code'] }) : null;
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
  let stopped = false;
  const stop = () => { stopped = true; stream.getTracks().forEach(t => t.stop()); video.srcObject = null; };
  const tick = async () => {
    if (stopped) return;
    try {
      let text = null;
      if (detector) { const r = await detector.detect(video); text = r[0] && r[0].rawValue; }
      else if (video.videoWidth) {
        const w = Math.min(480, video.videoWidth), h = Math.round(w * video.videoHeight / video.videoWidth);
        canvas.width = w; canvas.height = h; ctx.drawImage(video, 0, 0, w, h);
        const img = ctx.getImageData(0, 0, w, h), r = window.jsQR(img.data, w, h);
        text = r && r.data;
      }
      if (text) { stop(); onCode(text); return; }
    } catch { /* frame not ready */ }
    setTimeout(tick, 120);
  };
  tick();
  return stop;
}
