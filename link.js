// Bluetooth link to the ship. The contract is README §5b: keep the numbers and formats in step with firmware/galileo.
const uuid = n => `4583000${n}-6ec4-46e7-9b25-faff33905c09`;
const SERVICE = uuid(1);
export const PROTOCOL = 2;                               // the newest protocol this page knows
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
// read(view) → value, or undefined when the value is too short to make sense.
const byte = (max, min = 0) => ({ read: v => v.byteLength >= 1 ? clamp(v.getUint8(0), min, max) : undefined, write: x => Uint8Array.of(x) });
const CHARS = {
  power: { id: uuid(2), ...byte(1) }, white: { id: uuid(3), ...byte(100) }, blue: { id: uuid(4), ...byte(100) }, mode: { id: uuid(5), ...byte(255) },
  levels: { id: uuid(6), read: v => v.byteLength >= 2 ? [v.getUint8(0) / 255, v.getUint8(1) / 255] : undefined },
  autoOff: { id: uuid(7), read: v => v.byteLength >= 2 ? clamp(v.getUint16(0, true), 1, 1440) : undefined, write: x => Uint8Array.of(x & 255, x >> 8) },
  battery: { id: uuid(8), read: v => { if (v.byteLength < 2) return; const f = v.getUint8(1), p = v.getUint8(0); return { percent: p === 255 ? null : Math.min(p, 100), charging: !!(f & 1), usb: !!(f & 2), low: !!(f & 4), mv: v.byteLength >= 4 ? v.getUint16(2, true) : 0 }; } },
  action: { id: uuid(9), read: v => v.byteLength >= 1 ? v.getUint8(0) : undefined, write: x => Uint8Array.of(x), noRead: true },   // tells 1 when a flare starts, 0 when it ends
  info: { id: uuid('a'), read: v => v.byteLength >= 3 ? { protocol: v.getUint8(0), major: v.getUint8(1), minor: v.getUint8(2) } : undefined, still: true },
  left: { id: uuid('b'), read: v => v.byteLength >= 2 ? v.getUint16(0, true) : undefined },   // minutes until auto-off, 0xFFFF while off
};
const NEEDED = ['power', 'white', 'blue'];             // the first test firmware had only these; everything else is optional
const OP_MS = 5000;                                     // one Bluetooth operation; longer means the link is stuck
const wait = ms => new Promise(r => setTimeout(r, ms));
const within = (p, ms) => Promise.race([p, wait(ms).then(() => { throw new DOMException('too slow', 'TimeoutError'); })]);

/** Calls back: phase('choosing' | 'connecting' | 'live' | 'lost' | 'idle', reason), value(key, value), failed(). */
export class Link {
  constructor(on) { this.on = on; this.device = null; this.chars = null; this.values = {}; this.leaving = false; this.attempt = 0; this.pending = new Map(); this.busy = null; this.heard = new Set(); this.queue = Promise.resolve(); this.notifying = new Set(); }
  get live() { return !!this.chars; }
  has(key) { return !!this.chars?.[key]; }
  tells(key) { return this.notifying.has(key); }

  // Bluetooth allows one operation at a time. One that never answers means the link is stuck: drop it, so reconnecting takes over.
  op(fn) {
    const p = this.queue.then(() => within(fn(), OP_MS)).catch(e => {
      if (e.name === 'TimeoutError' && this.chars) { console.warn('Bluetooth operation timed out'); try { this.device.gatt.disconnect(); } catch { /* gone */ } this.dropped(); }
      throw e;
    });
    this.queue = p.catch(() => {}); return p;
  }

  async connect({ choose = false, quick = false } = {}) {
    const mine = ++this.attempt, stale = () => mine !== this.attempt; let chooser = false;
    try {
      if (!this.device || choose) {
        chooser = true; this.on.phase('choosing');
        const d = await navigator.bluetooth.requestDevice({ filters: [{ services: [SERVICE] }] });
        if (stale()) return; chooser = false;
        if (d !== this.device) { d.addEventListener('gattserverdisconnected', () => { if (d === this.device) this.dropped(); }); this.device = d; }
      }
      this.on.phase('connecting'); this.leaving = false; this.queue = Promise.resolve();
      const found = await within(this.open(stale), quick ? 9000 : 20000);
      if (stale() || !found || !this.device.gatt.connected) throw new Error('gone while connecting');
      this.chars = found; this.pending.clear(); this.on.phase('live');
    } catch (e) {
      if (stale()) return; console.warn(e); this.attempt++; this.chars = null;
      if (!chooser) try { this.leaving = true; this.device.gatt.disconnect(); } catch { /* was not connected */ }
      this.on.phase('idle', chooser ? (e.name === 'NotFoundError' ? (/adapter|turned off|unavailable/i.test(e.message) ? 'off' : 'cancelled') : /NotAllowed|Security/.test(e.name) ? 'denied' : 'failed') : 'failed');
    }
  }
  async open(stale) {
    const server = await this.device.gatt.connect(), service = await server.getPrimaryService(SERVICE), found = {};
    // One question for all of them is quickest; fall back to asking one by one.
    let list = []; try { list = await service.getCharacteristics(); } catch { /* asked below */ }
    for (const [key, c] of Object.entries(CHARS)) {
      let ch = list.find(x => x.uuid?.toLowerCase() === c.id);
      if (!ch) try { ch = await service.getCharacteristic(c.id); } catch (e) { if (NEEDED.includes(key) || !server.connected) throw e; continue; } // older firmware
      found[key] = ch; if (stale()) return;
    }
    // Listen first, then read, so no change can slip in between. A part that fails is left out, unless the page can't work without it.
    this.notifying = new Set(); this.values = {};
    for (const [key, ch] of Object.entries(found)) {
      if (CHARS[key].still || ch.properties?.notify === false) continue;
      try { ch.addEventListener('characteristicvaluechanged', this.listeners[key] ??= e => this.told(key, e.target.value)); await ch.startNotifications(); this.notifying.add(key); }
      catch (e) { if (NEEDED.includes(key) || !server.connected) throw e; console.warn(key, e); if (key === 'levels') delete found[key]; }
      if (stale()) return;
    }
    for (const key of Object.keys(found)) {
      if (CHARS[key].noRead) continue;
      try { const v = CHARS[key].read(await found[key].readValue()); if (v === undefined) throw new RangeError('too short'); this.values[key] = v; this.on.value(key, v); }
      catch (e) { if (NEEDED.includes(key) || !server.connected) throw e; console.warn(key, e); delete found[key]; this.notifying.delete(key); }
      if (stale()) return;
    }
    return found;
  }
  listeners = {};
  async readAll(from = this.chars) {
    for (const key of Object.keys(CHARS)) if (from[key] && !CHARS[key].noRead) await this.reread(key, from);
  }
  async reread(key, from = this.chars) {
    const v = CHARS[key].read(await this.op(() => from[key].readValue()));
    if (v === undefined || this.pending.has(key)) return;
    this.values[key] = v; this.on.value(key, v);
  }
  // News about a control that is on its way to the ship is usually the ship repeating an older value (it confirms 400 ms after
  // the last write). Applying it would pull the slider back, so it is only noted, and the value is read again after the write.
  told(key, view) {
    const v = CHARS[key].read(view); if (v === undefined) return;
    if (this.pending.has(key) || this.busy === key) { this.heard.add(key); return; }
    this.values[key] = v; this.on.value(key, v);
  }

  // Only the newest value per control is kept, so a dragged slider can't build a backlog.
  async send(key, value) {
    if (!this.has(key)) return; if (key !== 'action') this.values[key] = value;
    this.pending.set(key, value); if (this.busy) return;
    const chars = this.chars;
    try {
      while (this.pending.size && this.chars === chars) {
        const [k, v] = this.pending.entries().next().value; this.pending.delete(k); this.busy = k; this.heard.delete(k);
        const c = chars[k], data = CHARS[k].write(v);
        await this.op(() => c.writeValueWithResponse ? c.writeValueWithResponse(data) : c.writeValue(data));
        if (this.heard.has(k) && !this.pending.has(k) && !CHARS[k].noRead) await this.reread(k, chars);   // the ship's own word, once
        this.heard.delete(k);
      }
      this.busy = null;
    } catch (e) {
      console.warn(e); this.pending.clear(); this.busy = null; this.heard.clear();
      if (this.chars === chars) { this.on.failed(); try { await this.readAll(chars); } catch { if (this.chars === chars) { this.device.gatt.disconnect(); this.dropped(); } } }
    }
  }

  async refresh() { const c = this.chars; if (!c) return; if (!this.device.gatt.connected) return this.dropped(); try { await this.readAll(c); } catch { if (this.chars === c) { this.device.gatt.disconnect(); this.dropped(); } } }
  // Some browsers don't report a disconnect they were asked for: don't wait for it.
  leave() { this.leaving = true; try { if (this.device?.gatt.connected) this.device.gatt.disconnect(); } catch { /* gone */ } this.dropped(); }
  dropped() {
    const was = this.chars; this.chars = null; this.pending.clear(); this.busy = null; this.heard.clear(); if (!was) return;
    this.on.phase(this.leaving ? 'idle' : 'lost', this.leaving ? 'left' : this.values.power ? 'lost' : 'asleep');
  }
}
