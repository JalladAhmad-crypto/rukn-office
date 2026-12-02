// Builds dist/RuknOffice-Setup-<version>.exe from dist/win-unpacked using makensis.
// Works on Linux, macOS and Windows (uses the NSIS that electron-builder downloads).
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const { version } = require(path.join(root, 'package.json'));
const cache = process.env.ELECTRON_BUILDER_CACHE ||
  (process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA, 'electron-builder', 'Cache')
    : process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Caches', 'electron-builder')
      : path.join(os.homedir(), '.cache', 'electron-builder'));

function findNsis() {
  const base = fs.readdirSync(cache).filter((d) => /^nsis-\d/.test(d)).sort().pop();
  if (!base) throw new Error('NSIS not found in ' + cache);
  const dir = path.join(cache, base);
  const inner = fs.readdirSync(dir).find((d) => d.startsWith(base));
  const home = path.join(dir, inner);
  const bin = process.platform === 'win32' ? path.join(home, 'Bin', 'makensis.exe')
    : path.join(home, process.platform === 'darwin' ? 'mac' : 'linux', 'makensis');
  return { home, bin };
}

const { home, bin } = findNsis();
const src = path.join(root, 'dist', 'win-unpacked');
const out = path.join(root, 'dist', `RuknOffice-Setup-${version}.exe`);
if (!fs.existsSync(path.join(src, 'RuknOffice.exe'))) throw new Error('run electron-builder --win dir first');

const flag = process.platform === 'win32' ? '/' : '-';
execFileSync(bin, [
  `${flag}V2`,
  `${flag}DVERSION=${version}`,
  `${flag}DSRC=${src}`,
  `${flag}DOUT=${out}`,
  path.join(__dirname, 'installer.nsi'),
], { stdio: 'inherit', env: { ...process.env, NSISDIR: home } });
console.log('installer:', out, (fs.statSync(out).size / 1048576).toFixed(1) + ' MB');
