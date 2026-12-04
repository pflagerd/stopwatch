'use strict';
// The ./stopwatch launcher, with a stand-in "browser" that records the
// arguments it's given (no real browser needed). Checks URLs, options and
// errors, and server.js's own messages and --exit-when-idle.
// Adapted from the countdown timer's launcher.js (no Chromium profile of its own here).
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { ROOT, reporter } = require('./lib');

const t = reporter('launcher');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stopwatch-launcher-test-'));
const home = path.join(tmp, 'home');
const argsFile = path.join(tmp, 'args.txt');
fs.mkdirSync(home);

// A stand-in browser: writes each argument on its own line, then exits.
const fake = path.join(tmp, 'bin', 'fake-chrome');
fs.mkdirSync(path.dirname(fake));
fs.writeFileSync(fake, `#!/bin/sh\nfor a in "$@"; do echo "$a"; done > '${argsFile}'\n`, { mode: 0o755 });

const nodeDir = path.dirname(process.execPath);
function run(args, env = {}) {
  try { fs.unlinkSync(argsFile); } catch { /* none yet */ }
  const r = spawnSync(path.join(ROOT, 'stopwatch'), args, {
    encoding: 'utf8',
    env: { HOME: home, PATH: `${path.dirname(fake)}:${nodeDir}:/usr/bin:/bin`, STOPWATCH_BROWSER: fake, STOPWATCH_PORT: '8799', ...env },
  });
  const browserArgs = fs.existsSync(argsFile) ? fs.readFileSync(argsFile, 'utf8').trim().split('\n') : [];
  return { code: r.status, out: (r.stdout || '') + (r.stderr || ''), browserArgs };
}
const has = (r, a) => r.browserArgs.includes(a);
const fileURL = pathToFileURL(path.join(ROOT, 'app', 'stopwatch.html')).href;

(async () => {
try {
  let r = run([]);
  t.check('default: opens app/stopwatch.html from disk', r.code === 0 && has(r, `--app=${fileURL}`), r.browserArgs[0]);
  t.check('default: window size 420,420', has(r, '--window-size=420,420'));
  t.check('default: just those two switches (no profile of its own; a stopwatch makes no sound)', r.browserArgs.length === 2, r.browserArgs.join(' '));

  r = run(['--start']);
  t.check('--start: ?autostart=1', has(r, `--app=${fileURL}?autostart=1`), r.browserArgs[0]);

  r = run(['--start', '--title-lead', '0300']);
  t.check('--title-lead 0300: ?autostart=1&titlelead=300', r.code === 0 && has(r, `--app=${fileURL}?autostart=1&titlelead=300`), r.browserArgs[0]);
  r = run(['--start']);
  t.check('--title-lead is remembered: the next plain run passes titlelead=300', has(r, `--app=${fileURL}?autostart=1&titlelead=300`), r.browserArgs[0]);
  r = run([], { XDG_CONFIG_HOME: path.join(tmp, 'xdg') });
  t.check('...kept under $XDG_CONFIG_HOME, so another config folder has none', has(r, `--app=${fileURL}`), r.browserArgs[0]);
  const leadFile = path.join(home, '.config', 'stopwatch', 'title-lead');
  fs.writeFileSync(leadFile, 'soon\n'); r = run([]);
  t.check('a bad remembered value: ignored with a polite warning', r.code === 0 && has(r, `--app=${fileURL}`) && /^stopwatch: sorry, .*title-lead should hold a whole number/.test(r.out), r.out.split('\n')[0]);
  fs.unlinkSync(leadFile);   // the later checks expect no remembered value
  r = run(['--title-lead', '1001']);
  t.check('--title-lead 1001: exit 2 with a polite message', r.code === 2 && /^stopwatch: sorry, --title-lead needs a whole number/.test(r.out), r.out.split('\n')[0]);

  r = run(['--server', '--start']);
  t.check('--server --start: http://localhost:<port>/?autostart=1', r.code === 0 && has(r, '--app=http://localhost:8799/?autostart=1'), r.browserArgs[0] || r.out);
  const cmd = spawnSync('pgrep', ['-af', 'server.js --port 8799'], { encoding: 'utf8' }).stdout.trim();
  t.check('--server: starts server.js with --exit-when-idle 3m (stops by itself once no window is open)', / --exit-when-idle 3m\b/.test(cmd), cmd || 'no server.js process');
  const page = await fetch('http://127.0.0.1:8799/').then((x) => x.text()).catch(() => '');
  t.check('--server: the server it started serves the stopwatch page at "/"', page.includes('<title>Stopwatch</title>'));
  spawnSync('pkill', ['-f', 'server.js --port 8799']);

  r = run(['--server'], { STOPWATCH_PORT: undefined });
  t.check('--server: default port 8775 (not the countdown timer\'s 8765)', has(r, '--app=http://localhost:8775/'), r.browserArgs[0] || r.out);
  spawnSync('pkill', ['-f', 'server.js --port 8775 --quiet --exit-when-idle']);

  r = run([], { STOPWATCH_SIZE: '300,300' });
  t.check('STOPWATCH_SIZE', has(r, '--window-size=300,300'));

  const spaced = path.join(tmp, 'my stopwatch ü');
  fs.mkdirSync(spaced);
  fs.cpSync(path.join(ROOT, 'app'), path.join(spaced, 'app'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'stopwatch'), path.join(spaced, 'stopwatch'));
  fs.chmodSync(path.join(spaced, 'stopwatch'), 0o755);
  try { fs.unlinkSync(argsFile); } catch { /* none */ }
  spawnSync(path.join(spaced, 'stopwatch'), ['--start'], { env: { HOME: home, PATH: process.env.PATH, STOPWATCH_BROWSER: fake } });
  const spacedArgs = fs.existsSync(argsFile) ? fs.readFileSync(argsFile, 'utf8').split('\n') : [];
  t.check('folder with a space and ü: URL is percent-encoded', spacedArgs[0] === `--app=${pathToFileURL(path.join(spaced, 'app', 'stopwatch.html')).href}?autostart=1`, spacedArgs[0]);

  r = run(['--bogus']);
  t.check('unknown option: exit 2 with a polite message and the usage', r.code === 2 && /sorry, I don't recognise the option "--bogus"/.test(r.out) && /Usage:/.test(r.out), r.out.split('\n')[0]);
  r = run(['25m']);
  t.check('a duration: exit 2 with a polite message', r.code === 2 && /^stopwatch: sorry, I don't take a duration \(I got "25m"\)/.test(r.out), r.out.split('\n')[0]);
  r = run(['--help']);
  t.check('--help: usage text, ends at the environment section', r.code === 0 && /Usage:/.test(r.out) && /STOPWATCH_PORT/.test(r.out) && !/set -euo/.test(r.out));
  r = run(['--server'], { PATH: `${path.dirname(fake)}:/usr/bin:/bin`, STOPWATCH_PORT: '8798' });
  const nodeOnPath = spawnSync('sh', ['-c', 'command -v node'], { env: { PATH: '/usr/bin:/bin' } }).status === 0;
  if (!nodeOnPath) t.check('--server without Node.js: exit 1 with a polite install hint', r.code === 1 && /sorry, --server needs Node\.js, which I couldn't find\. Please install it/.test(r.out), r.out.split('\n')[0]);
  else spawnSync('pkill', ['-f', 'server.js --port 8798']);

  // No browser at all: a PATH with only the basic tools the launcher needs.
  const minbin = path.join(tmp, 'minbin');
  fs.mkdirSync(minbin);
  for (const c of ['bash', 'dirname', 'readlink', 'sed']) {
    const where = spawnSync('sh', ['-c', `command -v ${c}`], { encoding: 'utf8' }).stdout.trim();
    fs.symlinkSync(where, path.join(minbin, c));
  }
  r = run([], { STOPWATCH_BROWSER: '', PATH: minbin });
  t.check('no browser found: exit 1, politely asks to set STOPWATCH_BROWSER', r.code === 1 && /sorry, no Chromium-family browser found; please set STOPWATCH_BROWSER/.test(r.out), r.out.split('\n')[0]);

  // server.js's own messages.
  const srv = (args) => spawnSync(process.execPath, [path.join(ROOT, 'server.js'), ...args], { encoding: 'utf8', timeout: 5000 });
  let s = srv(['--port', 'abc']);
  t.check('server.js --port abc: exit 2, polite message', s.status === 2 && /sorry, --port must be a whole number from 0 to 65535 \(I got "abc"\)/.test(s.stderr), s.stderr.split('\n')[0]);
  s = srv(['--exit-when-idle', 'soon']);
  t.check('server.js --exit-when-idle soon: exit 2, polite message', s.status === 2 && /sorry, --exit-when-idle needs a time such as 3m or 90s \(I got "soon"\)/.test(s.stderr), s.stderr.split('\n')[0]);
  s = srv(['--bogus']);
  t.check('server.js unknown option: exit 2, polite message', s.status === 2 && /sorry, I didn't understand that/.test(s.stderr), s.stderr.split('\n')[0]);
  const blocker = require('net').createServer().listen(8796, '127.0.0.1');
  await new Promise((res) => blocker.on('listening', res));
  s = await new Promise((res) => {
    const c = require('child_process').spawn(process.execPath, [path.join(ROOT, 'server.js'), '--port', '8796', '--quiet']);
    let err = ''; c.stderr.on('data', (d) => { err += d; });
    c.on('exit', (code) => res({ status: code, stderr: err }));
  });
  blocker.close();
  t.check('server.js on a port already in use: exit 1, polite message with a hint', s.status === 1 && /sorry, I couldn't start the server .*Port 8796 is already in use; please stop whatever is using it, or choose another with --port/.test(s.stderr), s.stderr.split('\n')[0]);

  // --exit-when-idle: a server with a 2 s limit that is pinged every second stays up,
  // then exits by itself (status 0) about 2 s after the pings stop.
  {
    const { spawn } = require('child_process');
    const started = Date.now();
    const c = spawn(process.execPath, [path.join(ROOT, 'server.js'), '--port', '8795', '--exit-when-idle', '2s']);
    const exited = new Promise((res) => c.on('exit', (code) => res({ code, after: Date.now() - started })));
    let out = ''; c.stdout.on('data', (d) => { out += d; });
    let alive = true; exited.then(() => { alive = false; });
    await new Promise((res) => setTimeout(res, 500));
    let lastRequest = 0;
    for (let i = 0; i < 4; i++) {
      lastRequest = Date.now() - started;
      await fetch('http://127.0.0.1:8795/manifest.json', { method: 'HEAD' }).catch(() => {});
      await new Promise((res) => setTimeout(res, 1000));
    }
    t.check('server.js --exit-when-idle 2s: still running while pinged every second (4.5 s)', alive, alive ? 'running' : 'exited early');
    const e = await Promise.race([exited, new Promise((res) => setTimeout(() => res(null), 5000))]);
    if (!e) c.kill();
    t.check('server.js --exit-when-idle 2s: exits by itself (status 0) about 2 s after the last request', !!e && e.code === 0 && e.after - lastRequest >= 1900 && e.after - lastRequest <= 3500 && /no requests for 2s; stopping/.test(out),
      e ? `exit ${e.code} after ${((e.after - lastRequest) / 1000).toFixed(1)} s idle` : 'still running after 5 s');
  }
} catch (e) {
  t.check('test run completed without exceptions', false, e.message);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(t.finish() ? 1 : 0);
})();
