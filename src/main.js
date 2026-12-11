const { app, BrowserWindow, Menu, ipcMain, dialog, shell, clipboard } = require('electron');
const fs = require('fs');
const path = require('path');
const os = require('os');
const pty = require('node-pty');
const { listProjects, scanStarted } = require('./lib/projects');
const { mergeQuota, tokenUsage } = require('./lib/usage');

const HOME = os.homedir();
const CLAUDE_DIR = path.join(HOME, '.claude');
const CLAUDE_PROJECTS = path.join(CLAUDE_DIR, 'projects');
const STATUS_FILE = path.join(CLAUDE_DIR, 'statusline-last.json');
const COMMANDS = { continue: 'claude -c', new: 'claude', shell: null };

let win = null;
let settings;
let quota;
let nextId = 1;
const ptys = new Map();

const dataFile = (n) => path.join(app.getPath('userData'), n);
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, v) => { try { fs.writeFileSync(f, JSON.stringify(v, null, 2)); } catch (e) { console.error(e); } };
const send = (ch, ...a) => { if (win && !win.isDestroyed()) win.webContents.send(ch, ...a); };

function refreshQuota() {
  const raw = readJson(STATUS_FILE, null);
  const next = mergeQuota(quota, raw?.rate_limits, Date.now());
  if (JSON.stringify(next) !== JSON.stringify(quota)) {
    quota = next;
    writeJson(dataFile('quota.json'), quota);
  }
  send('quota', quota);
}

// Uygulama bir Claude oturumundan başlatılırsa iç içe oturum işaretleri sekmelere sızmasın.
function ptyEnv() {
  const env = { ...process.env, COLORTERM: 'truecolor', TERM_PROGRAM: 'terminalclone' };
  for (const k of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_SSE_PORT', 'ELECTRON_RUN_AS_NODE']) delete env[k];
  return env;
}

function createPty({ cwd, mode, cols, rows }) {
  if (!Object.hasOwn(COMMANDS, mode)) throw new Error('Geçersiz mod');
  const dir = cwd || HOME;
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error(`Klasör bulunamadı: ${dir}`);
  // PowerShell 5.1'in varsayılan kod sayfası Türkçe harfleri bozar.
  const utf8 = '[Console]::InputEncoding = [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false';
  const args = ['-NoLogo', '-NoExit', '-Command', [utf8, COMMANDS[mode]].filter(Boolean).join('; ')];
  const id = nextId++;
  const p = pty.spawn('powershell.exe', args, {
    name: 'xterm-256color', cwd: dir, env: ptyEnv(),
    cols: Math.max(20, cols | 0), rows: Math.max(5, rows | 0),
  });
  ptys.set(id, p);
  p.onData((d) => send('pty:data', id, d));
  p.onExit(({ exitCode }) => { ptys.delete(id); send('pty:exit', id, exitCode); });
  return id;
}

function killPty(id) {
  const p = ptys.get(id);
  ptys.delete(id);
  try { p?.kill(); } catch { /* zaten kapanmış */ }
}

const allProjects = () => listProjects({ roots: settings.roots, added: settings.added, claudeProjects: CLAUDE_PROJECTS, home: HOME });
ipcMain.handle('projects', allProjects);
ipcMain.handle('tokens', () => tokenUsage(CLAUDE_PROJECTS));
ipcMain.handle('quota', () => quota);
ipcMain.handle('settings', () => settings);
ipcMain.handle('build', () => Number(os.release().split('.')[2]) || 0);
ipcMain.handle('settings:theme', (_e, theme, bar) => {
  settings.theme = String(theme);
  writeJson(dataFile('settings.json'), settings);
  win?.setTitleBarOverlay({ color: bar.color, symbolColor: bar.symbol, height: bar.height });
});
ipcMain.handle('settings:size', (_e, { ui, font }) => {
  Object.assign(settings, { ui: Number(ui), font: Number(font) });
  writeJson(dataFile('settings.json'), settings);
});
ipcMain.handle('roots:add', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'], title: 'Proje kök klasörü ekle' });
  if (!r.canceled && !settings.roots.some((x) => x.toLowerCase() === r.filePaths[0].toLowerCase())) {
    settings.roots.push(r.filePaths[0]);
    writeJson(dataFile('settings.json'), settings);
  }
  return settings;
});
ipcMain.handle('roots:remove', (_e, root) => {
  settings.roots = settings.roots.filter((r) => r !== root);
  writeJson(dataFile('settings.json'), settings);
  return settings;
});
const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
// Seçilen klasörü listeye ekler, yolunu döndürür. Vazgeçilirse null.
ipcMain.handle('project:add', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], title: 'Yeni proje: klasör seç', buttonLabel: 'Seç' });
  if (r.canceled || !r.filePaths[0]) return null;
  const p = r.filePaths[0];
  settings.added = [...settings.added.filter((x) => !samePath(x.path, p)), { path: p, at: Date.now() }];
  settings.hidden = settings.hidden.filter((x) => !samePath(x, p));
  writeJson(dataFile('settings.json'), settings);
  return p;
});
ipcMain.handle('project:remove', (_e, p) => {
  settings.added = settings.added.filter((x) => !samePath(x.path, p));
  settings.hidden = [...settings.hidden.filter((x) => !samePath(x, p)), p]; // Tara geri getirmesin
  writeJson(dataFile('settings.json'), settings);
});
// Başka terminallerde Claude başlatılmış, listede olmayan klasörleri ekler.
ipcMain.handle('project:scan', async () => {
  const temp = [os.tmpdir()];
  try { temp.push(fs.realpathSync.native(os.tmpdir())); } catch { /* yalnızca kısa yol */ }
  const known = (await allProjects()).map((p) => p.path);
  const found = await scanStarted({
    home: HOME, claudeDir: CLAUDE_DIR, configFile: path.join(HOME, '.claude.json'),
    roots: settings.roots, exclude: [...known, ...settings.hidden], temp,
  });
  if (found.length) {
    settings.added = [...settings.added.filter((x) => !found.some((f) => samePath(f.path, x.path))), ...found];
    writeJson(dataFile('settings.json'), settings);
  }
  return found.map((f) => f.path);
});
ipcMain.handle('pty:create', (_e, o) => createPty(o));
ipcMain.on('pty:write', (_e, id, d) => ptys.get(id)?.write(d));
ipcMain.on('pty:resize', (_e, id, c, r) => { try { if (c > 1 && r > 1) ptys.get(id)?.resize(c, r); } catch { /* kapanıyor */ } });
ipcMain.on('pty:kill', (_e, id) => killPty(id));
ipcMain.handle('clip:read', () => clipboard.readText());
ipcMain.on('clip:write', (_e, t) => clipboard.writeText(String(t)));
ipcMain.on('open-url', (_e, u) => { if (/^https?:\/\//i.test(u)) shell.openExternal(u); });

function createWindow() {
  win = new BrowserWindow({
    width: 1360, height: 840, minWidth: 820, minHeight: 520, show: false,
    title: 'TerminalClone', backgroundColor: '#0f1c2b',
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#0b1622', symbolColor: '#c9d8e4', height: 43 },
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('closed', () => { win = null; });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

// Kurulu sürüm ve geliştirme sürümü aynı ayarları kullanır.
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', path.join(app.getPath('appData'), 'terminalclone'));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    // Geliştirmede kök, uygulama klasörünün üstüdür. Kurulu sürümde kök Ayarlar'dan eklenir.
    settings = { theme: 'cini', ui: 90, font: 12, added: [], hidden: [], roots: app.isPackaged ? [] : [path.resolve(__dirname, '..', '..')], ...readJson(dataFile('settings.json'), {}) };
    quota = readJson(dataFile('quota.json'), {});
    refreshQuota();
    fs.watchFile(STATUS_FILE, { interval: 3000 }, refreshQuota);
    createWindow();
  });
  app.on('window-all-closed', () => {
    fs.unwatchFile(STATUS_FILE);
    for (const id of [...ptys.keys()]) killPty(id);
    app.quit();
  });
}
