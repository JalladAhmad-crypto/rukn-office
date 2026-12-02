// Automatic updates.
// New versions are published to the public repository "rukn-office-updates" as:
//   latest.json  -> { version, sha256, size, parts: ["RuknOffice-Setup-x.y.z.exe.0", ...], notes }
//   the installer split into parts (GitHub refuses single files over 100 MB).
// The app downloads the parts, joins them, checks the SHA-256, asks the user,
// then runs the installer silently; the installer restarts the app when done.
const { app, dialog, net } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const FEED = process.env.RUKN_UPDATE_FEED || 'https://raw.githubusercontent.com/JalladAhmad-crypto/rukn-office-updates/main/';
const FIRST_CHECK_MS = 15 * 1000;
const EVERY_MS = 6 * 60 * 60 * 1000;

let busy = false;
let ready = null; // { version, file, notes } once downloaded and verified
let getWin = () => null;

function newer(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return false;
}

async function getBuf(url) {
  const r = await net.fetch(url + '?t=' + Date.now(), { cache: 'no-store' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

const sha256File = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

async function download(info) {
  const file = path.join(os.tmpdir(), `RuknOffice-Setup-${info.version}.exe`);
  if (fs.existsSync(file) && sha256File(file) === info.sha256) return file;
  const tmp = file + '.part';
  fs.rmSync(tmp, { force: true });
  const win = getWin();
  for (let i = 0; i < info.parts.length; i++) {
    fs.appendFileSync(tmp, await getBuf(FEED + info.parts[i]));
    if (win) win.setProgressBar((i + 1) / info.parts.length);
  }
  if (win) win.setProgressBar(-1);
  if (sha256File(tmp) !== info.sha256) {
    fs.rmSync(tmp, { force: true });
    throw new Error('الملف اللي نزل مش سليم');
  }
  fs.renameSync(tmp, file);
  return file;
}

function install() {
  if (!ready) return false;
  // /S = silent; the installer closes this app, replaces the files and starts the new version.
  spawn(ready.file, ['/S'], { detached: true, stdio: 'ignore' }).unref();
  setTimeout(() => app.quit(), 300);
  return true;
}

async function offer() {
  const win = getWin();
  const r = await dialog.showMessageBox(win, {
    type: 'info',
    title: 'تحديث جديد',
    message: `في نسخة جديدة من البرنامج (${ready.version})`,
    detail: (ready.notes ? ready.notes + '\n\n' : '') +
      'البرنامج بيسكّر وبيرجع يفتح لحاله خلال دقيقة تقريباً. بياناتك ما بتتأثر.',
    buttons: ['تثبيت الآن', 'لاحقاً'],
    defaultId: 0,
    cancelId: 1,
  });
  if (r.response === 0) install();
}

// Returns a short Arabic status for the settings page.
async function check({ manual = false } = {}) {
  if (ready) {
    if (manual) await offer();
    return `التحديث ${ready.version} جاهز للتثبيت`;
  }
  if (busy) return 'جار تنزيل التحديث…';
  busy = true;
  try {
    const info = JSON.parse((await getBuf(FEED + 'latest.json')).toString('utf8'));
    if (!info.version || !newer(info.version, app.getVersion())) {
      return `عندك آخر نسخة (${app.getVersion()})`;
    }
    const file = await download(info);
    ready = { version: info.version, file, notes: info.notes || '' };
    await offer();
    return `التحديث ${ready.version} جاهز للتثبيت`;
  } catch (err) {
    console.error('update check failed', err);
    return manual ? 'تعذر التحقق من التحديثات. تأكد من الإنترنت وجرب مرة ثانية.' : '';
  } finally {
    busy = false;
  }
}

function start(winGetter) {
  getWin = winGetter;
  if (!app.isPackaged || process.env.RUKN_NO_UPDATE) return;
  setTimeout(() => check(), FIRST_CHECK_MS);
  setInterval(() => check(), EVERY_MS);
}

module.exports = { start, check, newer };
