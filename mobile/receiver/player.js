// A small synthesizer so the Media buttons do something real on the receiving page (no audio files needed).
const TRACKS = [{ name: 'Sunrise arpeggio', notes: [261.63, 329.63, 392, 523.25] }, { name: 'Midnight drive', notes: [196, 246.94, 293.66, 392] }, { name: 'Coral reef', notes: [293.66, 369.99, 440, 587.33] }];
export class Player {
  constructor(win) { this.win = win; this.ctx = null; this.gain = null; this.vol = 0.5; this.muted = false; this.playing = false; this.track = 0; this.i = 0; this.timer = null; this.onchange = () => {}; }
  get name() { return TRACKS[this.track].name; }
  get audioAvailable() { return !!(this.win.AudioContext || this.win.webkitAudioContext); }
  get blocked() { return this.playing && this.audioAvailable && (!this.ctx || this.ctx.state === 'suspended'); }
  ensure() {
    if (this.ctx) return true;
    const AC = this.win.AudioContext || this.win.webkitAudioContext; if (!AC) return false;
    this.ctx = new AC(); this.gain = this.ctx.createGain(); this.gain.connect(this.ctx.destination); this.apply(); return true;
  }
  /** call from a click on THIS device: browsers only allow sound after a user gesture on the page */
  enableSound() { if (this.ensure()) this.ctx.resume(); this.onchange(); }
  apply() { if (this.gain) this.gain.gain.value = this.muted ? 0 : this.vol * 0.3; }
  tick() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const n = TRACKS[this.track].notes, f = n[this.i++ % n.length] * (this.i % 8 < 4 ? 1 : 0.5);
    const o = this.ctx.createOscillator(), g = this.ctx.createGain(), t = this.ctx.currentTime;
    o.type = 'triangle'; o.frequency.value = f; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.8, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    o.connect(g); g.connect(this.gain); o.start(t); o.stop(t + 0.4);
  }
  command(cmd, steps = 1) {
    if (cmd === 'play_pause') { this.playing = !this.playing; if (this.playing) { this.ensure(); clearInterval(this.timer); this.timer = setInterval(() => this.tick(), 300); } else clearInterval(this.timer); }
    else if (cmd === 'next') this.track = (this.track + 1) % TRACKS.length;
    else if (cmd === 'prev') this.track = (this.track + TRACKS.length - 1) % TRACKS.length;
    else if (cmd === 'vol_up') this.vol = Math.min(1, this.vol + 0.05 * steps);
    else if (cmd === 'vol_down') this.vol = Math.max(0, this.vol - 0.05 * steps);
    else if (cmd === 'mute') this.muted = !this.muted;
    this.apply(); this.onchange();
    return { ok: true };
  }
  destroy() { clearInterval(this.timer); try { this.ctx && this.ctx.close(); } catch { /* noop */ } }
}
