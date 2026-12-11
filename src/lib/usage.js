const fs = require('fs');
const path = require('path');
const readline = require('readline');

// --- Kota -----------------------------------------------------------------
// Açık kalan eski oturumlar eski yüzdeyi tekrar tekrar yazabilir. Aynı pencerede
// kullanım yalnızca artar; bu yüzden yüksek olan, yeni pencerede ise yeni veri geçerlidir.
const SAME_WINDOW_SEC = 300;

function mergeQuota(prev, rateLimits, nowMs) {
  const out = { ...prev };
  for (const k of ['five_hour', 'seven_day']) {
    const n = rateLimits?.[k];
    if (!n || !Number.isFinite(n.used_percentage) || !Number.isFinite(n.resets_at)) continue;
    if (n.resets_at * 1000 <= nowMs) continue;
    const p = prev?.[k];
    const diff = p ? n.resets_at - p.resets_at : Infinity;
    if (diff > SAME_WINDOW_SEC || (Math.abs(diff) <= SAME_WINDOW_SEC && n.used_percentage > p.used_percentage)) {
      out[k] = { used_percentage: n.used_percentage, resets_at: n.resets_at };
    }
  }
  return out;
}

// --- Token ----------------------------------------------------------------
const cache = new Map(); // dosya -> { mtime, size, rows }

async function parseFile(file) {
  const rows = new Map();
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.includes('"usage"') || !line.includes('"assistant"')) continue;
    try {
      const j = JSON.parse(line);
      const u = j.message?.usage;
      if (j.type !== 'assistant' || !u || j.message.model === '<synthetic>') continue;
      // Tek yanıt birden çok satıra bölünür; aynı kimlikte son satır geçerlidir.
      rows.set(`${j.message.id}:${j.requestId}`, {
        t: Date.parse(j.timestamp),
        n: (u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_creation_input_tokens || 0),
        cached: u.cache_read_input_tokens || 0,
      });
    } catch { /* yarım satır */ }
  }
  return rows;
}

async function walk(dir, out = []) {
  let entries = [];
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await walk(p, out);
    else if (e.name.endsWith('.jsonl')) out.push(p);
  }
  return out;
}

async function tokenUsage(claudeProjects, now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const week = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6).getTime();
  const merged = new Map(); // devam/çatal oturumlar aynı yanıtı kopyalar
  for (const file of await walk(claudeProjects)) {
    try {
      const st = await fs.promises.stat(file);
      if (st.mtimeMs < week) { cache.delete(file); continue; }
      let c = cache.get(file);
      if (!c || c.mtime !== st.mtimeMs || c.size !== st.size) {
        c = { mtime: st.mtimeMs, size: st.size, rows: await parseFile(file) };
        cache.set(file, c);
      }
      for (const [k, v] of c.rows) merged.set(k, v);
    } catch { /* silinmiş dosya */ }
  }
  const res = { today: 0, week: 0, todayCached: 0, weekCached: 0 };
  for (const r of merged.values()) {
    if (r.t >= week) { res.week += r.n; res.weekCached += r.cached; }
    if (r.t >= today) { res.today += r.n; res.todayCached += r.cached; }
  }
  return res;
}

module.exports = { mergeQuota, tokenUsage };
