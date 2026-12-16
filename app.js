import { Preview, Glide, MODES, FLARE_S, flareBoost, clamp01 } from './effects.js';
import { Link, PROTOCOL } from './link.js';
import { Hum } from './hum.js';
import { draw, idle, lightHours, chargeHours, about } from './power.js';

const $ = id => document.getElementById(id), body = document.body;
const settings = { power: 1, white: 100, blue: 80, mode: 0, autoOff: 240 };   // what the controls show
const NAMES = { white: 'Cabin', blue: 'Engine' };
const ALL = ['mode', 'levels', 'autoOff', 'battery', 'action', 'info', 'left'];
let phase = 'preview';                                                        // preview, busy (choosing or connecting), live, lost
let caps = new Set(ALL), battery = null, info = null, left = null, view = null;
const preview = new Preview(settings), glide = new Glide(), hum = new Hum();
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const vibrate = ms => { try { navigator.vibrate?.(ms); } catch { /* not allowed */ } };

// ---- what the light is doing now --------------------------------------------------------------------------------------
let flareAt = 0, fade = 1, fadeT = 0;
const meters = { white: document.querySelector('[data-light=white] .meter i'), blue: document.querySelector('[data-light=blue] .meter i') }, drawn = { white: -1, blue: -1 };
const real = () => phase === 'live' && caps.has('levels');
function levels(now) {
  const l = real() ? glide.at(now) : preview.at(now);
  if (real() && !link.tells('action')) watchForFlare(l, now);         // older firmware doesn't say when a flare starts
  // With no ship and no preview there is nothing to show: the lights fade out.
  const want = phase === 'lost' ? 0 : 1, dt = Math.min(.1, (now - fadeT) / 1000); fadeT = now;
  if (fade !== want) { fade = want > fade ? want : Math.max(want, fade - dt * 1.6); l.moving = true; }
  l.white *= fade; l.blue *= fade;
  const t = flareAt ? (now - flareAt) / 1000 : 0; if (flareAt && t >= FLARE_S) endFlare();
  l.boost = flareAt ? flareBoost(t) * clamp01(l.blue * 1.2) : 0; if (flareAt) l.moving = true;
  for (const k of ['white', 'blue']) if (Math.abs(l[k] - drawn[k]) > .002 || (l[k] === 0) !== (drawn[k] === 0)) { meters[k].style.transform = `scaleX(${l[k].toFixed(3)})`; drawn[k] = l[k]; }
  hum.level(l.blue, l.boost);
  return l;
}
// Without the 3D view the meters still need a clock.
let plainTimer = 0;
function nudge() {
  if (view && !view.lost) return view.wake(); if (plainTimer || document.hidden) return;
  plainTimer = setTimeout(() => { plainTimer = 0; if (levels(performance.now()).moving) nudge(); }, 33);
}

// ---- controls ------------------------------------------------------------------------------------------------------------
function show() {
  const on = !!settings.power, ready = phase === 'preview' || phase === 'live';
  body.dataset.phase = phase;
  $('controls').disabled = !ready;
  $('power').classList.toggle('on', on); $('power').querySelector('span').textContent = on ? 'Turn off' : 'Turn on';
  for (const k of ['white', 'blue']) { const i = $(k), v = settings[k], box = i.closest('.light'); if (+i.value !== v) i.value = v; i.setAttribute('aria-valuetext', `${v} percent`); box.querySelector('.track').style.setProperty('--v', v / 100); box.querySelector('output').textContent = `${v} %`; }
  const modes = caps.has('mode') ? caps.has('info') || phase !== 'live' ? MODES.length : 2 : 1;   // firmware without the info characteristic knows two
  document.querySelectorAll('[data-mode]').forEach((b, i) => { const yes = i === settings.mode; b.setAttribute('aria-checked', String(yes)); b.tabIndex = yes || (settings.mode < 0 && !i) ? 0 : -1; b.disabled = i >= modes && !yes; }); // an unknown mode leaves Steady reachable
  $('flare').disabled = !on || !!flareAt || !caps.has('action');
  $('old').hidden = phase !== 'live' || ALL.every(k => caps.has(k));
  $('legend').textContent = phase === 'live' ? 'Ship controls' : 'Preview controls';
  $('autoRow').hidden = !caps.has('autoOff'); fillAutoOff();
  const b = phase === 'live' ? battery : null, known = b && b.percent !== null;
  $('battery').hidden = !b; $('powerRow').hidden = !b; $('fwRow').hidden = !(phase === 'live' && info); $('leave').hidden = phase !== 'live';
  if (b) {
    $('battery').classList.toggle('low', b.low && !b.charging); $('battery').classList.toggle('charging', b.charging || b.usb);
    $('battery').querySelector('.cell').style.setProperty('--p', `${known ? b.percent : 0}%`); $('percent').textContent = known ? `${b.percent} %` : b.usb ? 'USB' : '?';
    const state = [known ? `${b.percent} %` : 'Level unknown', b.mv ? `${(b.mv / 1000).toFixed(2)} V` : '', b.charging ? 'charging' : b.usb ? 'on USB' : b.low ? 'low, charge it soon' : ''].filter(Boolean).join(', ');
    $('batteryMore').textContent = state; $('battery').setAttribute('aria-label', `Battery: ${state}`);
  }
  showPower(known ? b : null, on);
  if (info) $('firmware').textContent = `${info.major}.${info.minor}`;
  const until = phase === 'live' && left !== null && left !== 0xFFFF && on; $('leftRow').hidden = !until; if (until) $('left').textContent = hours(left);
  mark();
}
function showPower(b, on) {
  const row = (id, text) => { $(id).closest('.row').hidden = !text; if (text) $(id).textContent = text; };
  const set = settings.mode < 0 ? null : settings, mv = b?.mv || 3800, ma = b && set ? on ? draw(set, mv) : idle : 0;
  row('using', b && set ? ma < 1 ? 'under 1 mA' : `about ${Math.round(ma)} mA` : '');
  row('lasts', b && set ? about(lightHours(set, b)) : '');
  row('fullIn', b && b.charging ? about(chargeHours(b, ma)) : '');
  $('powerNote').hidden = !b;
}
const hours = m => m < 60 ? `${m} minute${m === 1 ? '' : 's'}` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} hour${m === 60 ? '' : 's'}`;
function fillAutoOff() {
  const s = $('autoOff'), v = settings.autoOff, list = [15, 30, 60, 120, 180, 240, 360, 480, 720, 1440]; if (!list.includes(v)) list.push(v);
  list.sort((a, b) => a - b); const key = list.join(); if (s.dataset.key !== key) { s.dataset.key = key; s.replaceChildren(...list.map(m => new Option(hours(m), m))); }
  s.value = v;
}
function change(key, value) {
  if (settings[key] === value && key !== 'power') return;
  settings[key] = value; const now = performance.now();
  if (phase === 'live') link.send(key, value);
  if (phase === 'preview' || !caps.has('levels')) { if (key === 'power') preview.power(!!value, now); if (key === 'mode') preview.mode(now); }
  if (key === 'power' && !value) { endFlare(); if (phase === 'live') say('Lights off. The ship stays connected while this page is open, and sleeps 2 minutes after it leaves.'); }
  show(); nudge();
}
// Sliders: the whole track works, also on iOS, where the built-in control only follows its small thumb.
for (const k of ['white', 'blue']) {
  const input = $(k), track = input.parentElement; let drag = null;
  const at = e => { const r = track.getBoundingClientRect(); return Math.round(clamp01((e.clientX - r.left - 5) / (r.width - 10)) * 100); };
  const set = v => { pickLight(k, false); lookAt(k); change(k, v); };
  input.addEventListener('input', () => set(+input.value));
  track.addEventListener('pointerdown', e => { if (e.button || $('controls').disabled) return; drag = { x: e.clientX, y: e.clientY, on: e.pointerType === 'mouse' }; if (drag.on) { track.setPointerCapture(e.pointerId); set(at(e)); } });
  track.addEventListener('pointermove', e => { if (!drag) return; if (!drag.on && Math.abs(e.clientX - drag.x) > 5) { drag.on = true; track.setPointerCapture(e.pointerId); } if (drag.on) set(at(e)); });
  track.addEventListener('pointerup', e => { if (drag) set(at(e)); drag = null; });
  track.addEventListener('pointercancel', () => { drag = null; });     // the finger was scrolling the page
  track.addEventListener('pointerdown', () => input.focus({ preventScroll: true, focusVisible: false }));   // the input itself takes no pointer: a scroll that starts on it must not change the light
}
$('power').onclick = () => { vibrate(12); change('power', settings.power ? 0 : 1); };
$('modes').addEventListener('click', e => { const b = e.target.closest('[data-mode]'); if (b && !b.disabled) { vibrate(8); change('mode', +b.dataset.mode); } });
$('modes').addEventListener('keydown', e => {
  const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return; e.preventDefault();
  const on = [...document.querySelectorAll('[data-mode]:not(:disabled)')], b = on[(on.indexOf(document.activeElement) + d + on.length) % on.length]; change('mode', +b.dataset.mode); b.focus();
});
$('autoOff').onchange = e => change('autoOff', +e.target.value);

// ---- flare -----------------------------------------------------------------------------------------------------------------
let back = null;                                                              // where the camera was before an automatic move
$('flare').onclick = () => {
  if (phase === 'live') link.send('action', 1); if (phase === 'preview' || !caps.has('levels')) preview.flare(performance.now());
  startFlare(0);
};
function startFlare(already) {
  flareAt = performance.now() - already * 1000; $('flare').classList.add('going'); hideMark(); show(); vibrate([20, 1200, 10, 80, 10, 120, 10, 60, 10, 900, 220]);
  if (view && !view.touched() && !reduced.matches) { back = view.heading(); view.fly('flare', 2000); flareBack = setTimeout(() => { if (back) view.fly(back, 2200); back = null; }, (7.7 - already) * 1000); }
  else if (view && !view.touched()) { back = view.heading(); cut('flare'); flareBack = setTimeout(() => { if (back) cut(back); back = null; }, (8.6 - already) * 1000); }
  nudge();
}
let flareBack = 0;
function endFlare() { if (!flareAt) return; flareAt = 0; lowSince = 0; $('flare').classList.remove('going'); if (settings.power === 0 || phase === 'lost') { clearTimeout(flareBack); if (back && view) view.fly(back); back = null; } show(); }
// Three presses on the ship start a flare too, but no message says so. Its mark: the cabin light drops to 35 % and stays there.
let lowSince = 0, calmSince = 0;
function watchForFlare(l, now) {
  const W = settings.white / 100, low = settings.power && settings.mode !== 3 && W > .25 && Math.abs(l.white - .35 * W) < .03;
  if (!settings.power || Math.abs(l.white - W) > .02) { if (!low) lowSince = 0; } else calmSince ||= now;
  if (!settings.power) calmSince = 0;
  if (!low || flareAt || !calmSince) { if (!low) lowSince = 0; return; }
  lowSince ||= now; if (now - lowSince > 250) { lowSince = calmSince = 0; setTimeout(() => startFlare(1.4)); }
}
function cut(to) { const c = $('ship'); c.classList.add('cut'); setTimeout(() => { view.fly(to); c.classList.remove('cut'); }, 130); } // reduced motion: change the view, don't fly

// ---- the ship as a control ----------------------------------------------------------------------------------------------------
let picked = null, pickTimer = 0, handAt = -1e9;
function pickLight(k, onShip) {
  picked = k; document.querySelectorAll('.light').forEach(d => d.classList.toggle('picked', d.dataset.light === k));
  if (onShip) { $('tag').hidden = false; $('mark').classList.add('on'); $('tag').querySelector('b').textContent = NAMES[k]; $('tag').setAttribute('aria-label', `${NAMES[k]} brightness`); $(k).focus({ preventScroll: true }); vibrate(8); }
  clearTimeout(pickTimer); pickTimer = setTimeout(hideMark, 7000); mark();
}
function hideMark() { if ($('tag').contains(document.activeElement)) $('ship').focus({ preventScroll: true }); picked = null; $('tag').hidden = true; $('mark').classList.remove('on'); document.querySelectorAll('.light').forEach(d => d.classList.remove('picked')); clearTimeout(pickTimer); }
function mark() {
  if (!view || !picked || $('tag').hidden) return;
  const q = view.area(picked); if (!q) return hideMark();
  const path = $('mark').firstElementChild, box = $('ship').getBoundingClientRect(), tag = $('tag'), w = tag.offsetWidth, xs = q.map(p => p[0]), ys = q.map(p => p[1]);
  path.setAttribute('d', 'M' + q.map(p => p.map(v => v.toFixed(1)).join(' ')).join('L') + 'Z'); tag.querySelector('output').textContent = `${settings[picked]} %`;
  const x = Math.min(box.width - w - 8, Math.max(8, (Math.min(...xs) + Math.max(...xs)) / 2 - w / 2)), above = Math.min(...ys) - 60, y = above > 62 ? above : Math.max(...ys) + 12;
  tag.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
}
$('tag').addEventListener('click', e => { const b = e.target.closest('[data-step]'); if (!b || !picked || $('controls').disabled) return; const k = picked; pickLight(k, false); change(k, Math.min(100, Math.max(0, (b.dataset.step > 0 ? Math.floor(settings[k] / 10) : Math.ceil(settings[k] / 10)) * 10 + +b.dataset.step))); vibrate(6); });
// Adjusting a light that is out of sight turns the ship, unless a hand is, or just was, on it.
function lookAt(k) { if (!view || flareAt || view.touched() || performance.now() - handAt < 3000 || view.sees(k)) return; lookAt.at = performance.now(); if (reduced.matches) cut(k === 'white' ? 'home' : 'rear'); else if (!lookAt.busy) { lookAt.busy = setTimeout(() => { lookAt.busy = 0; }, 1300); view.fly(k === 'white' ? 'home' : 'rear', 1300); } }
document.querySelectorAll('[data-view]').forEach(b => b.onclick = () => { handAt = -1e9; back = null; hideMark(); reduced.matches ? cut(b.dataset.view) : view.fly(b.dataset.view, 1400); });
function moved(byUser) {
  if (byUser) { handAt = performance.now(); back = null; }
  const c = Math.cos(view ? view.look()[0] : 0); document.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-pressed', String((b.dataset.view === 'rear') === c < 0)));
  mark();
}

// ---- messages ------------------------------------------------------------------------------------------------------------------
let toastTimer = 0;
function say(text, bad = false) { const t = $('toast'); t.textContent = text; t.classList.toggle('bad', bad); t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.classList.remove('on'); toastTimer = setTimeout(() => { t.textContent = ''; }, 300); }, bad ? 7000 : 4500); }
const OPEN = '<b>Turn the ship on, then press its button five times, fast.</b> That opens Bluetooth for 2 minutes.';
function dock(text, { bad = false, button = null, other = false, toPreview = false, disabled = false } = {}) {
  $('dockText').innerHTML = text; $('dockText').classList.toggle('bad', bad);
  $('connect').hidden = !button; $('connect').textContent = button || ''; $('connect').disabled = disabled; $('other').hidden = !other; $('toPreview').hidden = !toPreview;
  $('dock').hidden = !text && !button;
}
function announce(text) { $('announce').textContent = ''; setTimeout(() => { $('announce').textContent = text; }, 60); }
function where(name, more = '') { $('where').querySelector('b').textContent = name; $('whereMore').textContent = more; }

// ---- connection ------------------------------------------------------------------------------------------------------------------
let retrying = false, asleep = false;
const link = new Link({
  phase(p, why) {
    if (p === 'choosing') { setPhase('busy'); where('Looking'); dock('Choose Galileo in the list. Not there? Press the ship’s button five times, fast.', { button: 'Waiting for your choice', disabled: true, toPreview: true }); }
    if (p === 'connecting') { setPhase('busy'); where(retrying ? 'Reconnecting' : 'Connecting'); dock(retrying ? 'The connection dropped. Trying to get it back.' : '', { button: retrying ? 'Reconnecting' : 'Connecting', disabled: true }); }
    if (p === 'live') {
      retrying = false; caps = new Set(ALL.filter(k => link.has(k)));
      battery = link.values.battery ?? null; info = link.values.info ?? null; left = link.values.left ?? null;
      const now = performance.now(); if (link.values.levels) { glide.push(...link.values.levels, now); }
      if (!caps.has('levels')) { preview.power(!!settings.power, now); }
      if (!caps.has('mode')) settings.mode = 0;
      flareAt = 0; $('flare').classList.remove('going');
      setPhase('live'); where('Your ship', 'live'); dock(''); announce('Connected to the ship. The controls now change the real ship.'); vibrate([10, 60, 10]); show(); nudge();
      if (info && info.protocol > PROTOCOL) say('The ship has newer firmware than this page. Some controls may not work.', true);
    }
    if (p === 'lost') {
      endFlare(); setPhase('lost'); where('No contact'); show(); nudge(); asleep = why === 'asleep';
      dock('Lost the connection.', { bad: true, button: 'Reconnect', toPreview: true }); announce('Lost the connection to the ship.'); retry();
    }
    if (p === 'idle') failed(why);
  },
  value(key, v) {
    if (key === 'levels') { glide.push(v[0], v[1], performance.now()); nudge(); return; }
    if (key === 'action') { if (v === 1 && !flareAt) startFlare(0); else if (v === 0) endFlare(); return; }   // flares started anywhere, even on the ship
    if (key === 'battery') battery = v; else if (key === 'info') info = v; else if (key === 'left') left = v;
    else if (key === 'mode' && v >= MODES.length) settings.mode = -1;
    else { if (phase === 'live' && !caps.has('levels') && key === 'power' && v !== settings.power) preview.power(!!v, performance.now()); settings[key] = v; if (key === 'power' && !v) endFlare(); }
    if (phase === 'live') { show(); nudge(); }
  },
  failed() { say('That didn’t reach the ship. Showing what it really has.', true); },
});
function setPhase(p) { phase = p; show(); }
// Once, by itself, if the page is in view: short drop-outs heal without a tap.
async function retry() { if (document.hidden || retrying) return; retrying = true; await new Promise(r => setTimeout(r, 900)); if (phase === 'lost' && retrying) link.connect({ quick: true }); else retrying = false; }
function failed(why) {
  const known = !!link.device, again = retrying; retrying = false;
  if (known && why === 'failed' && asleep) { setPhase('lost'); where('No contact'); dock('The ship is asleep. Wake it with its button, then press five times, fast.', { button: 'Reconnect', other: true, toPreview: true }); nudge(); return; }
  if (why === 'left') { toPreview(); say('Disconnected. This is the preview.'); return; }
  if (known && why === 'failed') { setPhase('lost'); where('No contact'); dock(`${again ? 'Lost the connection.' : 'The ship doesn’t answer.'} If the ship is off, <b>turn it on, then press its button five times, fast.</b>`, { button: 'Reconnect', other: true, toPreview: true }); nudge(); return; }
  toPreview({ cancelled: `No ship chosen. ${OPEN}`, off: 'Bluetooth is off on this device. Turn it on and try again.', denied: 'This browser may not use Bluetooth. Allow it in the system settings.', failed: `Couldn’t connect. Move closer and try again. ${OPEN}` }[why], why !== 'cancelled');
}
function toPreview(text, bad = false) {
  retrying = false; asleep = false; caps = new Set(ALL); battery = info = left = null; if (settings.mode < 0) settings.mode = 0; fade = 1;
  const on = preview.phase === 'on' || preview.phase === 'start', was = phase; setPhase('preview'); where('Preview', 'not your ship'); if (was !== 'preview') announce('Preview. The controls no longer reach the ship.');
  if (on !== !!settings.power) preview.power(!!settings.power, performance.now()); preview.mode(performance.now());
  if (canConnect) dock(text || OPEN, { bad, button: link.device ? 'Reconnect' : 'Connect to the ship', other: !!link.device }); else noBluetooth();
  show(); nudge();
}
$('connect').onclick = () => { retrying = false; link.connect(); };
$('other').onclick = () => { retrying = false; link.connect({ choose: true }); };
$('toPreview').onclick = () => { link.attempt++; toPreview(); };
$('leave').onclick = () => { $('sheet').close(); link.leave(); };

const canConnect = !!navigator.bluetooth;
function noBluetooth() {
  const iOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!window.isSecureContext) return dock('Bluetooth needs a secure address. Open this page over https.', { bad: true });
  dock(iOS ? 'Safari can’t reach the ship. <b>Open this page in the free Bluefy app.</b>' : 'This browser can’t use Bluetooth. Open this page in Chrome or Edge.');
  $('bluefy').hidden = !iOS; $('copy').hidden = false;
}
$('copy').onclick = async () => { try { await navigator.clipboard.writeText(location.href); say('Address copied'); } catch { say('Copy the address from the address bar.', true); } };

// ---- more ----------------------------------------------------------------------------------------------------------------------------
$('more').onclick = $('battery').onclick = () => $('sheet').showModal();
$('close').onclick = () => $('sheet').close(); $('sheet').onclick = e => { if (e.target === $('sheet')) $('sheet').close(); };
$('hum').onclick = async () => {
  const on = !hum.on; try { if (on) await hum.start(); else hum.stop(); $('hum').setAttribute('aria-checked', String(on)); nudge(); const l = levels(performance.now()); hum.level(l.blue, l.boost); } catch (e) { console.warn(e); say('Sound isn’t available here.', true); }
};

document.addEventListener('visibilitychange', () => {
  const h = document.hidden; view?.pause(h); hum.hush(h);
  if (!h) { if (phase === 'live') link.refresh(); else if (phase === 'lost') nudge(); nudge(); }
});
if (canConnect) navigator.bluetooth.getAvailability?.().then(ok => { if (!ok && phase === 'preview' && !link.device) dock('Bluetooth is off on this device. Turn it on to reach the ship.', { button: 'Connect to the ship' }); }).catch(() => {});

// ---- go: the controls first, the 3D ship when it has arrived ------------------------------------------------------------------------------
settings.power = 0; toPreview(); settings.power = 1; show();
const base = new URL('assets/', import.meta.url).href;
import('./view.js').then(async m => {
  const v = await m.createView($('ship'), { base, levels, onTap: k => k && !$('controls').disabled ? pickLight(k, true) : hideMark(), onMove: moved, onLost: gone => plain(gone ? 'The 3D ship stopped. The controls still work.' : '') });
  view = v; if (window.GALILEO_TEST || window.SHIP || window.STUB) window.galileo = { view, link, settings };   // only for test harnesses
  v.pad(50, 18); if (!reduced.matches) { v.set(m.VIEWS.home[0] - .75, .42, 1.45); v.fly('home', 2600); } else v.set(...m.VIEWS.home);
  $('ship').classList.add('ready'); moved(false);
}).catch(e => { console.error(e); plain('The 3D ship can’t be shown here. The controls still work.'); })
  .finally(() => { if (phase === 'preview' && settings.power && preview.phase === 'off') preview.power(true, performance.now() + 250); nudge(); });
function plain(text) { $('plain').textContent = text; $('plain').hidden = !text; $('ship').classList.toggle('ready', !text); document.querySelector('.views').hidden = !!text; if (text) hideMark(); }
