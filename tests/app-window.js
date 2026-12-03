'use strict';
// Real app-mode window (chromium --app=URL), headed: needs a display, and
// briefly opens real windows. Run with `npm run test:headed`.
// Checks "closing stops the stopwatch" end to end, that the page can close its
// own window, and the install button with the browser's real offer.
// Adapted from the countdown timer's app-window.js.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium, sleep, startTarget, launchOptions, reporter, view } = require('./lib');

(async () => {
  if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    console.log('\n== app-window ==\nSKIP  no display (set DISPLAY or WAYLAND_DISPLAY)');
    process.exit(0);
  }
  const target = await startTarget();
  const { URL } = target;
  const t = reporter(`app-window [${target.mode}]`);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'stopwatch-test-profile-'));
  const launch = (u) => chromium.launchPersistentContext(profile, launchOptions({ headless: false, args: [`--app=${u}`] }));
  const appPage = async (ctx) => {
    for (let i = 0; i < 50; i++) { const p = ctx.pages().find((x) => x.url().startsWith(URL)); if (p) return p; await sleep(100); }
    throw new Error('app window did not appear');
  };
  let ctx;
  try {
    ctx = await launch(URL + '?autostart=1'); let p = await appPage(ctx); await sleep(1500);
    let v = await view(p); t.check('app window starts the stopwatch from ?autostart=1', v.status.startsWith('started'), v.digits);
    // The install button, with the browser's real offer (beforeinstallprompt) instead of the
    // stand-ins in regress.js: in a fresh profile the app isn't installed, so a served page
    // must get the offer; a file:// page never does.
    const offered = await p.evaluate(async () => {
      for (let i = 0; i < 30; i++) { if (!document.getElementById('installBtn').hidden) return true; await new Promise((r) => setTimeout(r, 100)); }
      return false;
    });
    if (target.mode === 'server') t.check('install button: shown in the app window once the real browser offers to install', offered);
    else t.check('install button: never shown in the app window on file:// (not installable)', !offered);
    t.check('app window has a single history entry', (await p.evaluate(() => history.length)) === 1);
    await p.reload(); await sleep(400); v = await view(p);
    t.check('reload keeps the stopwatch running', v.status.startsWith('started'), v.status);
    await ctx.close();

    ctx = await launch(URL); p = await appPage(ctx); await sleep(500); v = await view(p);
    t.check('quit Chromium + relaunch -> READY 00:00.00', v.status === 'ready' && v.digits === '00:00.00', JSON.stringify(v));
    await p.keyboard.press('Space'); await sleep(1200);
    await p.evaluate(() => window.close()); await sleep(600);
    t.check('window.close() closes the app window', p.isClosed());
    await ctx.close();

    ctx = await launch(URL); p = await appPage(ctx); await sleep(500); v = await view(p);
    t.check('relaunch after window.close() -> READY', v.status === 'ready', JSON.stringify(v));
  } catch (e) {
    t.check('test run completed without exceptions', false, e.message);
  } finally {
    if (ctx) await ctx.close().catch(() => {});
    target.stop(); fs.rmSync(profile, { recursive: true, force: true });
  }
  process.exit(t.finish() ? 1 : 0);
})();
