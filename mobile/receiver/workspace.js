// The controllable "remote screen" shown on a RECEIVING device: notes box, click targets, scroll list, media player, slides.
import { h } from '../components/ui.js';
import { icon } from '../components/icons.js';
import { ReceiverEngine } from './engine.js';
import { Player } from './player.js';

const SLIDES = [['NOVA', 'Your Phone. Your Controls.'], ['Receive', 'This screen is being controlled'], ['Transmit', 'Tap, swipe and type from your phone'], ['Control', 'Cursor · keyboard · media · slides'], ['Thank you', 'Built by Barath']];
const KEYS = { right: 1, pgdn: 1, space: 1, enter: 1, down: 1 };

export function buildWorkspace(win, { send }) {
  const doc = win.document;
  const cursor = h('div', { class: 'vcursor', 'aria-hidden': 'true' }, icon('cursor'));
  const feedBox = h('div', { class: 'keyfeed' }), heldBox = h('span', { class: 'chip' });
  const noteBox = h('div', { class: 'ws-note hidden' });
  doc.body.append(cursor);

  // --- content cards ---
  const notes = h('textarea', { id: 'ws-notes', rows: 6, placeholder: 'Move the cursor onto this box, tap, then type on your phone…' });
  let count = 0;
  const counter = h('button', { class: 'btn primary', id: 'ws-counter', onclick: () => { count++; counter.textContent = `Clicked ${count} time${count === 1 ? '' : 's'}`; } }, 'Clicked 0 times');
  const swatch = h('div', { class: 'ws-swatch', id: 'ws-swatch' });
  const colors = ['#22d3ee', '#a78bfa', '#f472b6', '#fbbf24'].map(c => h('button', { class: 'btn', style: { background: c, color: '#000', borderColor: c }, onclick: () => { swatch.style.background = c; } }, '●'));
  const toggle = h('label', { class: 'switch' }, 'Dark accents', h('input', { type: 'checkbox', id: 'ws-toggle' }));
  const ranger = h('input', { type: 'range', id: 'ws-range', min: 0, max: 100, value: 30 }), rangeVal = h('b', {}, '30');
  ranger.addEventListener('input', () => { rangeVal.textContent = ranger.value; });
  const list = h('div', { class: 'ws-list', id: 'ws-list' }, Array.from({ length: 40 }, (_, i) => h('div', { class: 'item' }, `Scrollable item ${i + 1}`)));

  const player = new Player(win);
  const pTitle = h('b'), pState = h('div', { class: 'small muted' }), pVol = h('div', { class: 'vol' }, h('i')), soundBtn = h('button', { class: 'btn', onclick: () => player.enableSound() }, icon('vol_up'), 'Enable sound');
  const paintPlayer = () => {
    pTitle.textContent = player.name;
    pState.textContent = (player.playing ? '▶ Playing' : '⏸ Paused') + (player.muted ? ' · muted' : '') + (!player.audioAvailable ? ' · (no audio in this browser)' : '');
    pVol.firstChild.style.width = Math.round(player.vol * 100) + '%';
    soundBtn.classList.toggle('hidden', !player.blocked);
  };
  player.onchange = paintPlayer; paintPlayer();

  const slides = { i: 0, show: false, blank: null };
  const slideTitle = h('h2'), slideSub = h('p'), slideNo = h('div', { class: 'small muted' });
  const stage = h('div', { class: 'slide' }, slideTitle, slideSub);
  const overlay = h('div', { class: 'slideshow hidden' });
  const paintSlides = () => {
    const [t, s] = SLIDES[slides.i];
    slideTitle.textContent = t; slideSub.textContent = s; slideNo.textContent = `Slide ${slides.i + 1} of ${SLIDES.length}` + (slides.show ? ' · slideshow (Esc to exit)' : '');
    overlay.classList.toggle('hidden', !slides.show);
    overlay.replaceChildren(slides.blank ? h('div', { class: 'blank ' + slides.blank }) : h('div', { class: 'slide big' }, h('h2', {}, t), h('p', {}, s)));
  };
  const go = d => { slides.i = Math.max(0, Math.min(SLIDES.length - 1, slides.i + d)); paintSlides(); };
  const slideApi = {
    handleKey(key, m) {
      if (!slides.show) { if (key === 'f5') { slides.show = true; slides.blank = null; if (m.shift) { /* from current */ } else slides.i = 0; paintSlides(); return true; } return false; }
      if (key === 'esc') { slides.show = false; slides.blank = null; paintSlides(); return true; }
      if (KEYS[key]) go(1); else if (key === 'left' || key === 'pgup' || key === 'up' || key === 'backspace') go(-1);
      else if (key === 'b') slides.blank = slides.blank === 'black' ? null : 'black'; else if (key === 'w') slides.blank = slides.blank === 'white' ? null : 'white';
      else if (key === 'home') slides.i = 0; else if (key === 'end') slides.i = SLIDES.length - 1; else return false;
      paintSlides(); return true;
    },
  };
  paintSlides();

  const card = (title, ...kids) => h('div', { class: 'card' }, h('h3', {}, title), ...kids);
  const scroller = h('div', { class: 'ws-main' },
    card('Notes — click here, then type', notes),
    card('Click targets', h('div', { class: 'row' }, counter, ...colors, swatch), toggle, h('div', { class: 'field' }, h('label', {}, 'Slider ', rangeVal), ranger)),
    card('Scroll me', list),
    card('Media', pTitle, pState, pVol, h('div', { class: 'row', style: { marginTop: '8px' } }, soundBtn)),
    card('Slides', stage, slideNo, h('div', { class: 'row', style: { marginTop: '8px' } },
      h('button', { class: 'btn', onclick: () => go(-1) }, icon('arrow_left'), 'Prev'), h('button', { class: 'btn', onclick: () => go(1) }, 'Next', icon('arrow_right')),
      h('button', { class: 'btn primary', onclick: () => { slides.show = true; slides.i = 0; paintSlides(); } }, icon('play'), 'Slideshow (F5)'))));
  const el = h('div', { class: 'ws' }, scroller, h('div', { class: 'ws-foot' }, heldBox, feedBox), noteBox, overlay);

  let noteTimer = null;
  const engine = new ReceiverEngine(win, {
    send, scroller, slides: slideApi,
    cursor: (x, y) => { cursor.style.transform = `translate(${x}px, ${y}px)`; },
    ripple: (x, y, b) => { const r = h('div', { class: 'ripple ' + b, style: { left: x + 'px', top: y + 'px' } }); doc.body.append(r); setTimeout(() => r.remove(), 500); },
    feed: text => { const c = h('span', { class: 'chip acc' }, text); feedBox.append(c); while (feedBox.children.length > 6) feedBox.firstChild.remove(); setTimeout(() => c.remove(), 4000); },
    held: keys => { heldBox.textContent = keys.length ? 'Held: ' + keys.join(' + ') : ''; },
    notify: msg => { noteBox.textContent = msg; noteBox.classList.remove('hidden'); clearTimeout(noteTimer); noteTimer = setTimeout(() => noteBox.classList.add('hidden'), 3000); },
    media: (cmd, steps) => player.command(cmd, steps),
  });
  return { el, engine, destroy() { engine.releaseAll(); player.destroy(); cursor.remove(); }, setPaused(p) { engine.paused = p; if (p) engine.releaseAll(); } };
}
