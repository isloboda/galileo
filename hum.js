// The engine hum: a few low, slightly detuned tones and some filtered noise. Level follows the engine light.
export class Hum {
  ctx = null; on = false;
  async start() {
    this.on = true;
    if (!this.ctx) {
      const c = this.ctx = new (window.AudioContext || window.webkitAudioContext)(), out = c.createGain(), low = c.createBiquadFilter(); out.gain.value = 0;
      low.type = 'lowpass'; low.frequency.value = 300; low.Q.value = .8; low.connect(out); out.connect(c.destination);
      const tones = [[58, 'sawtooth', .16], [58.4, 'sawtooth', .16], [116.6, 'triangle', .30], [175.2, 'triangle', .16], [233.5, 'sine', .12]].map(([f, type, g]) => { const o = c.createOscillator(), a = c.createGain(); o.type = type; o.frequency.value = f; a.gain.value = g; o.connect(a).connect(low); o.start(); return [o, f]; });
      const n = c.createBufferSource(), b = c.createBuffer(1, c.sampleRate * 3, c.sampleRate), d = b.getChannelData(0); let p = 0; for (let i = 0; i < d.length; i++) d[i] = p = p * .985 + (Math.random() * 2 - 1) * .12;
      for (let i = 0; i < 4000; i++) d[i] = d[i] * (i / 4000) + d[d.length - 4000 + i] * (1 - i / 4000); // no click at the loop
      n.buffer = b; n.loop = true; n.loopEnd = 3 - 4000 / c.sampleRate; const ng = c.createGain(); ng.gain.value = .55; n.connect(ng).connect(low); n.start();
      Object.assign(this, { out, low, tones });
    }
    await this.ctx.resume();
  }
  stop() { this.on = false; if (this.ctx) { this.out.gain.setTargetAtTime(0, this.ctx.currentTime, .12); setTimeout(() => { if (!this.on) this.ctx.suspend(); }, 700); } }
  hush(hidden) { if (this.ctx && this.on) hidden ? this.ctx.suspend() : this.ctx.resume(); }
  level(blue, boost) {
    if (!this.on || !this.ctx) return; const t = this.ctx.currentTime;
    this.out.gain.setTargetAtTime(.30 * blue ** 1.5 * (1 + boost * .5), t, .06); this.low.frequency.setTargetAtTime(140 + 420 * blue * blue + 1100 * boost, t, .08);
    for (const [o, f] of this.tones) o.frequency.setTargetAtTime(f * (1 + .05 * blue + .55 * boost), t, .18);
  }
}
