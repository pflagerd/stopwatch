'use strict';
// Kiosk-style lock-down: right-click, dragging and browser shortcuts are
// cancelled, while the app's own keys, Tab and Enter-on-buttons still work.
// Headless. Adapted from the countdown timer's lockdown.js (no time fields here).
//
// Note: this checks the page side only (the page receives each key and cancels
// its default). Playwright's injected keys never trigger Chromium's own
// shortcuts, even without the lock-down, so whether Chromium actually skips
// e.g. Ctrl+S has to be checked by hand with a real keyboard.
const { chromium, sleep, startTarget, launchOptions, reporter, view, revealControls } = require('./lib');

const BLOCKED = ['Control+s', 'Control+p', 'Control+r', 'F5', 'Control+Equal', 'Control+Minus', 'Control+0', 'Control+f', 'Control+u',
  'F12', 'Control+Shift+i', 'Control+a', 'Alt+ArrowLeft', 'Backspace', 'F11', 'Control+t', 'Control+n', 'Control+w',
  'Control+Shift+r', 'F1', 'F3', 'F7', 'Alt+Home'];

(async () => {
  const target = await startTarget();
  const { URL } = target;
  const t = reporter(`lockdown [${target.mode}]`);
  const b = await chromium.launch(launchOptions());
  const p = await b.newPage({ viewport: { width: 420, height: 420 } });
  const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  try {
    await p.goto(URL);
    // Record defaultPrevented at the end of dispatch (bubble phase on window, after the app's handlers).
    await p.evaluate(() => {
      window.__log = [];
      for (const type of ['keydown', 'contextmenu', 'dragstart']) {
        addEventListener(type, (e) => window.__log.push({ type, key: e.key, prevented: e.defaultPrevented }));
      }
    });
    const last = () => p.evaluate(() => window.__log[window.__log.length - 1]);
    let v, l;

    // 1. browser shortcuts
    const notBlocked = [];
    for (const k of BLOCKED) { await p.keyboard.press(k); l = await last(); if (!(l && l.type === 'keydown' && l.prevented)) notBlocked.push(k); }
    t.check(`${BLOCKED.length} browser shortcuts have their default cancelled`, notBlocked.length === 0, notBlocked.join(' ') || 'all');
    v = await view(p);
    t.check('...and none of them started the stopwatch', v.status === 'ready', v.status);

    // 2. right-click and dragging
    for (const sel of ['#face', '#startBtn', '#resetBtn']) {
      await revealControls(p);
      await p.click(sel, { button: 'right' }); l = await last();
      t.check(`right-click on ${sel}: context menu cancelled`, l.type === 'contextmenu' && l.prevented);
    }
    await p.evaluate(() => document.getElementById('face').dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true })));
    l = await last(); t.check('dragstart cancelled', l.type === 'dragstart' && l.prevented);
    await p.click('#face', { button: 'right' }); v = await view(p);
    t.check('right-click does not start the stopwatch', v.status === 'ready', v.status);

    // 3. the app's own shortcuts still work
    await p.evaluate(() => document.activeElement.blur());
    await p.keyboard.press('Space'); await sleep(1200); v = await view(p); t.check('Space starts', v.status.startsWith('started'), v.status);
    await p.keyboard.press('Space'); v = await view(p); t.check('Space stops', v.status === 'stopped', v.status);
    await p.keyboard.press('r'); v = await view(p); t.check('R resets to zero', v.status === 'ready' && v.digits === '00:00.00', v.digits);
    await p.keyboard.press('Enter'); await sleep(300); v = await view(p); t.check('Enter (no button focused) starts', v.status.startsWith('started'), v.status);
    // Esc while running is a flyback reset: back to zero, still running; Space then stops it.
    await p.keyboard.press('Escape'); v = await view(p); t.check('Esc resets to zero (while running it keeps running)', v.status.startsWith('started') && v.digits.startsWith('00:00.'), JSON.stringify(v));
    await p.keyboard.press('Space'); await p.keyboard.press('r');

    // 4. Tab, and Enter / Space on a focused button
    await p.keyboard.press('Tab'); l = await last();
    const focused = await p.evaluate(() => document.activeElement.id || document.activeElement.tagName);
    t.check('Tab moves focus', !l.prevented && focused !== 'BODY', focused);
    await p.focus('#startBtn'); await p.keyboard.press('Enter'); await sleep(300); v = await view(p);
    t.check('Enter on the focused start button presses it once (starts)', v.status.startsWith('started'), JSON.stringify(v));
    await p.keyboard.press('Enter'); v = await view(p); t.check('...and again (stops)', v.status === 'stopped', v.status);
    await p.focus('#resetBtn'); await p.keyboard.press('Enter'); v = await view(p);
    t.check('Enter on the focused reset button resets', v.status === 'ready' && v.digits === '00:00.00', JSON.stringify(v));
    await p.focus('#resetBtn'); await p.keyboard.press('Space'); await sleep(300); v = await view(p);
    t.check('Space on a focused button starts/stops the stopwatch, not the button', v.status.startsWith('started'), JSON.stringify(v));
    await p.keyboard.press('r');
  } catch (e) {
    t.check('test run completed without exceptions', false, e.message);
  } finally {
    await b.close(); target.stop();
  }
  process.exit(t.finish(errs) ? 1 : 0);
})();
