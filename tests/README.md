# Tests

Browser tests for the stopwatch, driven by [Playwright](https://playwright.dev/) (Apache-2.0), adapted from the countdown timer's.
They're an **optional developer tool**: the app itself has no dependencies, and nothing here is needed to run it.

Every app suite runs twice: against the default **file** version (`file://…/app/stopwatch.html`, what `./stopwatch` opens)
and against the **server** version (what `./stopwatch --server` opens). For the server runs, each suite starts its
own `server.js` on a free port, so it doesn't clash with a server you already have running on 8775. Every run starts
with clean browser storage.

To run a single suite in one mode, set `STOPWATCH_TEST_MODE` to `file` or `server` (the default), e.g.
`STOPWATCH_TEST_MODE=file node regress.js`.

## Setup (once)

1. **Node.js and npm.** On Kubuntu:
   ```bash
   sudo apt install nodejs npm
   ```
   Check the version with `node --version`. Playwright needs a reasonably current Node.js; see
   [Playwright's system requirements](https://playwright.dev/docs/intro#system-requirements).

2. **Install the exact Playwright version** recorded in `package-lock.json`:
   ```bash
   cd tests && npm ci
   ```
   `npm ci` installs exactly what the lockfile lists into `tests/node_modules/` and never edits the lockfile
   ([npm docs](https://docs.npmjs.com/cli/commands/npm-ci)).

3. **Download Playwright's Chromium build** into `~/.cache/ms-playwright/`
   ([Playwright docs: browsers](https://playwright.dev/docs/browsers)):
   ```bash
   npx playwright install chromium
   ```
   - `npx` runs the `playwright` command installed by step 2.
   - `install chromium` downloads only Chromium, not Firefox or WebKit.
   - If Chromium later fails to start because of missing system libraries, `npx playwright install --with-deps chromium`
     also installs them with `apt`, which asks for `sudo`.

## Running

From the `tests/` directory, run the headless suites in both modes:
```bash
npm test
```
Also run the suite that opens real Chromium windows (`app-window.js`). It needs a desktop session (Xvfb works):
```bash
npm run test:headed
```
Each suite prints `PASS`/`FAIL` per check, and the run exits non-zero if anything failed.

To use a different Chromium binary instead of Playwright's own, set `CHROMIUM_PATH`, e.g.
`CHROMIUM_PATH=/snap/bin/chromium npm test`. This is untested: I'm guessing the snap's sandboxing may get in the way.

## What's covered

| Suite | Checks |
|---|---|
| `regress.js` | **Stopwatch:** `?autostart=1` (and the parameter stripped from the address), `STARTED <time>` status, counting up, window title (whole seconds; while running it leads the face by up to a second and never lags, `?titlelead=0` makes it match the face, and stopped it shows the exact second), Space stops and resumes from the stopped time, a reload keeps a stopped time, `Esc`/`R`/⟲ while running fly back to zero and keep running; while stopped they reset to `READY 00:00.00`. **Hands:** all at 12 at zero; angles and digits at 4:30, 1:30:00, 2:45:15 and exactly 1:00:00; all three turn clockwise. **Closing stops it:** close and reopen gives READY, a reload keeps it running, a second window is independent, nothing in `localStorage`. **Controls overlay:** hidden until hover or focus, only as big as the controls, clicks outside it start/stop, clicks on a control or a gap don't. **Right-click on the face:** the same as ⟲: while running it flies back to zero and keeps running (the button's release doesn't stop it, and a click event straight after a right-click is ignored); while stopped part-way it resets to `READY 00:00.00`; at zero it doesn't start it; on the readout too; in the window margin, the face box's corner outside the disc, or a gap of the controls it does nothing. Left clicks on the face start, stop and resume at once, and a double-click is just two clicks. **Reset pusher:** at about 10:30 inside the face box; a click on it flies back while running, resets to `READY 00:00.00` while stopped, doesn't start it at zero; `R` and a click animate it, and the animation ends within 0.4 s. **Install button** (stand-in events, as in the countdown timer's tests). **Layout:** 10 window sizes. **Heartbeat:** in server mode only. **Service worker:** registered once in server mode, never in file mode. **Server mode:** `/` serves `stopwatch.html`, manifest `id`, `start_url` and its shortcut; offline reload from the cache; after an update, an offline start by the shortcut URL gets the updated page. **Both:** no console warnings or errors. |
| `lockdown.js` | Right-click (on the face and on both buttons), dragging and 23 browser shortcuts are cancelled. The app's own keys (`Space`, `R`, `Enter`, `Esc`), `Tab`, `Enter` and `Space` on a focused button still work. |
| `app-window.js` | A real `chromium --app=…` window: a reload keeps the time; quitting and relaunching gives READY; `window.close()`. **Install button with the browser's real offer:** shown in server mode, never on `file://`. |
| `launcher.js` | The `./stopwatch` launcher, with stand-in browsers that record their arguments (no real browser): file URL by default; `--server` URL and port; `--start`; `--title-lead` (remembered for later runs, under `$XDG_CONFIG_HOME`; polite messages for a bad value given or saved); percent-encoding of paths with spaces/non-ASCII; no Chromium profile of its own; polite errors for an unknown option, a duration, and no browser; `--help`. `server.js`: polite errors; `--server` starts it with `--exit-when-idle 3m`; it exits by itself after an idle spell. Runs once (not per mode). |

Compared with the countdown timer's tests, `sound.js` and `launcher-chime.js` are gone: a stopwatch makes no sound.

**Not covered automatically:** whether Chromium itself skips its shortcuts (`Ctrl+S`, `F5`, …) once the page cancels them.
Playwright's injected keys never trigger Chromium's own shortcuts, even without the lock-down, so check that by hand
with a real keyboard. The page code that cancels them is the countdown timer's, where it was checked by hand.
