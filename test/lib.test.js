const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { listProjects, scanStarted, encodePath } = require('../src/lib/projects');
const { mergeQuota, tokenUsage } = require('../src/lib/usage');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tc-'));

test('projeler: klasör ve Claude geçmişi birleşir, kök ve silinmişler elenir', async () => {
  const t = tmp(), root = path.join(t, 'kok'), cp = path.join(t, 'claude');
  for (const n of ['vtx vrx', 'bos', '.git']) fs.mkdirSync(path.join(root, n), { recursive: true });
  const other = path.join(t, 'disarida'); fs.mkdirSync(other);
  const hist = (p, lines) => {
    const d = path.join(cp, encodePath(p)); fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'a.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n'));
  };
  // İlk cwd başka yer: eşleşen seçilmeli.
  hist(path.join(root, 'vtx vrx'), [{ cwd: t }, { cwd: path.join(root, 'vtx vrx') }]);
  hist(other, [{ cwd: other }]);
  hist(root, [{ cwd: root }]);
  hist(path.join(t, 'silinmis'), [{ cwd: path.join(t, 'silinmis') }]);
  const r = await listProjects({ roots: [root], claudeProjects: cp, home: os.homedir() });
  assert.deepEqual(r.map((p) => [p.name, p.sessions]).sort(), [['bos', 0], ['disarida', 1], ['vtx vrx', 1]]);
});

test('kota: eski oturum yeni yüzdeyi ezmez, yeni pencere geçer', () => {
  const now = 1_000_000_000_000, r = now / 1000 + 5000;
  const w = (u, at) => ({ seven_day: { used_percentage: u, resets_at: at } });
  assert.deepEqual(mergeQuota(w(66, r), w(40, r), now), w(66, r));
  assert.deepEqual(mergeQuota(w(66, r), w(70, r + 1), now), w(70, r + 1));
  assert.deepEqual(mergeQuota(w(66, r), w(3, r + 604800), now), w(3, r + 604800));
  assert.deepEqual(mergeQuota(w(66, r), w(99, r - 4000), now), w(66, r));
  assert.deepEqual(mergeQuota({}, w(99, now / 1000 - 1), now), {});
  assert.deepEqual(mergeQuota({}, undefined, now), {});
});

test('token: tekrar eden yanıt bir kez sayılır, gün sınırı doğru', async () => {
  const t = tmp(), now = new Date();
  const row = (id, ts, out) => JSON.stringify({ type: 'assistant', requestId: 'r' + id, timestamp: ts.toISOString(),
    message: { id, model: 'm', usage: { input_tokens: 10, output_tokens: out, cache_creation_input_tokens: 5, cache_read_input_tokens: 100 } } });
  const at = (days) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - days, 12);
  fs.writeFileSync(path.join(t, 'a.jsonl'), [row('1', at(0), 1), row('1', at(0), 20), row('2', at(2), 5), row('3', at(9), 999), '{yarım'].join('\n'));
  fs.writeFileSync(path.join(t, 'b.jsonl'), row('1', at(0), 20));
  assert.deepEqual(await tokenUsage(t, now), { today: 35, week: 55, todayCached: 100, weekCached: 200 });
});

test('projeler: elle eklenen klasör listede kalır, geçmişle birleşir', async () => {
  const t = tmp(), cp = path.join(t, 'claude'), yeni = path.join(t, 'yeni'), eski = path.join(t, 'eski');
  fs.mkdirSync(yeni); fs.mkdirSync(eski);
  const d = path.join(cp, encodePath(eski)); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'a.jsonl'), JSON.stringify({ cwd: eski }));
  const at = Date.now() + 1000;
  const r = await listProjects({ roots: [], added: [{ path: yeni, at }, { path: eski, at }, { path: path.join(t, 'yok'), at }], claudeProjects: cp, home: t });
  assert.deepEqual(r.map((p) => [p.name, p.sessions, p.added]).sort(), [['eski', 1, true], ['yeni', 0, true]]);
  // Geçmişi olmayan, eklendiği an ile en üstte.
  assert.equal(r[0].name, 'yeni');
});

test('tara: başlatılmış klasörleri bulur; bilinen, çıkarılan, kök, geçici ve silinmişleri eler', async () => {
  const t = fs.realpathSync.native(tmp()), mk = (n) => { const p = path.join(t, n); fs.mkdirSync(p, { recursive: true }); return p; };
  const [home, root, a, b, known, hidden, temp] = ['home', 'kok', 'a', 'b', 'bilinen', 'cikarilan', 'gecici'].map(mk);
  const inTemp = mk('gecici/x'), claudeDir = mk('claude'), configFile = path.join(t, 'claude.json');
  mk('claude/sessions');
  const slash = (p) => p.replace(/\\/g, '/');
  fs.writeFileSync(configFile, JSON.stringify({ projects: Object.fromEntries(
    [a, home, root, known, hidden, inTemp, path.join(t, 'yok'), 'D:/'].map((p) => [slash(p), { lastStartTime: 5 }])) }));
  fs.writeFileSync(path.join(claudeDir, 'sessions', '1.json'), JSON.stringify({ cwd: b, startedAt: 9 }));
  fs.writeFileSync(path.join(claudeDir, 'sessions', '2.json'), JSON.stringify({ cwd: a.toUpperCase(), startedAt: 7 }));
  fs.writeFileSync(path.join(claudeDir, 'sessions', '3.json'), '{bozuk');
  const r = await scanStarted({ home, claudeDir, configFile, roots: [root], exclude: [known, hidden], temp: [temp] });
  assert.deepEqual(r.sort((x, y) => x.at - y.at), [{ path: a, at: 7 }, { path: b, at: 9 }]);
  assert.deepEqual(await scanStarted({ home, claudeDir: temp, configFile: 'yok.json', roots: [], exclude: [], temp: [] }), []);
});
