// Trackpad page: pointer events -> GestureRecognizer -> compact WebSocket messages (<= one move message per frame).
import { h } from '../components/ui.js';
import { GestureRecognizer } from './gestures.js';
import { client, S } from '../app/state.js';
import { mutate } from '../profiles/store.js';
import { runAction, haptic, offlineToast } from '../controls/deck.js';

const r1 = v => Math.round(v * 10) / 10;
const lim = (v, m) => Math.max(-m, Math.min(m, v));

export function renderTrackpad(root) {
  const rec = new GestureRecognizer({ sensitivity: S.profile.trackpad.gesture_sensitivity });
  let mode = 'normal', drag = false, pdx = 0, pdy = 0, sdx = 0, sdy = 0, raf = 0, lastSend = 0;
  const gestures = () => S.profile.gestures, tp = () => S.profile.trackpad;

  const surface = h('div', { class: 'tp-surface' }, h('div', { class: 'tp-hint' }, 'One finger moves · tap clicks · two-finger tap right-clicks · two fingers scroll · three-finger swipe & pinch run your gestures'));
  const flush = () => {
    raf = 0; lastSend = performance.now();
    if (pdx || pdy) { client.send({ type: 'tp_move', dx: r1(lim(pdx, 500)), dy: r1(lim(pdy, 500)), mode }); pdx = pdy = 0; }
    if (sdx || sdy) { client.send({ type: 'tp_scroll', dx: r1(lim(sdx, 1000)), dy: r1(lim(sdy, 1000)) }); sdx = sdy = 0; }
  };
  // adaptive pacing: ~60 messages/s over Wi-Fi/Internet, ~30 over Bluetooth (deltas are merged, nothing is lost)
  const schedule = () => { if (!raf) raf = setTimeout(flush, Math.max(0, lastSend + 1000 / ((client.caps && client.caps.moveHz) || 60) - performance.now())); };
  const click = (button, kind = 'click') => { if (!client.send({ type: 'tp_click', button, kind })) offlineToast(); };
  const setDrag = on => {
    if (on === drag) return; drag = on; surface.classList.toggle('drag', on); dragBtn.classList.toggle('on', on);
    click('left', on ? 'down' : 'up');
  };
  const gesture = name => { const a = gestures()[name]; if (a) { haptic(12); runAction(a); } };

  function handle(events) {
    for (const e of events) {
      switch (e.type) {
        case 'move': pdx += e.dx; pdy += e.dy; schedule(); break;
        case 'scroll': sdx += e.dx; sdy += e.dy; schedule(); break;
        case 'tap': if (drag) setDrag(false); else if (tp().tap_to_click) { haptic(6); click('left'); } break;
        case 'two_tap': haptic(10); click('right'); break;
        case 'double_tap': gesture('double_tap'); break;
        case 'long_press': gesture('long_press'); break;
        case 'swipe3': gesture('swipe3_' + e.dir); break;
        case 'pinch': gesture('pinch_' + e.dir); break;
      }
    }
  }
  const pt = e => [e.pointerId, e.clientX, e.clientY, performance.now()];
  surface.addEventListener('pointerdown', e => { e.preventDefault(); surface.setPointerCapture(e.pointerId); handle(rec.down(...pt(e))); });
  surface.addEventListener('pointermove', e => handle(rec.move(...pt(e))));
  surface.addEventListener('pointerup', e => handle(rec.up(e.pointerId, performance.now())));
  surface.addEventListener('pointercancel', e => { rec.cancel(); });
  const tick = setInterval(() => handle(rec.tick(performance.now())), 80);

  const hold = (label, button) => {
    const el = h('div', { class: 'key', role: 'button', style: button === 'middle' ? { fontSize: '12px' } : {} }, label);
    let down = false;
    el.addEventListener('pointerdown', e => { e.preventDefault(); el.setPointerCapture(e.pointerId); down = true; el.classList.add('down'); haptic(6); click(button, 'down'); });
    const up = () => { if (down) { down = false; click(button, 'up'); } el.classList.remove('down'); };
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(ev, up);
    return el;
  };
  const chip = (label, onclick) => h('button', { class: 'btn', onclick }, label);
  const precBtn = chip('Precision', () => { mode = mode === 'precision' ? 'normal' : 'precision'; paintModes(); });
  const fastBtn = chip('Fast', () => { mode = mode === 'fast' ? 'normal' : 'fast'; paintModes(); });
  const dragBtn = chip('Drag', () => setDrag(!drag));
  const tuneBtn = chip('Tune', () => { tune.classList.toggle('hidden'); tuneBtn.classList.toggle('on'); });
  const paintModes = () => { precBtn.classList.toggle('on', mode === 'precision'); fastBtn.classList.toggle('on', mode === 'fast'); };

  const slider = (label, key, min, max, step, after) => {
    const val = h('b', {}, tp()[key]);
    const inp = h('input', { type: 'range', min, max, step, value: tp()[key], oninput: () => {
      val.textContent = inp.value; mutate(p => { p.trackpad[key] = +inp.value; }, { history: false });
      client.send({ type: 'tp_config', settings: tp() }); after && after(+inp.value);
    } });
    return h('div', { class: 'field' }, h('label', {}, label + ' ', val), inp);
  };
  const toggle = (label, key) => h('label', { class: 'switch' }, label, h('input', { type: 'checkbox', checked: tp()[key], onchange: e => {
    mutate(p => { p.trackpad[key] = e.target.checked; }, { history: false }); client.send({ type: 'tp_config', settings: tp() }); } }));
  const tune = h('div', { class: 'card hidden', style: { maxHeight: '40%', overflow: 'auto' } },
    slider('Cursor speed', 'cursor_speed', 0.2, 5, 0.1), slider('Scroll speed', 'scroll_speed', 0.2, 5, 0.1),
    slider('Gesture sensitivity', 'gesture_sensitivity', 0.5, 2, 0.1, v => rec.setSensitivity(v)),
    toggle('Tap to click', 'tap_to_click'), toggle('Pointer acceleration', 'acceleration'), toggle('Reverse scroll direction', 'invert_scroll'));

  root.append(h('div', { class: 'tp' }, surface,
    h('div', { class: 'tp-buttons' }, hold('Left', 'left'), hold('Mid', 'middle'), hold('Right', 'right')),
    h('div', { class: 'tp-modes' }, precBtn, fastBtn, dragBtn, tuneBtn), tune));
  client.send({ type: 'tp_config', settings: tp() });
  return () => { clearInterval(tick); if (raf) clearTimeout(raf); if (drag) click('left', 'up'); };
}
