'use strict';
// Functional, layout, "closing stops it" and offline / file-mode checks. Headless.
// Runs against server.js (default) or the file:// version (STOPWATCH_TEST_MODE=file).
// Adapted from the countdown timer's regress.js; the checks that don't apply to a
// stopwatch (durations, presets, alarm, mute) are gone.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium, ROOT, sleep, freePort, startServer, startTarget, launchOptions, reporter, view, revealControls } = require('./lib');

(async () => {
  const target = await startTarget();
  const { URL } = target;
  const t = reporter(`regress [${target.mode}]`);
  const b = await chromium.launch(launchOptions());
  const ctx = await b.newContext({ viewport: { width: 420, height: 420 } });
  const errs = []; ctx.on('weberror', (e) => errs.push(String(e.error())));
  const consoleMsgs = [];
  ctx.on('console', (m) => { if (m.type() === 'warning' || m.type() === 'error') consoleMsgs.push(`${m.type()}: ${m.text().split('\n')[0]}`); });
  const open = async (u = URL) => { const p = await ctx.newPage(); await p.goto(u); await sleep(250); return p; };
  try {
    let p, v;

    // --- basics: start, count up, stop, resume, reset
    const KEY = 'stopwatch/session/v1';
    p = await open(URL + '?autostart=1'); v = await view(p);
    t.check('?autostart=1 starts it; params stripped from URL', v.status.startsWith('started') && p.url() === URL, `${v.digits} ${p.url()}`);
    const shown = await p.evaluate(() => { const s = document.getElementById('status'); return { text: s.textContent, upper: getComputedStyle(s).textTransform }; });
    t.check('status reads "STARTED <time>" while running', /^started \d{1,2}:\d{2}/.test(shown.text) && shown.upper === 'uppercase', `${shown.text} (${shown.upper})`);
    await sleep(3200); v = await view(p);
    t.check('counts up', /^00:0[34]\.\d\d$/.test(v.digits) && v.label === 'Stop', v.digits);
    t.check('title shows whole seconds only', /^00:0[345] · Stopwatch$/.test(v.title), v.title);
    // While running, the title runs 200 ms ahead of the face (TITLE_LEAD_MS in app.js),
    // to make up for Chromium's 200 ms delay in passing it to the window.
    // Sample for just over a second: every sample must be the face's second or the
    // next one, and the next one must turn up (in the last 200 ms of each second).
    { const lead = [];
      for (let i = 0; i < 24; i++) { const x = await view(p); lead.push((Number(x.title.slice(3, 5)) - Number(x.digits.slice(3, 5)) + 60) % 60); await sleep(50); }
      t.check('running: the title leads the face by up to one second, never lags', lead.every((k) => k === 0 || k === 1) && lead.includes(1), lead.join('')); }
    { const q = await open(URL + '?autostart=1&titlelead=0'); const lag = [];
      for (let i = 0; i < 24; i++) { const x = await view(q); lag.push((Number(x.title.slice(3, 5)) - Number(x.digits.slice(3, 5)) + 60) % 60); await sleep(50); }
      t.check('?titlelead=0: the title shows the face\'s own second', lag.every((k) => k === 0) && q.url() === URL, lag.join('')); await q.close(); }
    await p.keyboard.press('Space'); const held = (await view(p)).digits; await sleep(1200); v = await view(p);
    t.check('Space stops it; the time holds; button offers Resume', v.status === 'stopped' && v.digits === held && v.label === 'Resume', `${v.digits} ${v.label}`);
    t.check('stopped: the title shows the exact stopped second', v.title === `${held.slice(0, 5)} · Stopwatch`, v.title);
    await p.reload(); await sleep(250); v = await view(p);
    t.check('reload keeps the stopped time', v.status === 'stopped' && v.digits === held, v.digits);
    await p.keyboard.press('Space'); await sleep(1100); v = await view(p);
    const secs = (d) => { const [m, s] = d.split(':'); return Number(m) * 60 + Number(s); };
    // Back to READY from any state: R alone only flies back to zero while running.
    const toReady = async () => {
      await p.keyboard.press('r');
      if ((await view(p)).status.startsWith('started')) { await p.keyboard.press('Space'); await p.keyboard.press('r'); }
    };
    t.check('Space resumes from the stopped time, not from zero', v.status.startsWith('started') && secs(v.digits) - secs(held) >= 1 && secs(v.digits) - secs(held) < 1.6, `${held} -> ${v.digits}`);
    // A reset while running is a "flyback": back to zero and it keeps running.
    const flyback = (v) => v.status.startsWith('started') && secs(v.digits) < 0.3 && v.label === 'Stop';
    await p.keyboard.press('Escape'); v = await view(p);
    t.check('Esc while running flies back to zero and keeps running', flyback(v), JSON.stringify(v));
    await sleep(600); v = await view(p);
    t.check('...and it counts on from zero', v.status.startsWith('started') && secs(v.digits) >= 0.5 && secs(v.digits) < 1, v.digits);
    await p.keyboard.press('r'); v = await view(p);
    t.check('R while running flies back to zero too', flyback(v), JSON.stringify(v));
    await sleep(300); await revealControls(p); await p.click('#resetBtn'); v = await view(p);
    t.check('the reset button while running flies back to zero too', flyback(v), JSON.stringify(v));
    await p.keyboard.press('Space'); await p.keyboard.press('Escape'); v = await view(p);
    t.check('Esc while stopped resets to READY 00:00.00 and stays stopped', v.status === 'ready' && v.digits === '00:00.00' && v.title === 'Stopwatch', JSON.stringify(v));
    await p.keyboard.press('Space'); await sleep(600); await p.keyboard.press('Space'); await p.keyboard.press('r'); v = await view(p);
    t.check('R while stopped resets to READY 00:00.00', v.status === 'ready' && v.digits === '00:00.00', JSON.stringify(v));
    await p.keyboard.press('Space'); await sleep(600); await p.keyboard.press('Space');
    await revealControls(p); await p.click('#resetBtn'); v = await view(p);
    t.check('the reset button while stopped sets it back to READY 00:00.00', v.status === 'ready' && v.digits === '00:00.00', JSON.stringify(v));

    // --- hand angles (hour / minute / sweep): a stopped stopwatch is restored from
    //     sessionStorage at a known elapsed time, then the angles are read.
    const ang = () => p.evaluate(() => ['hourHand', 'minHand', 'secHand'].map((id) =>
      Math.round(parseFloat(/rotate\(([-\d.e]+)\)/.exec(document.getElementById(id).getAttribute('transform'))[1]) * 100) / 100));
    t.check('hand angles at zero: all at 12', (await ang()).every((x) => x === 0), (await ang()).join('/'));
    for (const [ms, exp, digits] of [[270000, [2.25, 27, 180], '04:30.00'], [5400000, [45, 180, 0], '1:30:00.00'], [9915000, [82.63, 271.5, 90], '2:45:15.00'], [3600000, [30, 0, 0], '1:00:00.00']]) {
      await p.evaluate(([k, ms]) => sessionStorage.setItem(k, JSON.stringify({ status: 'stopped', elapsed: ms, startAt: 0, firstStartAt: Date.now() })), [KEY, ms]);
      await p.reload(); await sleep(150); const a = await ang(); v = await view(p);
      t.check(`hand angles and digits at ${digits}`, a.every((x, i) => Math.abs(x - exp[i]) < 0.05) && v.digits === digits, `${a.join('/')} ${v.digits}`);
    }
    await p.keyboard.press('Space'); await sleep(200); const a1 = await ang(); await sleep(2000); const a2 = await ang();
    t.check('all three hands move clockwise', a2.every((x, i) => x > a1[i]), `${a1.join('/')} -> ${a2.join('/')}`);
    await toReady();

    // --- closing the window stops the stopwatch; a reload doesn't
    await p.goto(URL + '?autostart=1'); await sleep(600); await p.close(); p = await open(); v = await view(p);
    t.check('close + reopen -> READY 00:00.00', v.status === 'ready' && v.digits === '00:00.00', JSON.stringify(v));
    await p.keyboard.press('Space'); await sleep(1300); await p.reload(); await sleep(250); v = await view(p);
    t.check('reload keeps it running', v.status.startsWith('started') && secs(v.digits) >= 1, v.digits);
    const q = await open(URL); v = await view(q);
    t.check('a second window is an independent stopwatch', v.status === 'ready', v.status); await q.close();
    await toReady();
    t.check('nothing is kept in localStorage', (await p.evaluate(() => localStorage.length)) === 0);

    {
      // --- controls overlaid on the clock, shown only on hover / focus
      const ctl = () => p.evaluate(() => {
        const c = document.getElementById('controls'), f = document.getElementById('face');
        const r = document.getElementById('startBtn').getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { opacity: getComputedStyle(c).opacity, inFace: f.contains(c), startHit: !!hit && !!hit.closest('#startBtn') };
      });
      await p.setViewportSize({ width: 420, height: 420 }); await p.goto(URL); await sleep(300);
      await p.mouse.move(0, 0); await sleep(800); let c = await ctl();
      t.check('overlay: controls sit inside the clock face', c.inFace);
      t.check('overlay: controls hidden and not clickable when the pointer is away', c.opacity === '0' && !c.startHit, JSON.stringify(c));
      await p.mouse.move(210, 210); await sleep(400); c = await ctl();
      t.check('overlay: controls shown and clickable while hovering the clock', c.opacity === '1' && c.startHit, JSON.stringify(c));
      await p.click('#resetBtn'); v = await view(p);
      t.check('overlay: clicking a control does not also start the stopwatch', v.status === 'ready', v.status);
      await p.mouse.click(210, 120); await sleep(300); v = await view(p);
      t.check('overlay: clicking the clock (outside the controls) starts the stopwatch', v.status.startsWith('started'), v.status);
      await toReady();
      // The overlay is only as big as the controls: its width equals its widest row.
      const box = await p.evaluate(() => {
        const c = document.getElementById('controls').getBoundingClientRect();
        const rows = [...document.querySelectorAll('#controls .row')].filter((r) => r.offsetParent).map((r) => {
          const kids = [...r.children].filter((k) => k.offsetParent).map((k) => k.getBoundingClientRect());
          return Math.max(...kids.map((k) => k.right)) - Math.min(...kids.map((k) => k.left));
        });
        const a = document.getElementById('startBtn').getBoundingClientRect(), b = document.getElementById('resetBtn').getBoundingClientRect();
        return { overlay: Math.round(c.width), widestRow: Math.round(Math.max(...rows)), gapX: (a.right + b.left) / 2, gapY: (a.top + a.bottom) / 2 };
      });
      t.check('overlay: overlay is only as wide as its widest row of controls', Math.abs(box.overlay - box.widestRow) <= 2, `${box.overlay} vs ${box.widestRow}`);
      await p.mouse.click(box.gapX, box.gapY); await sleep(300); v = await view(p);
      t.check('overlay: clicking a gap inside the overlay does not start the stopwatch', v.status === 'ready', v.status);
      await p.setViewportSize({ width: 700, height: 320 }); await sleep(200);
      await p.mouse.click(20, 160); await sleep(300); v = await view(p);
      t.check('overlay: clicking the window margin outside the clock starts the stopwatch', v.status.startsWith('started'), v.status);
      await p.mouse.click(680, 300); await sleep(300); v = await view(p);
      t.check('overlay: ...and clicking again stops it', v.status === 'stopped', v.status);
      // --- right-click on the clock face: the same as the reset button (flyback while running).
      //     Every left click on the face starts or stops it at once (no double-click handling).
      await p.mouse.click(20, 160, { button: 'right' }); await sleep(300); v = await view(p);
      t.check('right-click in the window margin, outside the face, does nothing', v.status === 'stopped', v.status);
      await p.keyboard.press('r'); await p.setViewportSize({ width: 420, height: 420 }); await sleep(200);
      const fc = await p.evaluate(() => {
        const r = document.querySelector('#face svg').getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height * 0.3, cornerX: r.left + 3, cornerY: r.top + 3 };
      });
      const zero = (v) => v.status === 'ready' && v.digits === '00:00.00' && v.title === 'Stopwatch';
      await p.mouse.click(fc.x, fc.y); await sleep(150); v = await view(p);
      t.check('a click on the face at zero starts it at once', v.status.startsWith('started'), v.status);
      await sleep(450); await p.mouse.click(fc.x, fc.y); const held = secs((await view(p)).digits); await sleep(100); v = await view(p);
      t.check('a click on the face while running stops it at once', v.status === 'stopped', v.status);
      await p.mouse.click(fc.x, fc.y); await sleep(150); v = await view(p);
      t.check('a click on the face while stopped part-way resumes it at once', v.status.startsWith('started') && secs(v.digits) > held, `${held} -> ${v.digits}`);
      await sleep(600); await p.mouse.click(fc.x, fc.y, { button: 'right' }); v = await view(p);
      t.check('right-click on the face while running flies back to zero and keeps running', flyback(v), JSON.stringify(v));
      await sleep(600); v = await view(p);
      t.check('...and the release of the right button does not stop it (still counting)', v.status.startsWith('started') && secs(v.digits) >= 0.5, v.digits);
      await p.keyboard.press('Space');
      await p.mouse.click(fc.x, fc.y, { button: 'right' }); await sleep(300); v = await view(p);
      t.check('right-click on the face while stopped part-way resets to zero (and does not resume it)', zero(v), JSON.stringify(v));
      await p.mouse.click(fc.x, fc.y, { button: 'right' }); await sleep(300); v = await view(p);
      t.check('right-click on the face at zero leaves it at zero (does not start it)', zero(v), JSON.stringify(v));
      await p.keyboard.press('Space'); await sleep(600); await p.mouse.click(210, 210, { button: 'right' }); v = await view(p);
      t.check('right-click on the readout (part of the face) also resets', flyback(v), JSON.stringify(v));
      await sleep(600);
      await p.mouse.click(fc.cornerX, fc.cornerY, { button: 'right' }); await sleep(300); v = await view(p);
      t.check('right-click in the face box corner, outside the disc, does nothing', v.status.startsWith('started') && secs(v.digits) >= 0.5, JSON.stringify(v));
      await revealControls(p); await p.mouse.click(box.gapX, box.gapY, { button: 'right' }); await sleep(300); v = await view(p);
      t.check('right-click in a gap of the controls does nothing', v.status.startsWith('started') && secs(v.digits) >= 0.5, JSON.stringify(v));
      {
        // A left click counts only if its own press was a primary press with no right-click in it,
        // so a click event that some touchpad might send with a right-click can't undo a flyback.
        await p.evaluate(() => {
          const f = document.getElementById('face'), r = f.getBoundingClientRect(), o = { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height * 0.3 };
          f.dispatchEvent(new PointerEvent('pointerdown', { ...o, button: 2 }));
          f.dispatchEvent(new MouseEvent('contextmenu', { ...o, button: 2 }));
          f.dispatchEvent(new MouseEvent('click', { ...o, button: 0 }));
        });
        v = await view(p);
        t.check('a click event straight after a right-click on the face does not stop the flyback', flyback(v), JSON.stringify(v));
      }
      {
        // --- the reset pusher on the rim at about 10:30: clicking it is the reset button, and it
        //     sinks in (a Web Animation on #pusherMove) on every reset.
        const pu = await p.evaluate(() => {
          const r = document.querySelector('#pusher .pusher-hit').getBoundingClientRect(), f = document.querySelector('#face svg').getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2, fx: f.left + f.width / 2, fy: f.top + f.height / 2, inBox: r.left >= f.left && r.top >= f.top };
        });
        t.check('pusher: drawn up and to the left of the centre (about 10:30), inside the face box', pu.x < pu.fx - 50 && pu.y < pu.fy - 50 && Math.abs((pu.fx - pu.x) - (pu.fy - pu.y)) < 4 && pu.inBox, JSON.stringify(pu));
        const animating = () => p.evaluate(() => document.getElementById('pusherMove').getAnimations().length > 0);
        await toReady(); await sleep(400);
        await p.keyboard.press('r'); t.check('pusher: R animates it', await animating());
        await p.keyboard.press('Space'); await sleep(600); await p.mouse.click(pu.x, pu.y); v = await view(p);
        t.check('pusher: a click on it while running flies back to zero and keeps running', flyback(v), JSON.stringify(v));
        t.check('pusher: ...and animates it', await animating());
        await sleep(400); t.check('pusher: the animation is over after 0.4 s', !(await animating()));
        await p.keyboard.press('Space'); await p.mouse.click(pu.x, pu.y); v = await view(p);
        t.check('pusher: a click on it while stopped resets to READY 00:00.00', zero(v), JSON.stringify(v));
        await sleep(300); await p.mouse.click(pu.x, pu.y); v = await view(p);
        t.check('pusher: a click on it at zero does not start it', zero(v), JSON.stringify(v));
      }
      t.check('a double-click on the face is just two clicks (start, then stop), not a reset', await (async () => {
        await toReady(); await p.mouse.move(0, 0); await sleep(800);
        await p.mouse.dblclick(fc.x, fc.y); await sleep(300); const w = await view(p);
        return w.status === 'stopped';
      })());
      await toReady();
      await p.mouse.move(0, 0); await sleep(800); await p.focus('#resetBtn'); await sleep(300); c = await ctl();
      t.check('overlay: keyboard focus in the controls reveals them', c.opacity === '1', c.opacity);
      await p.evaluate(() => document.activeElement.blur());
    }

    // --- layout invariants across window sizes
    const bad = [];
    for (const [w, h] of [[440, 620], [440, 500], [640, 300], [900, 150], [1280, 720], [1920, 1080], [260, 260], [150, 900], [80, 80], [500, 500]]) {
      await p.setViewportSize({ width: w, height: h }); await sleep(120);
      const i = await p.evaluate(() => {
        const f = document.getElementById('face').getBoundingClientRect(), c = document.getElementById('controls').getBoundingClientRect();
        const s = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui-scale'));
        const se = document.scrollingElement;
        const inView = (x) => x.left >= -0.5 && x.top >= -0.5 && x.right <= innerWidth + 0.5 && x.bottom <= innerHeight + 0.5;
        // The controls are overlaid on the clock: they must stay inside the face and the window.
        const inFace = c.left >= f.left - 0.5 && c.right <= f.right + 0.5 && c.top >= f.top - 0.5 && c.bottom <= f.bottom + 0.5;
        return { ok: inView(f) && inView(c) && inFace && se.scrollWidth <= innerWidth && se.scrollHeight <= innerHeight && f.width / s >= 199 };
      });
      if (!i.ok) bad.push(`${w}x${h}`);
    }
    t.check('layout: no scroll bars, clock fully visible and >= 200px, controls inside the clock (10 sizes)', bad.length === 0, bad.join(' ') || 'ok');

    await p.setViewportSize({ width: 420, height: 420 });

    // --- heartbeat: on localhost, each window sends HEAD manifest.json every 30 s so that
    //     "server.js --exit-when-idle" keeps running while a window is open; never on file://.
    //     Playwright's fake clock runs 61 s of the page's timers in an instant.
    {
      const hp = await ctx.newPage();
      await hp.clock.install();
      const beats = [];
      hp.on('response', (r) => { if (r.request().method() === 'HEAD') beats.push(`${r.status()} ${new globalThis.URL(r.url()).pathname}`); });
      await hp.goto(URL); await sleep(300);
      await hp.clock.runFor(61000); await sleep(500);
      await hp.close();
      if (target.mode === 'server') {
        t.check('heartbeat: HEAD manifest.json every 30 s (2 in 61 s), answered 200', beats.length === 2 && beats.every((b) => b === '200 /manifest.json'), beats.join(', ') || 'none');
      } else {
        t.check('heartbeat: none in file mode (no server to keep alive)', beats.length === 0, beats.join(', ') || 'none');
      }
    }

    // --- service worker registration: a spy, installed before app.js runs, records every
    //     navigator.serviceWorker.register() call. File mode must make none (browsers refuse
    //     service workers on file://, so app.js must not even try). Server mode must make
    //     exactly one, for sw.js, which also shows the spy really sees calls.
    //     (Asking getRegistrations() instead can't tell: on file:// it always throws.)
    {
      const sp = await ctx.newPage();
      await sp.addInitScript(() => {
        window.__swRegisterCalls = [];
        const orig = ServiceWorkerContainer.prototype.register;
        ServiceWorkerContainer.prototype.register = function (url, ...rest) {
          window.__swRegisterCalls.push(String(url));
          return orig.call(this, url, ...rest);
        };
      });
      await sp.goto(URL); await sleep(500);
      const calls = await sp.evaluate(() => window.__swRegisterCalls);
      await sp.close();
      if (target.mode === 'server') {
        t.check('server mode: app.js registers the service worker once (sw.js)', calls.length === 1 && calls[0] === 'sw.js', JSON.stringify(calls));
      } else {
        t.check('file mode: app.js never calls serviceWorker.register()', calls.length === 0, JSON.stringify(calls));
      }
    }

    // --- the "Install as an app" button: shown only after the browser's beforeinstallprompt
    //     (which Chromium fires only when the page is installable and not installed yet).
    //     The browser's real offer and dialog can't be driven from this headless suite, so
    //     stand-in events are used: offer() sends one whose prompt() counts its calls, and
    //     choose() answers its dialog. The real offer is checked in app-window.js.
    {
      await p.close(); p = await open();
      const btn = () => p.evaluate(() => {
        const b = document.getElementById('installBtn');
        return { hidden: b.hidden && getComputedStyle(b).display === 'none', focused: document.activeElement === b, focusId: document.activeElement.id, prompts: window.__prompts || 0 };
      });
      const offer = (blocked = false) => p.evaluate((blocked) => {
        window.__prompts = window.__prompts || 0;
        const e = new Event('beforeinstallprompt');
        e.userChoice = new Promise((r) => { window.__choose = r; });
        e.prompt = () => { window.__prompts++; return blocked ? Promise.reject(new DOMException('needs a user gesture', 'NotAllowedError')) : Promise.resolve(); };
        dispatchEvent(e);
      }, blocked);
      const choose = (outcome) => p.evaluate((outcome) => window.__choose({ outcome }), outcome);
      const rects = () => p.evaluate(() => ['startBtn', 'resetBtn', 'fsBtn', 'installBtn'].map((id) => {
        const r = document.getElementById(id).getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round);
      }));
      let s = await btn();
      t.check('install button: hidden while the browser has made no offer', s.hidden);

      await revealControls(p); const before = await rects();
      await offer(); await revealControls(p); const after = await rects();
      const [fsR, inR] = [after[2], after[3]];
      t.check('install button: shown after an offer, right after fullscreen; the other three buttons do not move',
        !(await btn()).hidden && inR[0] >= fsR[2] && inR[1] === fsR[1] && JSON.stringify(before.slice(0, 3)) === JSON.stringify(after.slice(0, 3)), JSON.stringify(after));

      const badSizes = [];
      for (const [w, h] of [[440, 620], [440, 500], [640, 300], [900, 150], [1280, 720], [1920, 1080], [260, 260], [150, 900], [80, 80], [500, 500]]) {
        await p.setViewportSize({ width: w, height: h }); await sleep(120);
        const ok = await p.evaluate(() => {
          const b = document.getElementById('installBtn').getBoundingClientRect(), f = document.getElementById('face').getBoundingClientRect();
          return b.width > 0 && b.left >= f.left - 0.5 && b.right <= f.right + 0.5 && b.top >= f.top - 0.5 && b.bottom <= f.bottom + 0.5 && b.right <= innerWidth + 0.5 && b.bottom <= innerHeight + 0.5;
        });
        if (!ok) badSizes.push(`${w}x${h}`);
      }
      await p.setViewportSize({ width: 420, height: 420 }); await sleep(150);
      t.check('install button: inside the clock and the window while shown (10 sizes)', badSizes.length === 0, badSizes.join(' ') || 'ok');

      await revealControls(p); await p.click('#installBtn'); await p.click('#installBtn'); s = await btn(); v = await view(p);
      t.check('install button: a click opens the dialog once (a second click while it is open does nothing), the button stays, the stopwatch is untouched',
        s.prompts === 1 && !s.hidden && v.status === 'ready', `prompts=${s.prompts} ${v.status}`);

      await choose('dismissed'); await offer();            // Chromium sends a new offer when the dialog is cancelled
      await p.focus('#installBtn'); await p.keyboard.press('Enter'); const opened = (await btn()).prompts;
      await choose('dismissed'); await offer(); await sleep(1300); s = await btn();
      t.check('install button: keyboard: Enter opens the dialog; after a cancel the button is still there with focus', opened === 2 && !s.hidden && s.focused, `prompts=${opened} focus=${s.focusId}`);

      await offer(true); await revealControls(p); await p.click('#installBtn'); await sleep(100); const kept = await btn();
      await p.click('#installBtn'); await sleep(100); s = await btn();
      t.check('install button: if the browser refuses to open the dialog, the button stays and the offer can be tried again', !kept.hidden && kept.prompts === 3 && s.prompts === 4 && !s.hidden, `prompts=${kept.prompts},${s.prompts}`);

      await offer(); await p.click('#installBtn'); await choose('dismissed'); await sleep(1300); s = await btn();
      t.check('install button: a cancel that brings no new offer hides the button (it would do nothing)', s.hidden);

      await offer(); await p.focus('#installBtn'); await p.evaluate(() => dispatchEvent(new Event('appinstalled'))); s = await btn();
      const c = await p.evaluate(() => getComputedStyle(document.getElementById('controls')).opacity);
      t.check('install button: once installed it hides; keyboard focus moves to the fullscreen button, so the controls stay shown', s.hidden && s.focusId === 'fsBtn' && c === '1', `focus=${s.focusId} opacity=${c}`);
      await p.evaluate(() => document.activeElement.blur());
    }

    if (target.mode === 'server') {
      // --- the page is app/stopwatch.html: "/" serves it, and the manifest's start_url and
      //     shortcut point at it by name (so they also work on servers without that default)
      // Fetched from the test (Node), not the page: the deliberate index.html 404 would
      // otherwise show up as a console error in the page.
      const pages = await (async (base) => {
        const isApp = async (u) => { const r = await fetch(u); return r.ok && (await r.text()).includes('id="face"'); };
        const m = await (await fetch(new globalThis.URL('manifest.json', base))).json();
        const resolve = (u) => new globalThis.URL(u, new globalThis.URL('manifest.json', base)).href;
        return {
          root: await isApp(base),
          byName: await isApp(new globalThis.URL('stopwatch.html', base)),
          noIndexHtml: (await fetch(new globalThis.URL('index.html', base))).status,
          startUrl: m.start_url, start: await isApp(resolve(m.start_url)),
          shortcuts: await Promise.all(m.shortcuts.map((s) => isApp(resolve(s.url)))),
          id: m.id,
        };
      })(URL);
      t.check('"/" serves the app page (stopwatch.html); there is no index.html', pages.root && pages.byName && pages.noIndexHtml === 404, JSON.stringify(pages));
      t.check('manifest start_url and its shortcut point at stopwatch.html and load', pages.startUrl === './stopwatch.html' && pages.start && pages.shortcuts.length === 1 && pages.shortcuts.every(Boolean), JSON.stringify(pages));
      t.check('manifest id unchanged ("./"), so an installed copy stays the same app', pages.id === './', pages.id);

      // --- an update, then an offline start: the cached page must be the updated one.
      //     A copy of the app is served so the test can "update" it: the page and app.js
      //     change together (the new app.js reports which page it found itself in).
      //     Then, with the server stopped, the app is started the way the installed app's
      //     "Start now" shortcut starts it. An old cached page with the new app.js fails here.
      {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stopwatch-update-test-'));
        fs.cpSync(path.join(ROOT, 'app'), path.join(tmp, 'app'), { recursive: true });
        fs.copyFileSync(path.join(ROOT, 'server.js'), path.join(tmp, 'server.js'));
        const port = await freePort();
        const srv2 = await startServer(port, tmp);
        const u = `http://localhost:${port}/`;
        // After editing, the file's time is set a minute ahead: server.js compares times in whole
        // seconds, so an edit within the same second as the first load would be answered "304 Not Modified".
        const edit = (f, fn) => {
          const file = path.join(tmp, 'app', f);
          fs.writeFileSync(file, fn(fs.readFileSync(file, 'utf8')));
          const later = new Date(Date.now() + 60000); fs.utimesSync(file, later, later);
        };
        const up = await ctx.newPage();
        try {
          await up.goto(u + 'stopwatch.html');                                   // first visit: service worker installs and precaches
          await up.evaluate(() => navigator.serviceWorker.ready); await sleep(300);
          edit('stopwatch.html', (s) => s.replace('<body>', '<body data-page="updated">'));
          edit('app.js', (s) => s + "\ndocument.body.dataset.found = document.body.dataset.page || 'old page';\n");
          await up.goto(u + 'stopwatch.html'); await sleep(500);                 // one online load of the update
          srv2.kill(); await sleep(400);
          const r = await up.goto(u + 'stopwatch.html?autostart=1').catch(() => null); await sleep(300);
          const found = r ? await up.evaluate(() => document.body.dataset.found) : 'page did not load';
          v = r ? await view(up) : {};
          t.check('offline after an update: the cached page is the updated one, and the shortcut URL starts the stopwatch',
            !!r && r.status() === 200 && found === 'updated' && String(v.status).startsWith('started'), `${found}; ${v.status}`);
          const r2 = await up.goto(u).catch(() => null);
          t.check('offline after an update: "/" gives the same updated page', !!r2 && (await up.evaluate(() => document.body.dataset.found)) === 'updated');
        } finally {
          srv2.kill(); await up.close(); fs.rmSync(tmp, { recursive: true, force: true });
        }
      }

      // --- offline: server stopped, reload served from the service-worker cache
      await p.goto(URL);
      await p.evaluate(() => navigator.serviceWorker.ready); await sleep(300);
      target.stop(); await sleep(400);
      const r = await p.reload().catch(() => null);
      t.check('offline: reload served from the service-worker cache (HTTP 200)', !!r && r.status() === 200, r && r.status());
    }
    t.check('no console warnings or errors during the run', consoleMsgs.length === 0, consoleMsgs.slice(0, 3).join(' | ') || 'none');
  } catch (e) {
    t.check('test run completed without exceptions', false, e.message);
  } finally {
    await b.close(); target.stop();
  }
  process.exit(t.finish(errs) ? 1 : 0);
})();
