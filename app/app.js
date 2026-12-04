'use strict';

/*
 * Stopwatch — plain JS, no dependencies. Built on the countdown timer's design
 * (https://github.com/pflagerd/countdown-timer): same face, controls, lock-down,
 * install button and service worker; it counts up from zero instead of down.
 *
 * Timing model: we never "increment a counter". While running we store the
 * wall-clock time the stopwatch would have started at had it never been
 * stopped (startAt, epoch ms), and derive the elapsed time from
 * Date.now() - startAt. That keeps the display correct even if timers are
 * throttled, the window is hidden, or the page is reloaded mid-run.
 *
 * Persistence: the stopwatch's state lives in sessionStorage, which survives a
 * reload of this window but is discarded when the window is closed. So, as with
 * the countdown timer, closing the app stops it, and the next launch starts at
 * READY 00:00. There are no preferences to keep, so localStorage isn't used.
 */

const SESSION_KEY = 'stopwatch/session/v1'; // sessionStorage
const HOUR_MS = 3600000;        // the dial is a 60-minute face
const MINUTE_MS = 60000;
const HALF_DAY_MS = 12 * HOUR_MS; // little hand: one turn per 12 hours

const $ = (id) => document.getElementById(id);
const el = {
  face: $('face'), arc: $('arc'), ticks: $('ticks'), labels: $('labels'), hourLabels: $('hourLabels'),
  hourHand: $('hourHand'), minHand: $('minHand'), secHand: $('secHand'),
  digits: $('digits'), whole: $('whole'), frac: $('frac'), bar: $('bar'), barFill: $('barFill'), status: $('status'),
  startBtn: $('startBtn'), resetBtn: $('resetBtn'), fsBtn: $('fsBtn'), installBtn: $('installBtn'),
};

/** status: 'idle' (at zero) | 'running' | 'stopped' (part-way, can resume) */
const state = {
  status: 'idle',
  elapsed: 0,        // authoritative when idle / stopped
  startAt: 0,        // authoritative when running: elapsed = now - startAt
  firstStartAt: 0,   // when it was first started since the last reset (for "STARTED 9:02 PM")
};

/* ------------------------------------------------------------------ utils */

const pad2 = (n) => String(n).padStart(2, '0');

// Never negative: if the computer's clock is set back while running, the
// readout stops at 00:00 rather than showing nonsense.
function elapsedAt(now) {
  return Math.max(0, state.status === 'running' ? now - state.startAt : state.elapsed);
}

/**
 * Whole part ("MM:SS", or "H:MM:SS" from an hour on) and hundredths (".cc").
 * Always rounded down: a stopwatch shows 00:00.99 until a full second has passed.
 */
function formatClock(ms) {
  const cs = Math.floor(ms / 10);
  const total = Math.floor(cs / 100);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return {
    whole: h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`,
    frac: `.${pad2(cs % 100)}`,
    long: h > 0,
  };
}

const startTimeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

/* ------------------------------------------------------------- persistence */

function readJSON(storage, key) {
  try {
    const v = JSON.parse(storage.getItem(key) || 'null');
    return v && typeof v === 'object' ? v : null;
  } catch { return null; }   // unavailable (private mode etc.) or corrupt: ignore
}

function writeJSON(storage, key, value) {
  try { storage.setItem(key, JSON.stringify(value)); } catch { /* unavailable: ignore */ }
}

// sessionStorage belongs to this window only. It survives a reload, but the
// browser discards it when the window closes, so no close handler is needed
// (close events are unreliable after a crash or kill, and a reload fires them
// too). load() then finds nothing and starts at READY.
// https://html.spec.whatwg.org/multipage/webstorage.html#the-sessionstorage-attribute
function save() {
  writeJSON(sessionStorage, SESSION_KEY, {
    status: state.status, elapsed: state.elapsed, startAt: state.startAt, firstStartAt: state.firstStartAt,
  });
}

function load() {
  const s = readJSON(sessionStorage, SESSION_KEY);
  if (!s || !['idle', 'running', 'stopped'].includes(s.status)) return;
  if (s.status === 'idle') return;   // nothing to restore
  if (Number.isFinite(s.elapsed)) state.elapsed = Math.max(0, s.elapsed);
  if (Number.isFinite(s.startAt)) state.startAt = s.startAt;
  if (Number.isFinite(s.firstStartAt)) state.firstStartAt = s.firstStartAt;
  state.status = s.status;
  if (state.status === 'running' && !(state.startAt > 0)) state.status = 'idle';   // corrupt: start afresh
}

/* --------------------------------------------------------------- wake lock */

let wakeLock = null;
async function acquireWakeLock() {
  if (!('wakeLock' in navigator) || wakeLock || document.visibilityState !== 'visible') return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => { wakeLock = null; });
  } catch { /* denied or unsupported: harmless */ }
}
function releaseWakeLock() { wakeLock?.release().catch(() => {}); wakeLock = null; }

/* ------------------------------------------------------------ state machine */

/** now: when it started. A start click on the clock face is acted on late
 *  (see pendingStart), but counts from the moment of the click. */
function start(now = Date.now()) {
  if (state.status === 'running') return;
  // Resuming carries on from the elapsed time: pretend it started that long ago.
  state.startAt = now - state.elapsed;
  if (!state.firstStartAt) state.firstStartAt = now;
  state.status = 'running';
  acquireWakeLock();
  changed();
}

function stop() {
  if (state.status !== 'running') return;
  state.elapsed = elapsedAt(Date.now());
  state.status = 'stopped';
  releaseWakeLock();
  changed();
}

function toggle() {
  commitPendingStart();   // a start click still waiting counts as having started
  if (state.status === 'running') stop();
  else start();
}

/** Back to zero. Also stops it if it's running, like the countdown timer's reset. */
function reset() {
  cancelPendingStart();
  releaseWakeLock();
  state.status = 'idle';
  state.elapsed = 0;
  state.startAt = 0;
  state.firstStartAt = 0;
  changed();
}

/* ------------------------------------------------------------------ render */

/**
 * 60 minute ticks; minute labels 0, 5 … 55 on the outer ring; small hour
 * numerals 0 … 11 on an inner ring (0 at the top), all numbered clockwise like
 * a clock face. The same dial as the countdown timer.
 */
function buildDial() {
  const NS = 'http://www.w3.org/2000/svg';
  const LABEL_R = 83;
  const HOUR_LABEL_R = 62.5;
  for (let i = 0; i < 60; i++) {
    const major = i % 5 === 0;
    const line = document.createElementNS(NS, 'line');
    line.setAttribute('y1', major ? -89 : -92);
    line.setAttribute('y2', -96);
    line.setAttribute('transform', `rotate(${i * 6})`);
    if (major) line.setAttribute('class', 'major');
    el.ticks.appendChild(line);
    if (major) {
      const a = (i * 6 * Math.PI) / 180;
      const text = document.createElementNS(NS, 'text');
      text.setAttribute('x', (Math.sin(a) * LABEL_R).toFixed(2));
      text.setAttribute('y', (-Math.cos(a) * LABEL_R).toFixed(2));
      text.textContent = String(i);
      el.labels.appendChild(text);

      const hour = document.createElementNS(NS, 'text');
      hour.setAttribute('x', (Math.sin(a) * HOUR_LABEL_R).toFixed(2));
      hour.setAttribute('y', (-Math.cos(a) * HOUR_LABEL_R).toFixed(2));
      hour.textContent = String(i / 5);
      el.hourLabels.appendChild(hour);
    }
  }
}

let lastWhole = '';
let lastFrac = '';
let lastStatus = '';
let lastTitle = '';

function render(now = Date.now()) {
  const e = elapsedAt(now);

  // An ordinary clock, started at zero hour. Every hand shows time ELAPSED and
  // moves clockwise; all three point at 12 when the stopwatch is at zero.
  //   little hand: hours elapsed, one turn per 12 h (points at "5" = 1 h)
  //   big hand:    minutes elapsed within the hour, one turn per hour
  //   sweep hand:  seconds elapsed within the minute, one turn per minute
  // The arc from 12 o'clock clockwise to the big hand is the time elapsed in
  // the current hour.
  const hourAngle = ((e % HALF_DAY_MS) / HALF_DAY_MS) * 360;
  const minAngle = ((e % HOUR_MS) / HOUR_MS) * 360;
  const secAngle = ((e % MINUTE_MS) / MINUTE_MS) * 360;
  el.hourHand.setAttribute('transform', `rotate(${hourAngle})`);
  el.minHand.setAttribute('transform', `rotate(${minAngle})`);
  el.secHand.setAttribute('transform', `rotate(${secAngle})`);

  // Arc uses a lap in (0, 60 min] so exactly 1:00:00 draws a full circle
  // rather than an empty one; a faint full ring means "more than 1 h".
  const lap = e > 0 ? ((e - 1) % HOUR_MS) + 1 : 0;
  el.arc.style.strokeDasharray = `${(lap / HOUR_MS) * 100} 100`;
  el.face.classList.toggle('multi-hour', e > HOUR_MS);

  // The thin bar fills once a minute, like the sweep hand. A stopwatch has no
  // end, so it can't show progress towards one the way the countdown's bar does.
  const minuteFrac = (e % MINUTE_MS) / MINUTE_MS;
  el.barFill.style.transform = `scaleX(${minuteFrac})`;
  el.bar.setAttribute('aria-valuenow', String(Math.floor(minuteFrac * 100)));

  const t = formatClock(e);
  if (t.whole !== lastWhole) {
    el.whole.textContent = t.whole;
    el.digits.classList.toggle('long', t.long);
    lastWhole = t.whole;
  }
  if (t.frac !== lastFrac) { el.frac.textContent = t.frac; lastFrac = t.frac; }

  let status;
  switch (state.status) {
    case 'running': status = `started ${startTimeFmt.format(state.firstStartAt)}`; break;   // shown upper-case: "STARTED 9:02 PM"
    case 'stopped': status = 'stopped'; break;
    default:        status = 'ready';
  }
  if (status !== lastStatus) { el.status.textContent = status; lastStatus = status; }

  el.face.classList.toggle('stopped', state.status === 'stopped');

  // Whole seconds only in the title, so the window title doesn't flicker 100 times a second.
  const title = state.status === 'idle' ? 'Stopwatch' : `${t.whole} · Stopwatch`;
  if (title !== lastTitle) { document.title = title; lastTitle = title; }
}

let rafId = 0;
function loop() {
  render();
  rafId = state.status === 'running' ? requestAnimationFrame(loop) : 0;
}
function ensureLoop() { if (!rafId) loop(); }

/** Called after every state transition. */
function changed() {
  save();
  syncControls();
  ensureLoop();
  render();
}

/* ---------------------------------------------------------------- controls */

function syncControls() {
  const [icon, label] = state.status === 'running' ? ['pause', 'Stop']
    : state.status === 'stopped' ? ['play', 'Resume'] : ['play', 'Start'];
  setIcon(el.startBtn, icon, label, 'Space');
  syncFullscreenButton();
}

function setIcon(btn, icon, label, key) {
  const use = btn.querySelector('use');
  if (use.getAttribute('href') !== `#i-${icon}`) use.setAttribute('href', `#i-${icon}`);
  btn.setAttribute('aria-label', label);
  btn.title = `${label} (${key})`;
}

function syncFullscreenButton() {
  const fs = !!document.fullscreenElement;
  setIcon(el.fsBtn, fs ? 'fs-exit' : 'fs', fs ? 'Exit fullscreen' : 'Fullscreen', 'F');
}

/*
 * Never let the window hide the clock. Browsers offer no way to set a minimum
 * window size, so .app is always laid out at least big enough for a
 * --face-min clock; if the window is smaller, the whole of .app is scaled down
 * uniformly to fit. Nothing scrolls and nothing is cut off; it just gets
 * smaller. The controls are overlaid on the clock (shown on hover), so only
 * the clock itself has to fit.
 */
function fitToWindow() {
  const root = document.documentElement;
  const faceMin = parseFloat(getComputedStyle(root).getPropertyValue('--face-min')) || 200;
  root.style.setProperty('--ui-scale', '1');
  const cs = getComputedStyle(document.querySelector('.stage'));
  const needW = faceMin + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
  const needH = faceMin + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
  root.style.setProperty('--ui-scale', String(Math.min(1, innerWidth / needW, innerHeight / needH)));
}

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else document.documentElement.requestFullscreen().catch(() => {});
}

/* ---------------------------------------------------------------- install */

/*
 * The "Install as an app" button, exactly as in the countdown timer. A page
 * can't simply ask "am I installed?", and it can't start an installation by
 * itself; the browser decides both:
 * - Chromium fires "beforeinstallprompt" when the page can be installed and
 *   isn't installed yet in this browser profile. The event carries prompt(),
 *   which opens the browser's own install dialog. So the button is shown only
 *   once that event has arrived. That covers "not already installed", and also
 *   the cases where installing is impossible: a file:// page and browsers
 *   without this event (Firefox, Safari), where the button simply never appears.
 *   https://developer.mozilla.org/en-US/docs/Web/API/Window/beforeinstallprompt_event
 * - "appinstalled" fires when the installation succeeds (by this button or by
 *   the browser's own menu): hide the button.
 * - prompt() works once per event. If the dialog is cancelled, Chromium fires
 *   a new event straight away, which becomes the button's next offer.
 * preventDefault() isn't called on the event: on desktop it changes nothing,
 * and on Android it would only suppress the browser's own install hint.
 */
let installEvent = null;   // the browser's latest unused offer; null when there is none, or while its dialog is open

function offerInstall(e) {
  installEvent = e;
  el.installBtn.hidden = false;
}

function hideInstall() {
  installEvent = null;
  // Hiding a focused button drops keyboard focus to the page, and the controls
  // (shown only while focus is inside them) would fade away under a keyboard
  // user: hand focus to the neighbouring button first.
  if (document.activeElement === el.installBtn) el.fsBtn.focus();
  el.installBtn.hidden = true;
}

function install() {
  const e = installEvent;
  if (!e) return;          // the dialog is already open
  installEvent = null;     // prompt() works once per event
  // The button stays visible while the dialog is open, so a keyboard user who
  // cancels the dialog is still on it.
  let shown;
  try { shown = e.prompt(); } catch (err) { shown = Promise.reject(err); }
  Promise.resolve(shown).then(() => e.userChoice).then(() => {
    // Accepted: "appinstalled" hides the button. Cancelled: Chromium has sent
    // a new offer by now. If neither happened within a second, the button
    // would do nothing when pressed, so hide it.
    setTimeout(() => { if (!installEvent && !el.installBtn.hidden) hideInstall(); }, 1000);
  }, (err) => {
    // NotAllowedError: the browser wanted a real click or key press, and the
    // offer is still unused, so keep it for the next press. Anything else
    // means the offer is spent.
    if (err && err.name === 'NotAllowedError') { if (!installEvent) installEvent = e; } else hideInstall();
  });
}

/**
 * Kiosk-style lock-down, as in the countdown timer: no right-click menu, no
 * dragging, and no browser keyboard shortcuts (Ctrl+S, Ctrl+P, F5, Ctrl+R,
 * Ctrl+zoom, …). Every keydown has its browser default cancelled, in the
 * capture phase so it happens before anything else. Exceptions, so the app
 * stays usable from the keyboard:
 *   - plain Tab / Shift+Tab to move focus;
 *   - Enter on a focused button presses it (done here, since its default is cancelled).
 * The app's own shortcuts (Space, R, Esc, F) still run: cancelling the default
 * doesn't stop the event reaching the app's handler.
 * Shortcuts handled by the browser or window manager before the page sees them
 * (e.g. Alt+F4) can't be blocked by a page.
 */
function lockDownBrowserDefaults() {
  addEventListener('contextmenu', (e) => e.preventDefault(), { capture: true });
  addEventListener('dragstart', (e) => e.preventDefault(), { capture: true });

  addEventListener('keydown', (e) => {
    const plain = !e.ctrlKey && !e.altKey && !e.metaKey;
    const t = e.target;
    if (plain && e.key === 'Tab') return;
    e.preventDefault();
    if (plain && e.key === 'Enter' && t instanceof HTMLButtonElement) t.click();
  }, { capture: true });
}

/*
 * Double-click on the clock face resets the stopwatch to zero, but only when
 * it is stopped part-way. On a running stopwatch a double-click just stops it,
 * so a stray double-click can't wipe out a time that is still being measured;
 * a second double-click then resets. At zero it starts it and stops it again.
 *
 * A double-click reaches the page as three events: click (detail 1), click
 * (detail 2), dblclick. "detail" is the click count; see the UI Events spec,
 * https://w3c.github.io/uievents/#event-type-dblclick and
 * https://w3c.github.io/uievents/#events-mouseevent-event-order
 * When the first click arrives, the page can't know whether a second one will
 * follow. So, for clicks on the face:
 *   - At zero (READY): the click starts it at once; the owner's rule is that
 *     a first start is immediate. The second click of a double-click stops it
 *     again, as any second click would; there's no reset.
 *   - Running: the click stops it at once (a stop must be exact). The second
 *     click of a double-click is ignored (it stays stopped) and there's no
 *     reset: the owner's rule is that a double-click on a running stopwatch
 *     only stops it.
 *   - Stopped part-way: the click that would resume it is held for START_WAIT_MS
 *     (pendingStart). If a second click comes in that time, it was a
 *     double-click: the start is dropped and the dblclick resets, so the
 *     stopwatch never visibly starts. Otherwise it starts, counted from the
 *     moment of the click, so the measured time is exact; the display just
 *     begins moving START_WAIT_MS later (with a small jump).
 * Clicks outside the face, the ⏯ button and the keyboard are never delayed.
 *
 * START_WAIT_MS is a guess at the desktop's double-click time, which a web
 * page can't read. KDE's default is 400 ms, I believe ("DoubleClickInterval" in
 * kdeglobals), and Chromium's own fallback is 500 ms, I believe. If the
 * desktop's time is longer, a slow double-click still works: its start is
 * already showing for a moment, and the dblclick resets it anyway. If it's
 * shorter, two separate clicks inside START_WAIT_MS count as start then stop,
 * timed from each click.
 *
 * "The face" is the dial's disc (r = 98 in the SVG's 200-unit viewBox), not
 * its square box, so the window's corners and margins keep plain single
 * clicks. The readout in the middle is part of the face.
 */
const DISC_R = 98 / 200;      // disc radius as a fraction of the SVG's width
const START_WAIT_MS = 500;
let firstClickStatus = 'idle';   // state just before the latest first click (detail <= 1)
let pendingStart = null;         // { at: click time (epoch ms), timer } while a start click is held

function holdStart() {
  const at = Date.now();
  pendingStart = { at, timer: setTimeout(() => { pendingStart = null; start(at); }, START_WAIT_MS) };
}
function cancelPendingStart() {
  if (!pendingStart) return;
  clearTimeout(pendingStart.timer);
  pendingStart = null;
}
function commitPendingStart() {
  if (!pendingStart) return;
  const { at } = pendingStart;
  cancelPendingStart();
  start(at);
}

function onFace(e) {
  const r = el.face.querySelector('svg').getBoundingClientRect();
  const dx = e.clientX - (r.left + r.width / 2);
  const dy = e.clientY - (r.top + r.height / 2);
  return Math.hypot(dx, dy) <= r.width * DISC_R;
}

function bindEvents() {
  // Mouse clicks shouldn't leave focus on a button (Space would re-trigger it).
  for (const btn of document.querySelectorAll('.controls button')) {
    btn.addEventListener('pointerup', () => btn.blur());
  }

  // Click to start / stop: anywhere in the window except the controls overlay,
  // which is only as big as the controls it holds (gaps included), so a click
  // meant for a control never starts or stops the stopwatch.
  // On the clock face a start click is held briefly, and the second click of
  // a double-click is left to the dblclick handler (see the notes above onFace()).
  document.addEventListener('click', (e) => {
    if (e.button !== 0 || e.target.closest('#controls')) return;
    const face = onFace(e);
    if (face && e.detail > 1) {
      // Second click of a double-click. A held resume is dropped (the dblclick
      // resets); a stopwatch the first click started from zero is stopped again;
      // one the first click stopped stays stopped.
      if (pendingStart) cancelPendingStart();
      else if (state.status === 'running') toggle();
      return;
    }
    // A held start followed by a click that isn't a double-click (slower than
    // the desktop's double-click time): start then stop, each at its own time.
    if (pendingStart) { toggle(); return; }
    firstClickStatus = state.status;   // read by the dblclick handler
    if (face && state.status === 'stopped') holdStart();
    else toggle();
  });
  // Double-click on the clock face: reset to zero, but only if the stopwatch
  // was stopped part-way when the double-click began.
  document.addEventListener('dblclick', (e) => {
    if (e.button !== 0 || e.target.closest('#controls') || !onFace(e)) return;
    cancelPendingStart();
    if (firstClickStatus === 'stopped') reset();
  });
  el.startBtn.addEventListener('click', toggle);
  el.resetBtn.addEventListener('click', reset);
  el.fsBtn.addEventListener('click', toggleFullscreen);
  el.installBtn.addEventListener('click', install);
  addEventListener('beforeinstallprompt', offerInstall);
  addEventListener('appinstalled', hideInstall);
  document.addEventListener('fullscreenchange', syncFullscreenButton);
  addEventListener('resize', fitToWindow);

  lockDownBrowserDefaults();

  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    switch (e.key) {
      case ' ':
        toggle(); break; // Space is always start/stop, even if a button has focus
      case 'Enter':
        if (e.target instanceof HTMLButtonElement) return; // keyboard users: Enter activates the button
        toggle(); break;
      case 'r': case 'R': case 'Escape': reset(); break;
      case 'f': case 'F': toggleFullscreen(); break;
      default: return;
    }
    e.preventDefault();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (state.status === 'running') acquireWakeLock();
      render();
    }
  });

  // Keep the window/taskbar title roughly current even when rAF is paused (hidden window).
  setInterval(() => { if (state.status === 'running') render(); }, 1000);
}

/* -------------------------------------------------------------------- boot */

function applyUrlParams() {
  const params = new URLSearchParams(location.search);
  if (!params.has('autostart')) return;
  if (['1', 'true', 'yes', ''].includes(params.get('autostart'))) { reset(); start(); }
  // Strip the params so a reload doesn't restart the stopwatch.
  history.replaceState(null, '', location.pathname);
}

function boot() {
  fitToWindow();
  buildDial();
  load();
  bindEvents();
  applyUrlParams();
  if (state.status === 'running') acquireWakeLock();
  syncControls();
  ensureLoop();
  render();

  // The offline cache (service worker) only exists when served over http(s),
  // i.e. `./stopwatch --server`. Opened straight from a file (the default),
  // browsers don't allow service workers, and the files are local anyway.
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('sw.js').catch((err) => console.warn('SW registration failed:', err));
  }
  startHeartbeat();
}

// Heartbeat: "./stopwatch --server" starts server.js with --exit-when-idle 3m,
// so the server keeps running only while a stopwatch window is open. Each
// window therefore asks the server for a tiny response every 30 s. Only on
// localhost: a file:// page has no server, and a hosted copy (e.g. a VPS)
// doesn't need it.
// - HEAD of an existing file gets 200 from any server, so nothing is logged as
//   an error; sw.js passes HEAD straight to the network (it caches GET only), and
//   "no-store" bypasses the browser's HTTP cache, so the request really arrives.
// - 30 s, not 60 s: Chrome may delay timers in a hidden window to about once
//   a minute, which still leaves a wide margin below the server's 3 minutes.
// - Failures are ignored: if the server is gone, the page carries on (a reload
//   is served from the service worker's cache).
const HEARTBEAT_MS = 30000;
function startHeartbeat() {
  if (!/^https?:$/.test(location.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) return;
  const beat = () => fetch('manifest.json', { method: 'HEAD', cache: 'no-store' }).catch(() => {});
  setInterval(beat, HEARTBEAT_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) beat(); });
}

// Entry point: stopwatch.html loads this file with "defer", so the browser runs it once the page is built; boot() is the equivalent of main(), and everything after it is driven by events.
boot();
