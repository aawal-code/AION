// Entry point of the single-file executable (aion.exe / aion-mac / aion-linux).
//   no args : install (first run) or reopen, start the background host, open the app
//   --daemon: run the host (this is what starts at login)
//   --uninstall: remove startup entry and install folder (keeps nothing)
import fs from 'fs';
import path from 'path';
import os from 'os';
import http from 'http';
import { spawn, spawnSync } from 'child_process';
import * as sea from 'node:sea';

const PORT = parseInt(process.env.PORT, 10) || 5050;
const WIN = process.platform === 'win32';
const MAC = process.platform === 'darwin';
const EXE_NAME = WIN ? 'aion.exe' : 'aion';

function homeDir() {
  if (process.env.AION_HOME) return process.env.AION_HOME;
  if (WIN) return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'AION');
  if (MAC) return path.join(os.homedir(), 'Library', 'Application Support', 'AION');
  return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'aion');
}

const HOME = homeDir();
const INSTALLED_EXE = path.join(HOME, EXE_NAME);
const log = (m) => { try { fs.mkdirSync(HOME, { recursive: true }); fs.appendFileSync(path.join(HOME, 'setup.log'), `${new Date().toISOString()} ${m}\n`); } catch {} };

function isUp() {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: PORT, path: '/', timeout: 1200 }, (res) => { res.resume(); resolve(res.statusCode < 500); });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

function run(cmd, args, opts = {}) {
  try { return spawnSync(cmd, args, { windowsHide: true, encoding: 'utf8', timeout: 60000, ...opts }); } catch (e) { return { status: 1, stderr: String(e) }; }
}

function registerStartup() {
  if (WIN) {
    // HKCU Run: per user, no admin prompt, starts hidden at every login.
    const r = run('reg', ['add', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'AION', '/t', 'REG_SZ', '/d', `"${INSTALLED_EXE}" --daemon`, '/f']);
    log(`startup(reg) status=${r.status}`);
  } else if (MAC) {
    const dir = path.join(os.homedir(), 'Library', 'LaunchAgents');
    fs.mkdirSync(dir, { recursive: true });
    const plist = path.join(dir, 'app.aion.host.plist');
    fs.writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>app.aion.host</string>
<key>ProgramArguments</key><array><string>${INSTALLED_EXE}</string><string>--daemon</string></array>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
<key>StandardOutPath</key><string>${path.join(HOME, 'aion.log')}</string>
<key>StandardErrorPath</key><string>${path.join(HOME, 'aion.log')}</string>
</dict></plist>
`);
    run('launchctl', ['unload', plist]);
    log(`startup(launchctl) status=${run('launchctl', ['load', '-w', plist]).status}`);
  } else {
    const dir = path.join(os.homedir(), '.config', 'systemd', 'user');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'aion.service'), `[Unit]
Description=AION host
After=network-online.target

[Service]
ExecStart=${INSTALLED_EXE} --daemon
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
`);
    run('systemctl', ['--user', 'daemon-reload']);
    const r = run('systemctl', ['--user', 'enable', 'aion.service']);
    run('loginctl', ['enable-linger', os.userInfo().username]); // keep running while logged out
    log(`startup(systemd) status=${r.status}`);
    if (r.status !== 0) { // no systemd user session: XDG autostart fallback
      const ad = path.join(os.homedir(), '.config', 'autostart');
      fs.mkdirSync(ad, { recursive: true });
      fs.writeFileSync(path.join(ad, 'aion.desktop'), `[Desktop Entry]\nType=Application\nName=AION\nExec=${INSTALLED_EXE} --daemon\nX-GNOME-Autostart-enabled=true\n`);
    }
  }
}

function hasTailscale() {
  if (WIN) return fs.existsSync('C:\\Program Files\\Tailscale\\tailscale.exe') || run('where', ['tailscale']).status === 0;
  return run('which', ['tailscale']).status === 0 || fs.existsSync('/Applications/Tailscale.app');
}

function ensureTailscale() {
  if (hasTailscale()) return;
  if (WIN) {
    // winget ships with Windows 10 1809+ and 11. Shows one UAC prompt.
    spawn('winget', ['install', '-e', '--id', 'Tailscale.Tailscale', '--silent', '--accept-package-agreements', '--accept-source-agreements'], { detached: true, stdio: 'ignore', windowsHide: true }).on('error', (e) => log(`tailscale install failed: ${e.message}`)).unref();
    log('tailscale: winget install started');
  } else {
    log('tailscale: not found, install from https://tailscale.com/download for multi-device');
  }
}

function startDaemon() {
  const child = spawn(INSTALLED_EXE, ['--daemon'], { detached: true, stdio: 'ignore', windowsHide: true, cwd: HOME });
  child.unref();
}

function stopDaemon() {
  if (WIN) run('taskkill', ['/F', '/IM', EXE_NAME, '/FI', `PID ne ${process.pid}`]);
  else run('pkill', ['-f', `${INSTALLED_EXE} --daemon`]);
}

// The native window binary for this OS is embedded as a SEA asset at build time.
// Extract it once per version so the app opens in its own window (no browser).
function extractWindowBinary() {
  try {
    if (!sea.isSea || !sea.isSea()) return null;
    const name = WIN ? 'aion-window.exe' : 'aion-window';
    const keys = sea.getAssetKeys().filter((k) => k.startsWith('window/'));
    if (!keys.includes(`window/${name}`)) return null;
    const dir = path.join(HOME, 'bin');
    fs.mkdirSync(dir, { recursive: true });
    for (const key of keys) {
      fs.writeFileSync(path.join(dir, path.basename(key)), Buffer.from(sea.getAsset(key)));
    }
    const p = path.join(dir, name);
    if (!WIN) fs.chmodSync(p, 0o755);
    return p;
  } catch (e) { log(`window extract failed: ${e.message}`); return null; }
}

function hasWebView2Runtime() {
  const id = '{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';
  for (const root of ['HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients', 'HKLM\\SOFTWARE\\Microsoft\\EdgeUpdate\\Clients', 'HKCU\\SOFTWARE\\Microsoft\\EdgeUpdate\\Clients']) {
    if (run('reg', ['query', `${root}\\${id}`, '/v', 'pv']).status === 0) return true;
  }
  return false;
}

function hasWebKitGtk() {
  return run('sh', ['-c', 'ldconfig -p 2>/dev/null | grep -q libwebkit2gtk-4.1']).status === 0;
}

let windowBinary = null;

function openInBrowser(url) {
  const browsers = WIN ? [
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  ] : MAC ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'] : [];
  for (const b of browsers) {
    if (fs.existsSync(b)) { spawn(b, [`--app=${url}`], { detached: true, stdio: 'ignore' }).unref(); return; }
  }
  if (WIN) spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  else spawn(MAC ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
}

function openApp(url) {
  if (windowBinary) {
    log(`opening native window: ${windowBinary}`);
    const child = spawn(windowBinary, [url], { detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', (e) => { log(`native window failed: ${e.message}`); openInBrowser(url); });
    child.unref();
    return;
  }
  openInBrowser(url);
}

async function waitForLoginLink(ms = 15000) {
  const file = path.join(HOME, 'data', 'owner-login-url.txt');
  const start = Date.now();
  const since = start - 1000;
  while (Date.now() - start < ms) {
    try { if (fs.statSync(file).mtimeMs >= since) return fs.readFileSync(file, 'utf8').trim(); } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  return `http://127.0.0.1:${PORT}/`;
}

async function setup() {
  fs.mkdirSync(path.join(HOME, 'data'), { recursive: true });
  log(`setup from ${process.execPath}`);
  if (path.resolve(process.execPath) !== path.resolve(INSTALLED_EXE)) {
    if (await isUp()) stopDaemon();
    await new Promise((r) => setTimeout(r, 500));
    fs.copyFileSync(process.execPath, INSTALLED_EXE);
    if (!WIN) fs.chmodSync(INSTALLED_EXE, 0o755);
  } else if (await isUp()) {
    stopDaemon(); // restart so a fresh one-time owner login link is issued
    await new Promise((r) => setTimeout(r, 1200));
  }
  registerStartup();
  startDaemon();
  ensureTailscale();
  windowBinary = extractWindowBinary();
  if (windowBinary && WIN && !hasWebView2Runtime()) { log('WebView2 runtime missing, using browser'); windowBinary = null; }
  if (windowBinary && !WIN && !MAC && !hasWebKitGtk()) { log('webkit2gtk missing, using browser'); windowBinary = null; }
  openApp(await waitForLoginLink());
}

async function main() {
  const arg = process.argv[2];
  if (arg === '--daemon') {
    fs.mkdirSync(HOME, { recursive: true });
    process.chdir(HOME);
    fs.mkdirSync('data', { recursive: true });
    process.env.AION_BIND_HOST = process.env.AION_BIND_HOST || 'tailscale';
    // Keep the memory footprint small: low heap ceiling, tiny young generation.
    try { (await import('v8')).default.setFlagsFromString('--max-old-space-size=64'); } catch {}
    await import('./server.js');
    return;
  }
  if (arg === '--uninstall') {
    stopDaemon();
    if (WIN) run('reg', ['delete', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'AION', '/f']);
    else if (MAC) { const p = path.join(os.homedir(), 'Library', 'LaunchAgents', 'app.aion.host.plist'); run('launchctl', ['unload', p]); try { fs.rmSync(p); } catch {} }
    else { run('systemctl', ['--user', 'disable', '--now', 'aion.service']); try { fs.rmSync(path.join(os.homedir(), '.config', 'systemd', 'user', 'aion.service')); } catch {} }
    log('uninstalled (data kept in ' + HOME + ')');
    return;
  }
  await setup();
}

main().catch((e) => { log(`fatal: ${e.stack || e}`); process.exit(1); });
