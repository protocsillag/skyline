import { clamp, lerp, rng } from './util.js';

/* Everything you hear is synthesised: no recordings. */
const RATE = 44100, ENGINE = [[1400, 1.25, .5], [3400, 1.0, .45], [6400, .78, .4]]; // rpm, darkness, roughness
export class Sound {
  constructor() { this.on = true; this.radio = true; this.ready = false; }
  /** Work out the engine loops ahead of time, so that starting to drive does not stall. */
  prepare(only) {
    const raw = this.raw ||= {}, r = rng(8), n = RATE; if (!raw.noise) { const d = raw.noise = new Float32Array(n * 2); for (let i = 0; i < d.length; i++) d[i] = r() * 2 - 1; }
    for (const [rpm, bright, rough] of ENGINE) { if (raw[rpm] || (only && only !== rpm)) continue; const d = new Float32Array(n), f0 = rpm / 120; let mx = 0, lp = 0;
      for (let h = 1; h * f0 < 5200; h++) { const a = (h % 6 === 0 ? 1 : h % 3 === 0 ? .42 : .10 + r() * .12) * Math.pow(h / 6 + .35, -bright), w = 2 * Math.PI * Math.round(h * f0) / n, p = r() * 6.28, k = 2 * Math.cos(w); let y1 = Math.sin(p - w), y2 = Math.sin(p - 2 * w); for (let i = 0; i < n; i++) { const y = k * y1 - y2; y2 = y1; y1 = y; d[i] += a * y; } }
      for (let i = 0; i < n; i++) { const ph = (i * f0 * 6 / n) % 1; lp += ((r() * 2 - 1) - lp) * .35; d[i] = Math.tanh(d[i] * .55 + lp * rough * Math.exp(-ph * 4)); mx = Math.max(mx, Math.abs(d[i])); } for (let i = 0; i < 200; i++) { const t = i / 200; d[n - 200 + i] = lerp(d[n - 200 + i], d[0], t * t); } for (let i = 0; i < n; i++) d[i] /= mx; raw[rpm] = d; }
  }
  start() {
    if (this.ready) { this.c.resume?.(); return; } const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return; const c = this.c = new AC(); c.resume?.(); this.ready = true;
    const mk = (type, o = {}) => Object.assign(type, o), gain = (v, to) => { const g = c.createGain(); g.gain.value = v; g.connect(to); return g; };
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 5; this.master = gain(this.on ? .8 : 0, comp); comp.connect(c.destination);
    const buf = a => { const b = c.createBuffer(1, a.length, RATE); b.copyToChannel(a, 0); return b; }; this.prepare(); const noise = this.noise = buf(this.raw.noise);
    const loop = (buf, to, rate = 1) => { const s = c.createBufferSource(); s.buffer = buf; s.loop = true; s.playbackRate.value = rate; s.connect(to); s.start(); return s; };
    const filt = (t, f, q, to) => { const b = c.createBiquadFilter(); b.type = t; b.frequency.value = f; b.Q.value = q; b.connect(to); return b; };
    this.eGain = gain(0, this.master); const pk = filt('peaking', 420, .9, this.eGain); pk.gain.value = 5; this.eLP = filt('lowpass', 900, .6, pk); this.E = ENGINE.map(([rpm]) => { const g = gain(0, this.eLP); return { rpm, g, s: loop(buf(this.raw[rpm]), g) }; });
    this.tG = gain(0, this.master); this.tF = filt('bandpass', 5000, 14, this.tG); loop(noise, this.tF); this.tO = c.createOscillator(); this.tO.type = 'sine'; this.tOG = gain(0, this.master); this.tO.connect(this.tOG); this.tO.start();
    this.sG = gain(0, this.master); this.sF = filt('bandpass', 950, 5, this.sG); this.sF2 = filt('bandpass', 1500, 7, this.sG); loop(noise, this.sF); loop(noise, this.sF2, 1.13);
    this.wG = gain(0, this.master); loop(noise, filt('lowpass', 700, .4, this.wG), .8); this.rG = gain(0, this.master); loop(noise, filt('highpass', 2600, .3, this.rG), .9); this.wetG = gain(0, this.master); loop(noise, filt('bandpass', 3400, .5, this.wetG), 1.1);
    const city = gain(.05, this.master); loop(noise, filt('lowpass', 210, .6, city), .5);
    this.mus = gain(this.radio ? .26 : 0, this.master); this.next = c.currentTime + .4; this.beat = 0;
  }
  burst(dur, vol, type, f0, f1, q = 1) { if (!this.ready) return; const c = this.c, t = c.currentTime, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(); s.buffer = this.noise; s.loop = true; f.type = type; f.Q.value = q; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.0008, t + dur); s.connect(f).connect(g).connect(this.master); s.start(t, Math.random()); s.stop(t + dur); }
  tone(f, dur, vol, type = 'sine', to = this.master, t = this.c?.currentTime, slide = 0) { if (!this.ready) return; const c = this.c, o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(f, t); if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + .008); g.gain.exponentialRampToValueAtTime(.0008, t + dur); o.connect(g).connect(to); o.start(t); o.stop(t + dur + .02); }
  hit(v, kind) { const k = clamp(v / 14, .05, 1); if (kind === 'cone' || kind === 'asign' || kind === 'lantern') { this.burst(.12, .25, 'bandpass', 900, 300, 1.2); this.tone(260, .1, .15, 'triangle'); return; } this.burst(.16 + k * .5, .35 + k * .8, 'lowpass', 2600, 160, .7); this.tone(95, .25, .5 * k, 'sine', this.master, this.c?.currentTime, 38); if (kind !== 'land') { this.burst(.35, .3 * k, 'bandpass', 3800, 1500, 4); for (const f of [523, 811, 1370]) this.tone(f * (1 + Math.random() * .1), .25, .05 * k, 'triangle'); } }
  glass(k) { if (!this.ready) return; const t = this.c.currentTime; for (let i = 0; i < 9; i++) this.tone(2200 + Math.random() * 4200, .12 + Math.random() * .25, .05 + .06 * Math.min(1, k), 'triangle', this.master, t + Math.random() * .22); this.burst(.3, .28, 'highpass', 5200, 3000, .7); }
  boom() { this.burst(1.5, 1.3, 'lowpass', 900, 50, .6); this.tone(70, 1.1, .8, 'sine', this.master, this.c?.currentTime, 24); this.glass(1); }
  chime(up = 1) { if (!this.ready) return; const t = this.c.currentTime; [659, 880, 1319].forEach((f, i) => this.tone(f * up, .5, .16, 'triangle', this.master, t + i * .07)); }
  beep(hi) { this.tone(hi ? 1040 : 520, hi ? .7 : .22, .22, 'square'); }
  horn(on) { if (!this.ready) return; if (on && !this.h) { this.h = [415, 523].map(f => { const o = this.c.createOscillator(), g = this.c.createGain(); o.type = 'sawtooth'; o.frequency.value = f; g.gain.value = .11; o.connect(g).connect(this.master); o.start(); return o; }); } else if (!on && this.h) { this.h.forEach(o => o.stop()); this.h = null; } }
  setOn(v) { this.on = v; if (this.ready) this.master.gain.setTargetAtTime(v ? .8 : 0, this.c.currentTime, .05); }
  setRadio(v) { this.radio = v; if (this.ready) this.mus.gain.setTargetAtTime(v ? .26 : 0, this.c.currentTime, .2); }
  update(P, rain, inside, live) {
    if (!this.ready) return; const c = this.c, t = c.currentTime, set = (p, v, k = .04) => p.setTargetAtTime(v, t, k), rpm = P.rpm, th = P.thr, sp = P.speed, L = live ? 1 : .35;
    for (const [i, e] of this.E.entries()) { const w = i === 0 ? clamp(1 - (rpm - 1500) / 1400, 0, 1) : i === 1 ? clamp((rpm - 1400) / 1200, 0, 1) * clamp(1 - (rpm - 4300) / 1600, 0, 1) : clamp((rpm - 4100) / 1700, 0, 1); set(e.g.gain, w, .03); e.s.playbackRate.setTargetAtTime(rpm / e.rpm, t, .018); }
    set(this.eLP.frequency, (380 + rpm * .22 + th * (900 + rpm * .55)) * (inside ? .6 : 1)); set(this.eGain.gain, (.13 + th * .20 + rpm / 8000 * .07) * L);
    set(this.tF.frequency, 3500 + P.boost * 5200); set(this.tG.gain, P.boost * .16 * L); set(this.tO.frequency, 3000 + P.boost * 6200); set(this.tOG.gain, P.boost * P.boost * .010 * L); if (P.bov) { P.bov = 0; this.burst(.32, .22, 'bandpass', 4200, 1100, 1.6); }
    const wet = rain; set(this.sG.gain, P.slip * clamp(sp / 8, 0, 1) * (wet ? .22 : .62) * L); set(this.sF.frequency, 760 + sp * 9); set(this.sF2.frequency, 1300 + sp * 14); set(this.wG.gain, clamp(sp / 75, 0, 1) ** 1.6 * .5 * L); set(this.rG.gain, rain * .035); set(this.wetG.gain, clamp(sp / 40, 0, 1) * .07 * L);
    if (this.radio && this.on) this.music(); else this.next = t + .2;
  }
  /* A slow city-pop loop: electric piano, bass, brushed drums. */
  music() {
    const c = this.c, m = this.mus, sp = 60 / 102 / 4, hz = n => 440 * 2 ** ((n - 69) / 12), CH = [[53, [64, 67, 72, 76]], [55, [65, 69, 71, 74]], [52, [62, 67, 71, 74]], [57, [64, 67, 72, 79]], [50, [65, 69, 72, 76]], [55, [65, 69, 71, 77]], [48, [64, 67, 71, 74]], [57, [61, 67, 70, 76]]], ld = [76, 0, 79, 0, 0, 74, 0, 72, 0, 0, 71, 0, 72, 0, 0, 0];
    if (this.next < c.currentTime - .5) this.next = c.currentTime + .1;
    while (this.next < c.currentTime + .25) { const b = this.beat++, s = b % 16, bar = (b >> 4) % 8, [root, ch] = CH[bar], t = this.next + (s % 2 ? sp * .16 : 0); if (s === 0 || s === 6 || s === 11) ch.forEach((n, i) => { this.tone(hz(n), .9, .055, 'sine', m, t + i * .006); this.tone(hz(n) * 2, .25, .02, 'triangle', m, t + i * .006); }); if ([0, 3, 6, 8, 11, 14].includes(s)) this.tone(hz(root - 12 + (s === 6 || s === 14 ? 12 : s === 11 ? 7 : 0)), .26, .26, 'triangle', m, t); if (s === 0 || s === 8 || s === 10) this.tone(120, .16, .42, 'sine', m, t, 42); if (s === 4 || s === 12) this.nz(t, .15, .20, 1800); if (s % 2 === 0) this.nz(t, .04, .07, 8000); if ((b >> 7) % 2 && ld[s] && bar % 2 === 0) this.tone(hz(ld[(s + bar) % 16] || ld[s]), .5, .05, 'triangle', m, t); this.next += sp; }
  }
  nz(t, d, v, f) { const c = this.c, s = c.createBufferSource(), g = c.createGain(), h = c.createBiquadFilter(); h.type = 'highpass'; h.frequency.value = f; s.buffer = this.noise; g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(.0008, t + d); s.connect(h).connect(g).connect(this.mus); s.start(t, Math.random()); s.stop(t + d); }
}
