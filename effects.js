// Light effects, the same formulas as the firmware (README §5b): the preview runs on them.
// All levels are perceived brightness, 0–1; gamma is applied last, where the light is drawn.

export const MODES = ['Steady', 'Breathing', 'Impulse', 'Night'];
export const FLARE_S = 9.5;
// Start-up and shut-down times, from firmware/galileo: front first, then the engine; reverse order to stop.
const START = { white: .8, blueAt: .6, blue: 1.5 }, STOP = { blue: .8, whiteAt: .5, white: .7 };

export const clamp01 = x => Math.min(1, Math.max(0, x));
const smooth = x => { x = clamp01(x); return x * x * (3 - 2 * x); };
const mix = (a, b, k) => a + (b - a) * k;

// Smooth noise, −1…1: random values at whole steps, eased in between.
const hash = n => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return (s - Math.floor(s)) * 2 - 1; };
const noise = x => { const i = Math.floor(x); return mix(hash(i), hash(i + 1), smooth(x - i)); };

/** What a mode asks for. W, B: the two settings 0–1; t: seconds. */
export function modeLevels(mode, W, B, t) {
  if (mode === 1) return [W, B * (.30 + .70 * (.5 + .5 * Math.cos(2 * Math.PI * t / 4)))];
  if (mode === 2) return [W, B * (.80 + .20 * (.7 * noise(t * 3) + .3 * noise(t * 9 + 50)))];
  if (mode === 3) return [.20 * W, 0];
  return [W, B];
}

/** The distress flare over the running mode (w, b). t: seconds since it began. */
export function flareLevels(t, W, w, b) {
  const low = .35 * W, sputter = s => mix(.10, .60, clamp01(.5 + .75 * noise(s * 7) + .35 * noise(s * 17 + 9)));
  const white = t < 1.2 ? mix(w, low, smooth(t / 1.2)) : t < 8 ? low : mix(low, w, smooth((t - 8) / 1.5));
  let blue;
  if (t < 1.2) blue = mix(b, .25, smooth(t / 1.2));
  else if (t < 3.2) blue = mix(.25, sputter(t), smooth((t - 1.2) / .15));
  else if (t < 3.6) blue = mix(sputter(3.2), 1, smooth((t - 3.2) / .4));
  else if (t < 5) blue = 1 - .05 * (.5 + .5 * noise(t * 14));
  else if (t < 8) blue = mix(1, .10, smooth((t - 5) / 3));
  else blue = mix(.10, b, smooth((t - 8) / 1.5));
  return [white, blue];
}

/** How far the stars stretch during the flare, 0–1. */
export const flareBoost = t => t < 3.1 || t > 8 ? 0 : t < 3.6 ? smooth((t - 3.1) / .5) : t < 5 ? 1 : 1 - smooth((t - 5) / 2.4);

/** A stand-in ship for the preview. */
export class Preview {
  constructor(set) { Object.assign(this, { set, W: set.white / 100, B: set.blue / 100, phase: 'off', t0: 0, mode0: 0, flare0: 0, out: [0, 0], from: [0, 0], last: 0 }); }
  power(on, now) { if (on === (this.phase === 'start' || this.phase === 'on')) return; this.phase = on ? 'start' : 'stop'; this.t0 = now; this.from = this.out; this.flare0 = 0; }
  mode(now) { this.mode0 = now; }                                     // a breath starts at its peak
  flare(now) { if (this.phase === 'on' || this.phase === 'start') { this.flare0 = now; return true; } return false; }
  at(now) {
    const { set } = this, dt = Math.min(1, (now - this.last) / 1000), k = 1 - Math.exp(-dt * 8.3); this.last = now; // brightness changes ease over ~0.3 s
    this.W += (set.white / 100 - this.W) * k; this.B += (set.blue / 100 - this.B) * k;
    if (Math.abs(set.white / 100 - this.W) < .002) this.W = set.white / 100; if (Math.abs(set.blue / 100 - this.B) < .002) this.B = set.blue / 100;
    const t = (now - this.t0) / 1000; let w = 0, b = 0, moving = true;
    if (this.phase === 'start' && t >= START.blueAt + START.blue) { this.phase = 'on'; this.mode0 = now; }
    if (this.phase === 'start' || this.phase === 'on') {
      [w, b] = modeLevels(set.mode, this.W, this.B, this.phase === 'start' ? 0 : (now - this.mode0) / 1000);
      if (this.phase === 'start') { w *= smooth(t / START.white); b *= smooth((t - START.blueAt) / START.blue); }
      else moving = set.mode === 1 || set.mode === 2 || this.W !== set.white / 100 || this.B !== set.blue / 100;
      if (this.flare0) { const f = (now - this.flare0) / 1000; if (f >= FLARE_S) this.flare0 = 0; else { [w, b] = flareLevels(f, this.W, w, b); moving = true; } }
    } else if (this.phase === 'stop') {
      b = this.from[1] * (1 - smooth(t / STOP.blue)); w = this.from[0] * (1 - smooth((t - STOP.whiteAt) / STOP.white));
      if (t >= STOP.whiteAt + STOP.white) this.phase = 'off';
    } else moving = false;
    this.out = [w, b];
    return { white: w, blue: b, moving };
  }
}

/** Live levels arrive 20 times a second and only when they change: glide from one to the next over the usual gap. */
export class Glide {
  from = [0, 0]; to = [0, 0]; t0 = 0; gap = 50; last = 0;
  push(w, b, now) {
    const c = this.at(now), gap = now - this.last; this.last = now;
    if (gap < 250) this.gap += (Math.min(120, Math.max(35, gap)) - this.gap) * .2;
    this.from = [c.white, c.blue]; this.to = [w, b]; this.t0 = now;
  }
  at(now) { const k = clamp01((now - this.t0) / this.gap); return { white: mix(this.from[0], this.to[0], k), blue: mix(this.from[1], this.to[1], k), moving: k < 1 }; }
}
