// ركن السيارات لخدمات التخليص — Windows desktop shell
// Stage 1: same program as the prototype, data stored in a file on this computer.
const { app, BrowserWindow, ipcMain, dialog, shell, protocol, Menu, net } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const updater = require('./updater');
const { parseInspection } = require('./inspection');

app.setAppUserModelId('jo.autocorner.office');
app.commandLine.appendSwitch('lang', 'ar');
if (process.env.RUKN_DATA_DIR) app.setPath('userData', process.env.RUKN_DATA_DIR);

protocol.registerSchemesAsPrivileged([
  { scheme: 'rukn-doc', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

const DATA_DIR = () => app.getPath('userData');
const DATA_FILE = () => path.join(DATA_DIR(), 'data.json');
const DOCS_DIR = () => path.join(DATA_DIR(), 'docs');
const SNAP_DIR = () => path.join(DATA_DIR(), 'snapshots');
const KEEP_DAILY = 30;

let win = null;

function ensureDirs() {
  for (const d of [DATA_DIR(), DOCS_DIR(), SNAP_DIR()]) fs.mkdirSync(d, { recursive: true });
}

function writeAtomic(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

function snapshot(label) {
  if (!fs.existsSync(DATA_FILE())) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const out = path.join(SNAP_DIR(), `${label}-${stamp}.json`);
  fs.copyFileSync(DATA_FILE(), out);
  return out;
}

// One safety copy per day of the local data file, last 30 days kept.
function dailySnapshot() {
  const day = new Date().toISOString().slice(0, 10);
  const have = fs.readdirSync(SNAP_DIR()).filter((f) => f.startsWith('daily-'));
  if (!have.some((f) => f.startsWith(`daily-${day}`))) snapshot('daily');
  const daily = fs.readdirSync(SNAP_DIR()).filter((f) => f.startsWith('daily-')).sort();
  for (const f of daily.slice(0, Math.max(0, daily.length - KEEP_DAILY))) fs.rmSync(path.join(SNAP_DIR(), f));
}

const safeId = (id) => String(id || '').replace(/[^A-Za-z0-9._-]/g, '');
const docPath = (id) => path.join(DOCS_DIR(), safeId(id));
const safeName = (n) => String(n || 'ملف').replace(/[\\/:*?"<>|]/g, '-').trim() || 'ملف';

async function askSave(defaultName, filters) {
  const r = await dialog.showSaveDialog(win, {
    defaultPath: path.join(app.getPath('documents'), safeName(defaultName)),
    filters,
  });
  return r.canceled ? null : r.filePath;
}

function registerIpc() {
  ipcMain.on('load', (e) => {
    try {
      e.returnValue = fs.existsSync(DATA_FILE()) ? fs.readFileSync(DATA_FILE(), 'utf8') : null;
    } catch {
      e.returnValue = null;
    }
  });
  ipcMain.on('version', (e) => { e.returnValue = app.getVersion(); });

  ipcMain.on('save', (_e, json) => {
    try { writeAtomic(DATA_FILE(), json); } catch (err) { console.error('save failed', err); }
  });

  ipcMain.handle('snapshot', (_e, label) => snapshot(safeId(label) || 'manual'));

  ipcMain.handle('asset-upload', (_e, name, _type, buf) => {
    const ext = path.extname(String(name || '')).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 8);
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8) + ext;
    fs.writeFileSync(docPath(id), Buffer.from(buf));
    return { id };
  });
  ipcMain.handle('asset-delete', (_e, id) => {
    const p = docPath(id);
    if (safeId(id) && fs.existsSync(p)) fs.rmSync(p);
    return true;
  });
  ipcMain.handle('asset-open', async (_e, id) => {
    const p = docPath(id);
    if (!safeId(id) || !fs.existsSync(p)) return false;
    return (await shell.openPath(p)) === '';
  });
  ipcMain.handle('asset-saveas', async (_e, id, name) => {
    const p = docPath(id);
    if (!safeId(id) || !fs.existsSync(p)) return false;
    const ext = path.extname(p);
    const out = await askSave(path.extname(name) ? name : name + ext, []);
    if (!out) return false;
    fs.copyFileSync(p, out);
    return true;
  });

  ipcMain.handle('save-file', async (_e, name, buf) => {
    const ext = path.extname(name).slice(1) || 'dat';
    const out = await askSave(name, [{ name: ext.toUpperCase(), extensions: [ext] }]);
    if (!out) return false;
    fs.writeFileSync(out, Buffer.from(buf));
    return true;
  });

  // Real vector PDF straight from Chromium: Arabic shaping and fonts intact,
  // long tables flow onto more A4 pages instead of being cut.
  ipcMain.handle('save-pdf', async (e, name) => {
    const pdf = await e.sender.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
    });
    const out = await askSave(`${name}.pdf`, [{ name: 'PDF', extensions: ['pdf'] }]);
    if (!out) return false;
    fs.writeFileSync(out, pdf);
    shell.openPath(out);
    return true;
  });

  ipcMain.handle('print', (e) => new Promise((resolve) => {
    e.sender.print({ printBackground: true }, (ok) => resolve(ok));
  }));

  ipcMain.handle('open-data-folder', () => shell.openPath(DATA_DIR()));
  ipcMain.handle('check-update', () => updater.check({ manual: true }));
  ipcMain.handle('read-inspection', async (_e, buf) => {
    try { return { data: await parseInspection(Buffer.from(buf)) }; } catch (err) {
      const m = err.message || String(err);
      return { error: /[\u0600-\u06FF]/.test(m) ? m : 'الملف مش ملف PDF سليم أو إنه تالف' };
    }
  });
}

function buildMenu() {
  const isDev = !app.isPackaged;
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: 'عرض',
      submenu: [
        { role: 'zoomIn', label: 'تكبير', accelerator: 'CmdOrCtrl+=' },
        { role: 'zoomOut', label: 'تصغير' },
        { role: 'resetZoom', label: 'الحجم الطبيعي' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'ملء الشاشة' },
        { role: 'reload', label: 'إعادة تحميل' },
        { role: 'toggleDevTools', label: 'أدوات المطور', visible: isDev },
      ],
    },
    {
      label: 'تحرير',
      submenu: [
        { role: 'undo', label: 'تراجع' }, { role: 'redo', label: 'إعادة' }, { type: 'separator' },
        { role: 'cut', label: 'قص' }, { role: 'copy', label: 'نسخ' }, { role: 'paste', label: 'لصق' },
        { role: 'selectAll', label: 'تحديد الكل' },
      ],
    },
  ]));
}

function createWindow() {
  win = new BrowserWindow({
    width: 1300,
    height: 850,
    minWidth: 900,
    minHeight: 600,
    title: 'ركن السيارات لخدمات التخليص',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    backgroundColor: '#EEF2F8',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file:')) e.preventDefault();
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

app.on('second-instance', () => {
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
});

app.whenReady().then(() => {
  ensureDirs();
  try { dailySnapshot(); } catch (err) { console.error('snapshot failed', err); }
  protocol.handle('rukn-doc', (req) => {
    const id = decodeURIComponent(new URL(req.url).pathname.replace(/^\//, ''));
    const p = docPath(id);
    if (!safeId(id) || !fs.existsSync(p)) return new Response('not found', { status: 404 });
    return net.fetch(pathToFileURL(p).toString());
  });
  registerIpc();
  buildMenu();
  createWindow();
  updater.start(() => win);
});

app.on('window-all-closed', () => app.quit());
