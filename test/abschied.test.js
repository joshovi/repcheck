'use strict';

// Abschiedsseite + anonyme Installations-Kennung (RepCheck v1.86.0, RookHub ≥ 1.179.0): `rcInstallId` wird beim Install
// erzeugt und bleibt stabil, setUninstallURL zeigt /repcheck/bye mit Version, Browser, Sprache und Kennung (nie Token-
// oder Konto-Daten), die Kennung reist bei Gast-Anlage mit und wird nach dem Verbinden einmal gemeldet (POST install).

const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const Rookhub = require('../extension/lib/rookhub-client.js');
const { lies } = require('./helpers/quelle.js');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function worker(storage, { ua = 'Mozilla/5.0 Chrome/141', langs = ['de-AT'], version = '1.86.0' } = {}) {
  const urls = [];
  const onInstalled = [];
  const onChanged = [];
  const noop = { addListener() {} };
  const chrome = {
    runtime: { id: 'probe', onMessage: noop, onInstalled: { addListener: (f) => onInstalled.push(f) },
      getURL: (p) => 'chrome-extension://probe/' + p, getManifest: () => ({ version }),
      setUninstallURL: (u) => { urls.push(u); return Promise.resolve(); } },
    storage: {
      local: {
        get: (k, cb) => { const out = {}; for (const x of (Array.isArray(k) ? k : [k])) if (x in storage) out[x] = storage[x]; cb(out); },
        set: (o, cb) => { Object.assign(storage, o); if (cb) cb(); },
        remove: (k, cb) => { delete storage[k]; if (cb) cb(); },
      },
      onChanged: { addListener: (f) => onChanged.push(f) },
    },
    tabs: { onUpdated: noop, onRemoved: noop, create() {} },
    action: { setBadgeText() {}, setBadgeBackgroundColor() {} },
  };
  const ctx = vm.createContext({ chrome, console, URL, setTimeout, clearTimeout, setInterval, clearInterval,
    navigator: { userAgent: ua, languages: langs, language: langs[0] }, crypto: require('node:crypto').webcrypto,
    fetch: async () => ({ ok: false, status: 404, text: async () => '' }) });
  vm.runInContext(lies('background.js'), ctx);
  const warte = () => new Promise((r) => setTimeout(r, 5));
  return { ctx, urls, onInstalled, onChanged, warte };
}

test('Kennung: beim Start/Install erzeugt (UUID v4), danach stabil; keine Token-Daten darin', async () => {
  const storage = {};
  const w = worker(storage);
  for (const f of w.onInstalled) f({ reason: 'install' });
  await w.warte();
  assert.match(storage.rcInstallId, UUID);
  const erst = storage.rcInstallId;
  const w2 = worker(storage);   // Neustart des Workers
  for (const f of w2.onInstalled) f({ reason: 'update', previousVersion: '1.85.0' });
  await w2.warte();
  assert.strictEqual(storage.rcInstallId, erst);
  // Die Lib nimmt dieselbe Kennung und erzeugt sonst eine eigene, ebenso stabile.
  const fake = { storage: { local: { get: (k, cb) => { const o = {}; for (const x of k) if (x in storage) o[x] = storage[x]; cb(o); }, set: (o, cb) => { Object.assign(storage, o); cb && cb(); } } } };
  assert.strictEqual(await Rookhub.ensureInstallId(fake), erst);
  delete storage.rcInstallId;
  const neu = await Rookhub.ensureInstallId(fake);
  assert.match(neu, UUID);
  assert.strictEqual(await Rookhub.ensureInstallId(fake), neu);
  assert.match(Rookhub.newInstallId(), UUID);
});

test('Abschiedsseite: Origin der RookHub-Adresse, v/b/l/i, keine Token-Daten, höchstens 1023 Zeichen', async () => {
  const storage = { rookhubConfig: { url: 'https://mein.rookhub.example/pfad', token: 'rkh_GEHEIM_rest', tokenId: 42 },
    rookhubGuest: { url: 'https://mein.rookhub.example', token: 'rkh_GAST_rest', tokenId: 9 }, rcLang: 'hr' };
  const w = worker(storage, { ua: 'Mozilla/5.0 Firefox/142.0', version: '1.86.0' });
  await w.warte();
  const url = w.urls[w.urls.length - 1];
  const u = new URL(url);
  assert.strictEqual(u.origin + u.pathname, 'https://mein.rookhub.example/repcheck/bye');
  assert.deepStrictEqual([...u.searchParams.keys()], ['v', 'b', 'l', 'i']);
  assert.strictEqual(u.searchParams.get('v'), '1.86.0');
  assert.strictEqual(u.searchParams.get('b'), 'firefox');
  assert.strictEqual(u.searchParams.get('l'), 'hr');
  assert.strictEqual(u.searchParams.get('i'), storage.rcInstallId);
  // Die Kennung ist eine zufällige UUID und darf zufällig „42" enthalten — nur die übrigen Teile prüfen.
  const ohneKennung = url.replace(u.searchParams.get('i'), '');
  assert.doesNotMatch(ohneKennung, /rkh_|GEHEIM|GAST|42|tokenId/);
  for (const [k, val] of u.searchParams) assert.ok(!['42', '9'].includes(val) && !/rkh_/.test(val), k + '=' + val);
  assert.ok(url.length <= 1023);
  // Ohne Adresse: Standard-Instanz; Sprache aus dem Browser (de-AT → de), sonst en; Edge erkannt.
  const ohne = worker({}, { ua: 'Mozilla/5.0 Chrome/141 Edg/141', langs: ['de-AT', 'en'] });
  await ohne.warte();
  const v = new URL(ohne.urls.pop());
  assert.strictEqual(v.origin, 'https://rookhub.oberschmid.homes');
  assert.strictEqual(v.searchParams.get('l'), 'de');
  assert.strictEqual(v.searchParams.get('b'), 'edge');
  assert.strictEqual(new URL(worker({}, { langs: ['fr-FR'] }).ctx.byeUrl(null, '1', 'other', 'en', 'x')).searchParams.get('l'), 'en');
  // Überlange Adresse → Standard-Instanz statt einer abgeschnittenen URL.
  const lang = w.ctx.byeUrl('https://' + 'a'.repeat(1100) + '.example', '1.86.0', 'chrome', 'en', 'id');
  assert.ok(lang.startsWith('https://rookhub.oberschmid.homes/repcheck/bye?'));
  // Klartext-HTTP zählt nur für localhost.
  assert.ok(w.ctx.byeUrl('http://evil.example', '1', 'chrome', 'en', 'id').startsWith('https://rookhub.oberschmid.homes/'));
});

test('Abschiedsseite folgt rookhubConfig und rcLang', async () => {
  const storage = {};
  const w = worker(storage);
  await w.warte();
  const vorher = w.urls.length;
  storage.rookhubConfig = { url: 'https://neu.example' };
  storage.rcLang = 'en';
  for (const f of w.onChanged) f({ rookhubConfig: { newValue: storage.rookhubConfig }, rcLang: { newValue: 'en' } }, 'local');
  await w.warte();
  assert.ok(w.urls.length > vorher);
  const u = new URL(w.urls[w.urls.length - 1]);
  assert.strictEqual(u.origin, 'https://neu.example');
  assert.strictEqual(u.searchParams.get('l'), 'en');
  const n = w.urls.length;
  for (const f of w.onChanged) f({ chessableButtons: { newValue: {} } }, 'local');
  await w.warte();
  assert.strictEqual(w.urls.length, n, 'fremde Schlüssel setzen nichts neu');
});

test('Worker und Lib benutzen dieselben Schlüssel und dieselbe Browser-Erkennung', () => {
  const bg = lies('background.js');
  assert.match(bg, new RegExp("const INSTALL_ID_KEY = '" + Rookhub.INSTALL_ID_KEY + "'"));
  assert.match(bg, new RegExp("const INSTALL_REPORTED_KEY = '" + Rookhub.INSTALL_REPORTED_KEY + "'"));
  const w = worker({});
  for (const ua of ['Mozilla/5.0 Firefox/142', 'Chrome/141 Edg/141', 'Chrome/141', 'Safari']) {
    assert.strictEqual(w.ctx.browserKey(ua), Rookhub.browserKey(ua), ua);
  }
});

function fakeChrome(storage, antwort) {
  const gesendet = [];
  const chrome = {
    storage: { local: {
      get: (keys, cb) => { const out = {}; for (const k of (Array.isArray(keys) ? keys : [keys])) if (k in storage) out[k] = storage[k]; cb(out); },
      set: (obj, cb) => { Object.assign(storage, obj); if (cb) cb(); },
      remove: (k, cb) => { delete storage[k]; if (cb) cb(); },
    } },
    runtime: { id: 'probe', lastError: null, getManifest: () => ({ version: '1.86.0' }),
      sendMessage: (msg, cb) => { gesendet.push(msg); cb(antwort(msg)); } },
  };
  return { chrome, gesendet };
}

test('Gast-Anlage schickt die Kennung mit (kein Token im Rumpf)', async () => {
  const storage = { rcInstallId: '11111111-2222-4333-8444-555555555555' };
  const { chrome, gesendet } = fakeChrome(storage, () => ({ ok: true, status: 200, body: { token: 'rkh_g', tokenId: 1 } }));
  await Rookhub.createGuest(chrome, 'https://rookhub.oberschmid.homes', (k) => k);
  const body = JSON.parse(gesendet[0].body);
  assert.strictEqual(body.installId, storage.rcInstallId);
  assert.ok(body.client);
  assert.deepStrictEqual(Object.keys(body).sort(), ['client', 'installId']);
});

test('POST install: einmal je Token+Version, 404 still gemerkt, Fehler beim nächsten Öffnen erneut', async () => {
  const storage = { rcInstallId: '11111111-2222-4333-8444-555555555555' };
  let status = 500;
  const { chrome, gesendet } = fakeChrome(storage, () => ({ ok: status < 300, status, body: {} }));
  const cfg = { url: 'https://rookhub.example', token: 'rkh_x', tokenId: 42 };
  assert.ok((await Rookhub.reportInstallOnce(chrome, cfg, (k) => k)).error);
  assert.strictEqual(storage.rcInstallReported, undefined, 'Fehler wird nicht gemerkt');
  status = 200;
  assert.deepStrictEqual(await Rookhub.reportInstallOnce(chrome, cfg, (k) => k), { ok: true, status: 200 });
  assert.deepStrictEqual(await Rookhub.reportInstallOnce(chrome, cfg, (k) => k), { skipped: true });
  assert.strictEqual(gesendet.length, 2);
  assert.strictEqual(gesendet[1].url, 'https://rookhub.example/api/extension/install');
  assert.strictEqual(gesendet[1].headers.Authorization, 'Bearer rkh_x');
  assert.deepStrictEqual(JSON.parse(gesendet[1].body), { installId: storage.rcInstallId, version: '1.86.0', browser: 'other' });
  assert.strictEqual(storage.rcInstallReported, 'https://rookhub.example|id42|1.86.0');
  // Gast ohne Token-Id: Merker über einen kurzen Hash, nie der Token selbst; 404 (ältere RookHub) wird still gemerkt.
  status = 404;
  const gast = { url: 'https://rookhub.example', token: 'rkh_GAST_geheim', guest: true };
  assert.deepStrictEqual(await Rookhub.reportInstallOnce(chrome, gast, (k) => k), { ok: false, status: 404 });
  assert.doesNotMatch(storage.rcInstallReported, /rkh_|GAST|geheim/);
  assert.deepStrictEqual(await Rookhub.reportInstallOnce(chrome, gast, (k) => k), { skipped: true });
  // Worker merkt nach dem Verbinden denselben Schlüssel wie das Popup (kein doppelter Aufruf).
  assert.match(lies('background.js'), /new URL\(baseUrl\)\.origin \+ '\|id' \+ tokenId \+ '\|' \+ version/);
});

test('Popup meldet beim Öffnen mit Token/Gast und nach „Token von Hand speichern"', () => {
  assert.match(lies('popup-repertoires.js'), /readRookhubConfigFromStorage\(\);\s*\n\s*if \(cfg\) self\.RepCheckRookhub\.reportInstallOnce\(chrome, cfg, t\)/);
  assert.match(lies('popup-connection.js'), /reportInstallOnce\(chrome, \{ url, token \}, t\)/);
});
