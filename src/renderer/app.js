const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

const tabs = [];
let active = null, projects = [], openPath = null, settings, quota = {}, theme, winBuild = 0;

// --- Biçimleme ---
function ago(ms) {
  const m = Math.floor((Date.now() - ms) / 60000);
  if (m < 1) return 'şimdi';
  if (m < 60) return `${m} dk önce`;
  if (m < 1440) return `${Math.floor(m / 60)} sa önce`;
  const d = Math.floor(m / 1440);
  if (d < 30) return `${d} gün önce`;
  return new Date(ms).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric' });
}
function group(ms) {
  const n = new Date(), day = new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime();
  if (ms >= day) return 'Bugün';
  if (ms >= day - 6 * 864e5) return 'Son 7 gün';
  if (ms >= day - 29 * 864e5) return 'Son 30 gün';
  return 'Daha eski';
}
function until(sec) {
  const m = Math.max(1, Math.ceil((sec * 1000 - Date.now()) / 60000));
  if (m >= 1440) return `${Math.floor(m / 1440)} gün ${Math.floor((m % 1440) / 60)} sa`;
  if (m >= 60) return `${Math.floor(m / 60)} sa ${m % 60} dk`;
  return `${m} dk`;
}
const num = (n) => n.toLocaleString('tr-TR', { maximumFractionDigits: 1 });
const compact = (n) => (n >= 1e9 ? `${num(n / 1e9)} milyar` : n >= 1e6 ? `${num(n / 1e6)} milyon` : n >= 1e3 ? `${num(Math.round(n / 1e3))} bin` : num(n)) + ' token';

// --- Kota ---
function meter(id, label, w) {
  const box = $(id);
  const live = w && w.resets_at * 1000 > Date.now();
  const used = live ? Math.min(100, Math.round(w.used_percentage)) : 0;
  box.className = 'meter' + (used >= 90 ? ' crit' : used >= 75 ? ' warn' : '');
  const fill = el('div', { className: 'fill' }); fill.style.width = used + '%';
  const when = live ? new Date(w.resets_at * 1000).toLocaleString('tr-TR', { weekday: 'long', hour: '2-digit', minute: '2-digit' }) : '';
  box.title = live ? `Sıfırlanma: ${when}` : 'Bir Claude oturumundan yanıt gelince güncellenir.';
  box.replaceChildren(
    el('div', { className: 'top' }, el('span', { textContent: label }),
      el('b', { className: live ? '' : 'none', textContent: live ? `%${100 - used} kaldı` : w ? 'Süre doldu, yeni veri bekleniyor' : 'Veri yok' })),
    el('div', { className: 'track' }, fill),
    ...(live ? [el('div', { className: 'sub' }, el('span', { textContent: `%${used} kullanıldı` }), el('span', { textContent: `${until(w.resets_at)} sonra sıfırlanır` }))] : []));
}
function drawQuota() { meter('m5', '5 saatlik kota', quota?.five_hour); meter('m7', 'Haftalık kota', quota?.seven_day); }
async function loadTokens() {
  const t = await window.api.tokens();
  $('tokDay').textContent = compact(t.today);
  $('tokWeek').textContent = compact(t.week);
}

// --- Projeler ---
async function loadProjects() { projects = await window.api.projects(); nameProjects(); drawProjects(); }
// Aynı adlı projeler üst klasörüyle ayırt edilir.
function nameProjects() {
  const count = {};
  for (const p of projects) count[fold(p.name)] = (count[fold(p.name)] || 0) + 1;
  for (const p of projects) if (count[fold(p.name)] > 1) p.parent = p.path.split('\\').at(-2);
}
const fold = (s) => s.toLocaleLowerCase('tr-TR');

function drawProjects() {
  const q = fold($('q').value.trim());
  const shown = projects.filter((p) => !q || fold(p.name).includes(q) || fold(p.path).includes(q));
  const list = $('list'), keep = list.scrollTop, focused = document.activeElement?.dataset?.path;
  const out = [];
  let g = null;
  for (const p of shown) {
    if (group(p.lastUsed) !== g) { g = group(p.lastUsed); out.push(el('h2', { textContent: g })); }
    const isOpen = p.path === openPath;
    const row = el('button', { className: 'row', title: p.path, onclick: () => { openPath = isOpen ? null : p.path; drawProjects(); } },
      el('span', { className: 'n' }, p.name, ...(p.parent ? [el('small', { textContent: p.parent })] : []), ...(fresh.has(p.path) ? [el('small', { className: 'new', textContent: 'yeni' })] : [])),
      el('span', { className: 't', textContent: ago(p.lastUsed), title: new Date(p.lastUsed).toLocaleString('tr-TR') }));
    row.dataset.path = p.path;
    row.setAttribute('aria-expanded', isOpen);
    const box = el('div', { className: 'proj' + (isOpen ? ' open' : '') + (tabs.some((t) => t.cwd === p.path) ? ' live' : '') }, row);
    if (isOpen) {
      box.append(el('div', { className: 'more' },
        el('div', { className: 'path' }, p.path, ...(p.added ? [el('button', {
          textContent: 'Listeden çıkar', title: 'Klasör silinmez',
          onclick: async () => { openPath = null; await window.api.removeProject(p.path); loadProjects(); },
        })] : [])),
        el('div', { className: 'acts' },
          el('button', { className: 'btn' + (p.sessions ? ' main' : ''), textContent: 'Devam et', disabled: !p.sessions, title: p.sessions ? 'claude -c' : 'Bu klasörde Claude geçmişi yok', onclick: () => openTab(p.name, p.path, 'continue') }),
          el('button', { className: 'btn' + (p.sessions ? '' : ' main'), textContent: 'Yeni', title: 'claude', onclick: () => openTab(p.name, p.path, 'new') }),
          el('button', { className: 'btn', textContent: 'Terminal', title: 'Claude olmadan PowerShell', onclick: () => openTab(p.name, p.path, 'shell') }))));
    }
    out.push(box);
  }
  if (!shown.length) out.push(el('div', { className: 'none', textContent: q ? 'Eşleşen proje yok.' : 'Proje bulunamadı. Ayarlar’dan klasör ekle.' }));
  list.replaceChildren(...out);
  list.scrollTop = keep;
  if (focused) [...list.querySelectorAll('.row')].find((r) => r.dataset.path === focused)?.focus({ preventScroll: true });
}

// --- Sekmeler ---
function drawTabs() {
  $('tabs').replaceChildren(...tabs.map((t) => {
    const go = el('button', { className: 'go', title: t.title || t.cwd || t.name, onclick: () => show(t) }, t.name);
    if (t.tag) go.append(el('small', { textContent: t.tag }));
    go.setAttribute('role', 'tab');
    go.setAttribute('aria-selected', t === active);
    const x = el('button', { className: 'x', textContent: '×', title: 'Kapat (Ctrl+Shift+W)', onclick: () => closeTab(t) });
    x.setAttribute('aria-label', `${t.name} sekmesini kapat`);
    const d = el('div', { className: 'tab' + (t === active ? ' on' : '') + (t.bell ? ' bell' : '') + (t.dead ? ' dead' : '') }, go, x);
    d.onauxclick = (e) => { if (e.button === 1) closeTab(t); };
    return d;
  }));
  $('tabs').querySelector('.on')?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  $('empty').hidden = tabs.length > 0;
}

function show(t) {
  active = t;
  for (const x of tabs) x.el.classList.toggle('on', x === t);
  if (t) { t.bell = false; t.fit.fit(); t.term.focus(); }
  drawTabs();
}
function cycle(step) { if (tabs.length) show(tabs[(tabs.indexOf(active) + step + tabs.length) % tabs.length]); }

function closeTab(t) {
  const i = tabs.indexOf(t);
  if (i < 0) return;
  if (t.id && !t.dead) window.api.kill(t.id);
  tabs.splice(i, 1);
  t.ro.disconnect(); t.term.dispose(); t.el.remove();
  if (active === t) show(tabs[Math.min(i, tabs.length - 1)] || null); else drawTabs();
  loadProjects();
}

async function paste(term) { const s = await window.api.clipRead(); if (s) term.paste(s); }

function keys(t) {
  return (e) => {
    const k = e.key.toLowerCase();
    // Shift+Enter: Claude Code içinde yeni satır
    if (e.shiftKey && !e.ctrlKey && !e.altKey && k === 'enter') {
      if (e.type === 'keydown') { e.preventDefault(); window.api.write(t.id, '\x1b\r'); }
      return false;
    }
    if (!e.ctrlKey || e.altKey) return true;
    if (k === 'tab' || (e.shiftKey && (k === 't' || k === 'w'))) return false; // pencere kısayolları
    if (k === 'c' && (t.term.hasSelection() || e.shiftKey)) {
      if (e.type === 'keydown') { e.preventDefault(); window.api.clipWrite(t.term.getSelection()); t.term.clearSelection(); }
      return false;
    }
    if (k === 'v') {
      if (e.type === 'keydown') { e.preventDefault(); paste(t.term); }
      return false;
    }
    return true;
  };
}

async function openTab(name, cwd, mode) {
  const div = el('div', { className: 'term' });
  $('terms').append(div);
  const term = new Terminal({
    fontFamily: '"Cascadia Mono", Consolas, monospace', fontSize: settings.font, lineHeight: 1.15, cursorBlink: true, scrollback: 10000,
    minimumContrastRatio: 4.5, theme: termTheme(theme), windowsPty: { backend: 'conpty', buildNumber: winBuild },
  });
  const t = { name, cwd, tag: mode === 'shell' ? 'terminal' : '', term, el: div, fit: new FitAddon.FitAddon(), id: null };
  term.loadAddon(t.fit);
  term.loadAddon(new WebLinksAddon.WebLinksAddon((_e, u) => window.api.openUrl(u)));
  term.open(div);
  term.attachCustomKeyEventHandler(keys(t));
  term.onData((d) => t.id && !t.dead && window.api.write(t.id, d));
  term.onResize(({ cols, rows }) => t.id && !t.dead && window.api.resize(t.id, cols, rows));
  term.onTitleChange((s) => { t.title = s; });
  term.onBell(() => { if (t !== active && !t.bell) { t.bell = true; drawTabs(); } });
  div.oncontextmenu = (e) => {
    e.preventDefault();
    if (term.hasSelection()) { window.api.clipWrite(term.getSelection()); term.clearSelection(); } else paste(term);
  };
  let timer;
  t.ro = new ResizeObserver(() => { clearTimeout(timer); timer = setTimeout(() => tabs.includes(t) && t.fit.fit(), 60); });
  t.ro.observe(div);
  tabs.push(t);
  show(t);
  drawProjects();
  try {
    const id = await window.api.create({ cwd, mode, cols: term.cols, rows: term.rows });
    if (!tabs.includes(t)) { window.api.kill(id); return; }
    t.id = id;
    window.api.resize(id, term.cols, term.rows);
    for (const d of early.get(id) || []) term.write(d);
    early.delete(id);
    if (lost.has(id)) ended(t, lost.get(id));
  } catch (e) {
    t.dead = true;
    term.write(`\x1b[31mSekme açılamadı: ${e.message}\x1b[0m`);
    drawTabs();
  }
}

// Kimlik dönmeden gelen çıktı kaybolmasın.
const early = new Map(), lost = new Map();
window.api.onData((id, d) => {
  const t = tabs.find((x) => x.id === id);
  if (t) t.term.write(d);
  else if (tabs.some((x) => !x.id && !x.dead)) early.set(id, [...(early.get(id) || []), d]);
});
function ended(t, code) {
  t.dead = true;
  if (code === 0) return closeTab(t);
  t.term.write(`\r\n\x1b[2m[Oturum kapandı, kod ${code}]\x1b[0m`);
  drawTabs();
}
window.api.onExit((id, code) => {
  const t = tabs.find((x) => x.id === id);
  if (t) ended(t, code); else if (tabs.some((x) => !x.id && !x.dead)) lost.set(id, code);
});

// --- Tema ve ayarlar ---
function setTheme(key) {
  if (!THEMES[key]) key = 'cini';
  theme = THEMES[key];
  settings.theme = key;
  const s = document.documentElement.style;
  for (const k of ['bg', 'panel', 'bar', 'line', 'fg', 'dim', 'acc', 'on']) s.setProperty('--' + k, theme[k]);
  s.setProperty('--warn', theme.ansi.yellow);
  s.setProperty('--crit', theme.ansi.red);
  s.colorScheme = theme.light ? 'light' : 'dark';
  for (const t of tabs) t.term.options.theme = termTheme(theme);
  sendBar();
  drawPop();
}
// Pencere düğmelerinin yüksekliği, ölçeklenen başlıkla aynı kalmalı.
const sendBar = () => window.api.setTheme(settings.theme, { color: theme.bar, symbol: theme.fg, height: Math.round(44 * settings.ui / 100) - 1 });

const SIZE = { font: { min: 8, max: 28, def: 12 }, ui: { min: 70, max: 150, def: 90 } };
function setSize(k, v) {
  const s = SIZE[k];
  const n = Number(v);
  settings[k] = Math.min(s.max, Math.max(s.min, Number.isFinite(n) ? n : s.def));
  document.documentElement.style.setProperty('--ui', settings.ui / 100);
  for (const t of tabs) t.term.options.fontSize = settings.font;
  active?.fit.fit();
  $('vFont').textContent = settings.font + ' px';
  $('vUi').textContent = '%' + settings.ui;
  window.api.setSize({ ui: settings.ui, font: settings.font });
  if (k === 'ui') sendBar();
}
function drawPop() {
  $('themes').replaceChildren(...Object.entries(THEMES).map(([k, v]) => {
    const i = el('i'); i.style.background = `linear-gradient(90deg, ${v.bg} 0 55%, ${v.panel} 55% 82%, ${v.acc} 82%)`;
    const b = el('button', { className: 'sw', onclick: () => setTheme(k) }, i, v.name);
    b.setAttribute('aria-pressed', settings.theme === k);
    return b;
  }));
  $('roots').replaceChildren(...settings.roots.map((r) => {
    const b = el('button', { textContent: '×', title: 'Listeden çıkar (klasör silinmez)', onclick: async () => { settings.roots = (await window.api.removeRoot(r)).roots; drawPop(); loadProjects(); } });
    b.setAttribute('aria-label', `${r} klasörünü listeden çıkar`);
    return el('li', {}, el('span', { textContent: r }), b);
  }));
}
function pop(on) { $('pop').hidden = !on; $('gear').setAttribute('aria-expanded', on); }

$('gear').onclick = () => pop($('pop').hidden);
$('addRoot').onclick = async () => { settings.roots = (await window.api.addRoot()).roots; drawPop(); loadProjects(); };
// Yakalama aşaması: tema seçimi düğmeyi yeniden çizmeden önce konum bilinsin.
document.addEventListener('mousedown', (e) => { if (!$('pop').contains(e.target) && !$('gear').contains(e.target)) pop(false); }, true);
$('add').onclick = () => openTab('PowerShell', null, 'shell');
$('newProj').onclick = async () => {
  const picked = await window.api.addProject();
  if (!picked) return;
  $('q').value = '';
  await loadProjects();
  openPath = projects.find((p) => p.path.toLowerCase() === picked.toLowerCase())?.path ?? null;
  drawProjects();
  const box = $('list').querySelector('.proj.open');
  box?.scrollIntoView({ block: 'nearest' });
  box?.querySelector('.acts .main')?.focus();
};
const fresh = new Set(); // bu açılışta Tara ile bulunanlar
let msgTimer;
$('scan').onclick = async () => {
  const btn = $('scan'), msg = $('scanMsg');
  clearTimeout(msgTimer);
  btn.disabled = true;
  btn.textContent = 'Taranıyor…';
  try {
    const before = new Set(projects.map((p) => p.path.toLowerCase()));
    await window.api.scan();
    await loadProjects();
    // Listenin kendiliğinden yakaladıkları da yeni sayılır.
    const found = projects.filter((p) => !before.has(p.path.toLowerCase()));
    for (const p of found) fresh.add(p.path);
    if (found.length) $('q').value = '';
    drawProjects();
    msg.textContent = found.length ? `${found.length} proje eklendi: ${found.map((p) => p.name).join(', ')}` : 'Yeni proje bulunamadı.';
  } catch (e) {
    msg.textContent = `Taranamadı: ${e.message}`;
  }
  msg.hidden = false;
  btn.disabled = false;
  btn.textContent = 'Tara';
  msgTimer = setTimeout(() => { msg.hidden = true; }, 10000);
};
$('q').oninput = drawProjects;
$('q').onkeydown = (e) => { if (e.key === 'Enter') { const r = $('list').querySelector('.row'); if (r) { openPath = r.dataset.path; drawProjects(); $('list').querySelector('.acts .main')?.focus(); } } };
window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (k === 'escape' && !$('pop').hidden) { pop(false); return; }
  if (!e.ctrlKey || e.altKey) return;
  if (k === 'tab') { e.preventDefault(); cycle(e.shiftKey ? -1 : 1); }
  else if (e.shiftKey && k === 't') { e.preventDefault(); $('add').click(); }
  else if (e.shiftKey && k === 'w') { e.preventDefault(); if (active) closeTab(active); }
});
for (const b of document.querySelectorAll('.step button')) b.onclick = () => setSize(b.dataset.k, settings[b.dataset.k] + Number(b.dataset.d));
window.addEventListener('focus', loadProjects);

window.api.onQuota((q) => { quota = q; drawQuota(); });
(async () => {
  [settings, quota, winBuild] = await Promise.all([window.api.settings(), window.api.quota(), window.api.build()]);
  setSize('font', settings.font);
  setTheme(settings.theme);
  setSize('ui', settings.ui);
  drawQuota();
  await loadProjects();
  loadTokens();
  setInterval(() => { drawQuota(); loadProjects(); loadTokens(); }, 60000);
})();
