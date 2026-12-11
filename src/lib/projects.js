const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

// Claude, oturum klasörünü çalışma yolundaki harf/rakam dışı her karakteri "-" yaparak adlandırır.
const encodePath = (p) => p.replace(/[^a-zA-Z0-9]/g, '-');
const keyOf = (p) => path.resolve(p).toLowerCase();

// Oturum dosyasının başından, klasör adıyla eşleşen gerçek çalışma yolunu bulur.
// (Oturum içinde cd yapılmış olabilir; bu yüzden eşleşme aranır.)
async function readCwd(file, dirName) {
  let fh;
  try {
    fh = await fsp.open(file, 'r');
    const buf = Buffer.alloc(256 * 1024);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    const text = buf.toString('utf8', 0, bytesRead);
    for (const m of text.matchAll(/"cwd":("(?:[^"\\]|\\.)*")/g)) {
      const cwd = JSON.parse(m[1]);
      if (encodePath(cwd).toLowerCase() === dirName.toLowerCase()) return cwd;
    }
  } catch { /* okunamayan dosya atlanır */ } finally {
    await fh?.close();
  }
  return null;
}

async function listDir(dir) {
  try { return await fsp.readdir(dir, { withFileTypes: true }); } catch { return []; }
}

async function readHistory(claudeProjects) {
  const dirs = (await listDir(claudeProjects)).filter((d) => d.isDirectory());
  const all = await Promise.all(dirs.map(async (d) => {
    const dir = path.join(claudeProjects, d.name);
    const files = (await listDir(dir)).filter((f) => f.isFile() && f.name.endsWith('.jsonl'));
    const stats = (await Promise.all(files.map(async (f) => {
      const full = path.join(dir, f.name);
      try { return { full, mtime: (await fsp.stat(full)).mtimeMs }; } catch { return null; }
    }))).filter(Boolean).sort((a, b) => b.mtime - a.mtime);
    for (const s of stats) {
      const cwd = await readCwd(s.full, d.name);
      if (cwd) return { path: cwd, lastUsed: stats[0].mtime, sessions: stats.length };
    }
    return null;
  }));
  return all.filter(Boolean);
}

// added: kullanıcının tek tek eklediği klasörler, [{ path, at }]
async function listProjects({ roots, added = [], claudeProjects, home }) {
  const map = new Map();
  for (const root of roots) {
    for (const d of await listDir(root)) {
      if (!d.isDirectory() || d.name.startsWith('.') || d.name === 'node_modules') continue;
      const p = path.join(root, d.name);
      try {
        const { mtimeMs } = await fsp.stat(p);
        map.set(keyOf(p), { path: p, name: d.name, lastUsed: mtimeMs, sessions: 0 });
      } catch { /* erişilemeyen klasör */ }
    }
  }
  for (const a of added) {
    if (!fs.existsSync(a.path)) continue;
    const key = keyOf(a.path);
    const old = map.get(key);
    let at = a.at || old?.lastUsed || 0;
    if (!at) try { at = (await fsp.stat(a.path)).mtimeMs; } catch { /* erişilemeyen klasör */ }
    map.set(key, { path: a.path, name: path.basename(a.path) || a.path, lastUsed: Math.max(at, old?.lastUsed || 0), sessions: 0, added: true });
  }
  // Elle eklenenler hariç; sürücü kökü, ev klasörü ve proje kökleri proje sayılmaz.
  const skip = new Set([home, ...roots].map(keyOf));
  for (const h of await readHistory(claudeProjects)) {
    const key = keyOf(h.path);
    const old = map.get(key);
    if (!old?.added && (skip.has(key) || path.parse(h.path).root.toLowerCase() === key)) continue;
    if (!fs.existsSync(h.path)) continue;
    map.set(key, { path: h.path, name: path.basename(h.path) || h.path, lastUsed: h.lastUsed, sessions: h.sessions, added: !!old?.added });
  }
  return [...map.values()].sort((a, b) => b.lastUsed - a.lastUsed);
}

async function readJson(file) {
  try { return JSON.parse(await fsp.readFile(file, 'utf8')); } catch { return null; }
}

// Claude'un başlatıldığı klasörleri bulur: ~/.claude.json (bütün klasörler) ve
// ~/.claude/sessions (açık oturumlar). Henüz mesaj yazılmamış oturumlar da yakalanır.
// exclude: listede olan ya da kullanıcının çıkardığı yollar.
async function scanStarted({ home, claudeDir, configFile, roots, exclude, temp }) {
  const found = new Map();
  const add = (p, at) => {
    if (typeof p !== 'string' || !path.isAbsolute(p)) return;
    const full = path.resolve(p);
    const old = found.get(keyOf(full));
    found.set(keyOf(full), { path: old?.path || full, at: Math.max(old?.at || 0, Number.isFinite(at) ? at : 0) });
  };
  const config = await readJson(configFile);
  for (const [p, v] of Object.entries(config?.projects || {})) add(p, v?.lastStartTime);
  const dir = path.join(claudeDir, 'sessions');
  for (const f of await listDir(dir)) {
    if (!f.isFile() || !f.name.endsWith('.json')) continue;
    const s = await readJson(path.join(dir, f.name));
    add(s?.cwd, s?.startedAt);
  }
  const skip = new Set([home, ...roots, ...exclude].map(keyOf));
  const tempKeys = temp.map((t) => keyOf(t) + path.sep);
  return [...found].filter(([key, v]) => {
    if (skip.has(key) || path.parse(v.path).root.toLowerCase() === key) return false;
    if (tempKeys.some((t) => key.startsWith(t))) return false;
    try { return fs.statSync(v.path).isDirectory(); } catch { return false; }
  }).map(([, v]) => v);
}

module.exports = { listProjects, scanStarted, encodePath };
