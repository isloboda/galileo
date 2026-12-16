// What the battery is doing, worked out from what the ship reports: there is no current sensor on board (README §5c).
import { MODES, modeLevels } from './effects.js';

const LED_OHM = 150, LED_V = 2.95;                       // gives the measured 14 mA for both lights at 4.0 V
const SHIP_MA = .5;                                      // electronics with Bluetooth on: estimate, 0.1–1 mA
const CHARGE_MA = 100, CHARGE_LIFT_MV = 30;              // set by the firmware; the cell read 3.97 V at rest, 4.00 V charging
const LABEL_MAH = 700, USABLE_MAH = 550;                 // the label, and what we count on down to the 3.4 V cutoff (estimate)
const TAPER_H = .5;                                      // the last stretch, where the charger slows down (estimate)
// Millivolts at each percent: the table in firmware/galileo/battery.h.
const CURVE = [[3400, 0], [3610, 5], [3690, 10], [3710, 15], [3730, 20], [3750, 25], [3770, 30], [3790, 35], [3800, 40], [3820, 45], [3840, 50],
  [3850, 55], [3870, 60], [3910, 65], [3950, 70], [3980, 75], [4020, 80], [4080, 85], [4110, 90], [4150, 95], [4190, 100]];
const along = (x, from, to) => {
  if (x <= CURVE[0][from]) return CURVE[0][to];
  for (let i = 1; i < CURVE.length; i++) { const a = CURVE[i - 1], b = CURVE[i]; if (x < b[from]) return a[to] + (x - a[from]) * (b[to] - a[to]) / (b[from] - a[from]); }
  return CURVE.at(-1)[to];
};
const percentAt = mv => along(mv, 0, 1), mvAt = percent => along(percent, 1, 0);

// Brightness is perceived; the current follows the real duty, gamma 2.2. Each mode's average over a minute at full brightness:
const SHARE = MODES.map((_, mode) => {
  let w = 0, b = 0; const N = 1200;
  for (let i = 0; i < N; i++) { const l = modeLevels(mode, 1, 1, i / 20); w += l[0] ** 2.2 / N; b += l[1] ** 2.2 / N; }
  return [w, b];
});

/** Average draw in mA at these settings with the lights on. mode: 0–3. */
export function draw({ white, blue, mode }, mv) {
  const [w, b] = SHARE[mode] ?? SHARE[0], led = Math.max(0, (mv / 1000 - LED_V) / LED_OHM * 1000);
  return SHIP_MA + led * (w * (white / 100) ** 2.2 + b * (blue / 100) ** 2.2);
}
export const idle = SHIP_MA;

/** Hours of light from this charge down to the cutoff. The lights draw less as the voltage falls. */
export function lightHours(set, battery) {
  const p = battery.charging && battery.mv ? percentAt(battery.mv - CHARGE_LIFT_MV) : battery.percent;
  let h = 0; const N = 40;
  for (let i = 0; i < N; i++) h += USABLE_MAH * p / 100 / N / draw(set, mvAt(p * (i + .5) / N));
  return h;
}

/** Hours until full, or null when it isn't charging. ma: what the ship takes meanwhile. */
export function chargeHours(battery, ma) {
  if (!battery.charging) return null;
  const p = battery.mv ? percentAt(battery.mv - CHARGE_LIFT_MV) : battery.percent;
  return LABEL_MAH * (100 - p) / 100 / (CHARGE_MA - ma) + TAPER_H;
}

/** Rounded the way an estimate should read. */
export function about(h) {
  if (h < 1) return 'under an hour';
  if (h < 5) { const half = Math.round(h * 2) / 2; return `about ${Math.floor(half)}${half % 1 ? '½' : ''} hour${half === 1 ? '' : 's'}`; }
  if (h < 48) return `about ${Math.round(h)} hours`;
  if (h < 168) return `about ${Math.round(h / 24)} days`;
  return 'over a week';
}
