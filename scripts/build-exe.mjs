// Builds the single-file executable. Usage: node scripts/build-exe.mjs [--target win|linux|mac]
// Needs the Node version it runs on to equal the version injected into (it downloads that one for --target win).
import { build } from 'esbuild';
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';

const target = process.argv.includes('--target') ? process.argv[process.argv.indexOf('--target') + 1] : ({ win32: 'win', darwin: 'mac' }[process.platform] || 'linux');
const out = { win: 'aion.exe', mac: 'aion-mac', linux: 'aion-linux' }[target];
fs.mkdirSync('dist', { recursive: true });

await build({ entryPoints: ['src/exe-main.js'], bundle: true, platform: 'node', format: 'cjs', target: 'node22', outfile: 'dist/aion.cjs', minify: true, legalComments: 'none', logLevel: 'warning' });

const assets = {};
(function walk(d) { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); f.isDirectory() ? walk(p) : (assets[p.split(path.sep).join('/')] = path.resolve(p)); } })('public');
// Embed the native window binary for this OS (built by CI into dist/window/) so the single exe stays one file.
// Walk recursively (dotnet puts WebView2Loader.dll under runtimes/), keep only executables/DLLs, keyed by basename.
if (fs.existsSync('dist/window')) {
  (function walkWin(d) {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, f.name);
      if (f.isDirectory()) { walkWin(p); continue; }
      if (!/\.(exe|dll)$/i.test(f.name)) continue;
      assets[`window/${f.name}`] = path.resolve(p);
    }
  })('dist/window');
}
fs.writeFileSync('dist/sea-config.json', JSON.stringify({ main: 'dist/aion.cjs', output: 'dist/sea.blob', disableExperimentalSEAWarning: true, useCodeCache: false, execArgv: ['--max-semi-space-size=1', '--max-old-space-size=64', '--single-threaded-gc'], assets }));
execFileSync(process.execPath, ['--experimental-sea-config', 'dist/sea-config.json'], { stdio: 'inherit' });

let nodeBin = process.execPath;
if (target === 'win' && process.platform !== 'win32') {
  const v = process.version;
  execFileSync('curl', ['-fsSL', '-o', 'dist/node-win.zip', `https://nodejs.org/dist/${v}/node-${v}-win-x64.zip`], { stdio: 'inherit' });
  execFileSync('unzip', ['-o', '-j', 'dist/node-win.zip', `node-${v}-win-x64/node.exe`, '-d', 'dist/winnode'], { stdio: 'inherit' });
  nodeBin = 'dist/winnode/node.exe';
}
fs.copyFileSync(nodeBin, `dist/${out}`);
fs.chmodSync(`dist/${out}`, 0o755);

if (target === 'win') { // GUI subsystem: no console window flashes at login
  const b = fs.readFileSync(`dist/${out}`);
  const pe = b.readUInt32LE(0x3c);
  b.writeUInt16LE(2, pe + 24 + 68);
  fs.writeFileSync(`dist/${out}`, b);
}
if (target === 'mac' && process.platform === 'darwin') { try { execFileSync('codesign', ['--remove-signature', `dist/${out}`]); } catch {} }

const args = [path.resolve('node_modules/postject/dist/cli.js'), `dist/${out}`, 'NODE_SEA_BLOB', 'dist/sea.blob', '--sentinel-fuse', 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2'];
if (target === 'mac') args.push('--macho-segment-name', 'NODE_SEA');
execFileSync(process.execPath, args, { stdio: 'inherit' });
if (target === 'mac' && process.platform === 'darwin') { try { execFileSync('codesign', ['--sign', '-', `dist/${out}`]); } catch {} }
console.log(`built dist/${out} (${(fs.statSync(`dist/${out}`).size / 1048576).toFixed(1)} MB)`);
