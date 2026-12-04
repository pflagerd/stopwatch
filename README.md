# Stopwatch

A small, dependency-free stopwatch you can install as a PWA (Progressive Web App). It runs in a chrome-less browser window.

It is built on the design and look of [countdown-timer](https://github.com/pflagerd/countdown-timer): the same clock face, colours, hover controls, launcher, server and tests. Where the two differ, it's because a stopwatch counts **up from zero** and has no end.

- **Analog face: an ordinary clock, started at zero hour.** The outer ring has minute ticks labelled 0–55, and an inner ring has small hour numerals 0–11, numbered clockwise with 0 at the top. All three hands show time *elapsed*, move **clockwise**, and all point at 12 when the stopwatch is at zero:
  - **little hand:** hours elapsed, one turn per 12 h, read against the inner hour numerals.
  - **big hand** (the one with the knob): minutes elapsed within the hour, one turn per hour. The coloured arc from 12 o'clock to it is the time elapsed in the current hour. A faint full ring means more than an hour has passed.
  - **sweep hand** (thin, coral): seconds elapsed within the minute, one turn per minute.

  The hands start at the edge of the central readout instead of at a pivot in the middle, so they never cover the digits.
- **Reset pusher** on the rim at about 10:30, like the reset button on a mechanical stopwatch, drawn in the dial's own greys. It sinks into the case and springs back on every reset, whatever started it (⟲, a click on the pusher, a right-click on the face, `R`, `Esc`). Clicking it resets, like ⟲. With *reduce motion* set on the desktop it doesn't move; its cap flashes the accent colour instead.
- **Digital readout** in the centre of the face: `MM:SS` with hundredths in smaller digits (`03:27.45`), or `H:MM:SS.cc` from an hour on.
- **Thin progress bar** just below the readout. It fills once a minute, in step with the sweep hand. (In the countdown timer it shows progress towards the end; a stopwatch has no end.)
- **Status line:** `READY` at zero, `STARTED 9:02 PM` while running (the time it was started, or last reset while running), `STOPPED` when stopped part-way.
- **Screen Wake Lock** while it runs, so the display doesn't go to sleep.
- **Closing the app stops the stopwatch; a reload doesn't.** Its state lives in [`sessionStorage`](https://html.spec.whatwg.org/multipage/webstorage.html#the-sessionstorage-attribute), which survives a reload of the same window but is discarded when the window closes. The next launch starts at **READY 00:00.00**. Nothing is kept in `localStorage`: a stopwatch has no settings to remember.
- **Works offline** once it's installed. The service worker serves the cached app when the local server isn't running.
- **Just the clock; controls on hover**, as in the countdown timer:
  - **Showing the controls:** they appear over the bottom of the clock while the pointer is over it, or when `Tab` moves keyboard focus into them. They fade out about 0.3 s after the pointer leaves.
  - **Clicking:** a click anywhere else in the window starts or stops the stopwatch, except on the reset pusher, which resets it. A click on a control, or in the gaps between controls, never does.
  - **Right-clicking the clock face** is the ⟲ button, as are the reset pusher, `R` and `Esc`. While it's running, a reset is a **flyback**: the time jumps back to zero and it keeps running. While it's stopped, a reset goes back to `READY 00:00.00` and it stays stopped. Every left click on the face starts or stops it at once; a double-click is just two clicks. The face is the round dial, readout included; a right-click outside it (the window's margins and corners) does nothing. On a touch screen I believe Chromium treats a long press as a right-click, so a long press on the face would reset it too; that's untested.
  - **What they are:** icon buttons ▶/❚❚ start/stop, ⟲ reset to zero, ⛶ fullscreen, each with a tooltip naming its keyboard shortcut.
  - **Install button (⤓), only when it applies:** as in the countdown timer, it appears to the right of the fullscreen button when the browser reports that the page can be installed and isn't installed yet.
- **Locked down like a kiosk**, exactly as the countdown timer: the right-click menu, dragging, and browser shortcuts such as `Ctrl+S`, `Ctrl+P`, `F5`/`Ctrl+R`, zoom, `Ctrl+F` and `F12` are cancelled. `Tab`/`Shift+Tab` and `Enter` on a focused button still work. Shortcuts the window manager handles first (e.g. `Alt+F4`) can't be blocked by a web page.
- **The clock never disappears:** below 200 px the whole UI scales down to fit instead of scrolling.
- **Themes:** dark and light, following `prefers-color-scheme`.

No build step, no npm packages, no frameworks. By default the only requirement is a Chromium-family browser. [Node.js](https://nodejs.org/) is needed only for the optional local server (`./stopwatch --server`, which runs `server.js` using only Node's built-in modules). On Kubuntu: `sudo apt install nodejs`.

## Quick start

```bash
./stopwatch
```

Opens the stopwatch **straight from `app/stopwatch.html`** in an app-mode window, which has no tabs, address bar or toolbar. No server is involved.

```bash
./stopwatch --start
```

Opens the window and starts the stopwatch immediately. `./stopwatch --help` shows the usage.

### Two ways to run it

| | `./stopwatch` (default) | `./stopwatch --server` |
|---|---|---|
| Opens | `file://…/app/stopwatch.html` | `http://localhost:8775/`, served by `server.js` |
| Needs | only Chromium | Chromium and Node.js |
| Installable as a Chrome app | No: Chrome only installs apps served over HTTPS or `localhost` ([install criteria](https://web.dev/articles/install-criteria)) | Yes (see below) |
| Offline cache (service worker) | Not used; browsers don't allow service workers on `file://` | Yes |

Options combine in any order, e.g. `./stopwatch --server --start`.

**Snap Chromium (Kubuntu's default):** as with the countdown timer, keep the repo somewhere that isn't inside a hidden folder. As I read the snap [`home` interface](https://snapcraft.io/docs/home-interface), snaps can only read non-hidden files in your home directory.

Environment overrides for `./stopwatch`:

| Variable | Default | Purpose |
|---|---|---|
| `STOPWATCH_BROWSER` | first one found of `chromium`, `chromium-browser`, `google-chrome-stable`, `google-chrome`, `brave-browser`, `microsoft-edge` | Browser executable |
| `STOPWATCH_SIZE` | `420,420` | Initial window `WIDTH,HEIGHT` in pixels |
| `STOPWATCH_PORT` | `8775` | Port for `--server`. Deliberately not the countdown timer's `8765`, so both servers can run at once. The origin includes the port, so a different port is a different app with a separate install. |

### What the launcher actually runs

```bash
chromium --app=file:///path/to/stopwatch/app/stopwatch.html --window-size=420,420
```

- `--app=URL`: a window with no tabs or address bar. The path is percent-encoded, so folders with spaces or non-ASCII names work.
- `--window-size=W,H`: initial window size.

Both are defined, with a comment explaining each, in Chromium's [`chrome/common/chrome_switches.h`](https://source.chromium.org/chromium/chromium/src/+/main:chrome/common/chrome_switches.h) (search for `kApp` and `kWindowSize`). Caveat, as in the countdown timer: if Chromium is already running, the new command is handed to the existing browser process. `--app` is honoured in that case, but I'm not sure every browser-wide switch is; I haven't checked whether `--window-size` is.

**Unlike the countdown timer, there's no Chromium profile of its own.** The countdown timer runs in its own profile only so that its chime may play without a click (`--autoplay-policy=no-user-gesture-required`). A stopwatch makes no sound, so it opens in your normal Chromium profile, and there's no `STOPWATCH_PROFILE`.

With `--server`, it first starts the server if nothing is listening on the port yet:

```bash
node server.js --port 8775 --quiet --exit-when-idle 3m
```

- `--port 8775` is the TCP port to listen on.
- `--bind` (default `127.0.0.1`) is the address to listen on. The default means only this machine can connect.
- `--quiet` stops per-request logging. `--help` lists the options.
- `--exit-when-idle 3m` makes the server exit after 3 minutes with no requests. While a window is open, the page sends a tiny `HEAD manifest.json` every 30 seconds, so the server stops about 3 minutes after the last stopwatch window closes. To stop it sooner: `pkill -f 'server.js --port 8775'` (`-f` matches the whole command line, not just the process name `node`; see [pkill(1)](https://man7.org/linux/man-pages/man1/pkill.1.html)).

`server.js` is the countdown timer's server with the names changed: built only on Node's built-in [`http`](https://nodejs.org/api/http.html) and [`fs`](https://nodejs.org/api/fs.html) modules, serving `app/` with explicit file types and `Cache-Control: no-cache`. It serves `app/stopwatch.html` for the folder address (there is no `index.html`).

### Installing it as a PWA (server mode only)

1. Open the app once, either with `./stopwatch --server` or by visiting `http://localhost:8775/` (with `server.js` running) in Chromium.
2. Install it with the ⤓ button in the hover controls, or from a normal browser window's menu (**⋮ → Cast, save and share → Install page as app…**; the wording varies between Chromium versions).

The manifest declares one shortcut, **"Start now"**, which opens the stopwatch already running. As with the countdown timer's shortcuts, I *believe* Chromium on Linux turns it into a right-click action on the launcher entry; the countdown timer's notes record that Chrome writes manifest shortcuts as `Desktop Action`s in the `.desktop` file.

**Why plain HTTP is OK:** service workers need a [secure context](https://www.w3.org/TR/secure-contexts/), and `http://localhost` counts as a ["potentially trustworthy" origin](https://www.w3.org/TR/secure-contexts/#is-origin-trustworthy).

## Using it

| Action | Mouse | Keyboard |
|---|---|---|
| Start / stop / resume | click anywhere outside the controls, or ▶ / ❚❚ | `Space` (or `Enter` when no button has focus) |
| Reset to zero (while running: flyback, it keeps running) | ⟲, the pusher at 10:30, or right-click the clock face | `R` / `Esc` |
| Show the controls | hover over the clock | `Tab` |
| Fullscreen | ⛶ | `F` |
| Install as an app (shown only when possible and not yet installed) | ⤓ | |

The page also accepts `?autostart=1` (`http://localhost:8775/?autostart=1`), and `?titlelead=MS` (`./stopwatch --title-lead MS`), which sets how many milliseconds early the window title shows each new second (default 180; see below). The launcher remembers the last `--title-lead`, in `~/.config/stopwatch/title-lead`; delete that file to go back to the default. They're removed from the address after they're applied, so a reload doesn't restart the stopwatch.

## Layout

```
stopwatch          launcher (bash): opens app/stopwatch.html in an app-mode window; --server starts server.js and uses http://localhost
server.js          static file server for ./app (Node.js built-in modules only)
app/
  stopwatch.html   markup: SVG face + HTML readout overlaid in its centre
  styles.css       theming via CSS custom properties; sizes use container-query units
  app.js           state machine, rendering, wake lock, persistence
  sw.js            service worker (network-first, cache fallback)
  manifest.json    PWA manifest
  icons/           SVG sources + PNGs (192, 512, maskable 512)
tests/             optional Playwright browser tests (see tests/README.md)
```

## Design notes

- **Timing:** while running, the app stores `startAt`, the epoch time the stopwatch would have started at had it never been stopped, and computes `elapsed = now − startAt` on every frame. Stopping stores the elapsed time; resuming sets `startAt = now − elapsed`. It never increments a counter, so a throttled timer, a hidden window or a reload can't make it drift. The flip side: it follows the computer's clock, so if the clock is changed while the stopwatch runs, the reading jumps by the same amount (it never goes below zero). `performance.now()` would avoid that, but it restarts from zero on a reload, which would lose the time. The countdown timer makes the same choice.
- **Rounding:** always down, as stopwatches do: it reads `00:00.99` until a full second has passed.
- **Display updates** use `requestAnimationFrame`, which pauses while the window is hidden and resumes when it's shown; the window title (whole seconds only) is also refreshed once a second. While running, the title is set 180 ms early: Chromium passes a new title to the window about 200 ms late (its `kUIUpdateCoalescingTime`), and 180 ms is what looked best by eye on Kubuntu with KDE Plasma on Wayland. Without it, the title bar visibly lags the face.
- **Wake Lock:** uses the [Screen Wake Lock API](https://www.w3.org/TR/screen-wake-lock/) while it runs. The browser releases the lock when the window is hidden, and the app takes it again when it becomes visible.
- **Multiple windows:** each window is an independent stopwatch.
- **Regenerating icons:** the PNGs were rendered from the SVGs with `rsvg-convert` from `librsvg2-bin` (librsvg 2.58), e.g. `rsvg-convert -w 512 icon.svg > icon-512.png`. Here `-w 512` sets the output width in pixels (height follows the aspect ratio); see `rsvg-convert --help`. The SVGs give the arc's dash lengths in user units rather than with `pathLength`, because this librsvg ignored `pathLength` when I tried it. Bump `VERSION` in `sw.js` after changing them.

## Tests

Optional browser tests (Playwright) live in [`tests/`](tests/README.md), adapted from the countdown timer's.

## License

[MIT](LICENSE) © 2026 Daniel Pflager
