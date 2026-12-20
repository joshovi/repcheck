'use strict';

// Gäste dürfen alles, Leerzustand der Prüfung, Einstellung „Neue Repertoires automatisch für die Prüfung verwenden"
// (RepCheck v1.85.0, braucht RookHub ≥ 1.179.0). Anlass 20.12.2026: 27 externe Konten hatten RepCheck verbunden, nur 5
// ein Repertoire mit UseForExtension — neue Nutzer verbanden, die Prüfung fand nichts, nach ~5 min waren sie weg.

const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const Rookhub = require('../extension/lib/rookhub-client.js');
const { finde, lies } = require('./helpers/quelle.js');

const t = (k, p) => k + (p ? ' ' + JSON.stringify(p) : '');

// chrome mit echtem Speicher; der Worker antwortet über `antwort(msg)`.
function fakeChrome(storage, antwort) {
  const gesendet = [];
  const chrome = {
    storage: { local: {
      get: (keys, cb) => { const out = {}; for (const k of (Array.isArray(keys) ? keys : [keys])) if (k in storage) out[k] = storage[k]; cb(out); },
      set: (obj, cb) => { Object.assign(storage, obj); if (cb) cb(); },
      remove: (k, cb) => { delete storage[k]; if (cb) cb(); },
    } },
    runtime: {
      id: 'probe', lastError: null,
      sendMessage: (msg, cb) => { gesendet.push(msg); cb(antwort ? antwort(msg) : { ok: true, status: 200, body: {} }); },
    },
  };
  return { chrome, gesendet, storage };
}

// ─── Einstellung ──────────────────────────────────────────────────────────
test('rcAutoUseForExtension: fehlt = true, nur ein gespeichertes false schaltet ab', async () => {
  assert.strictEqual(await Rookhub.readAutoUseForExtension(fakeChrome({}).chrome), true);
  assert.strictEqual(await Rookhub.readAutoUseForExtension(fakeChrome({ rcAutoUseForExtension: true }).chrome), true);
  assert.strictEqual(await Rookhub.readAutoUseForExtension(fakeChrome({ rcAutoUseForExtension: false }).chrome), false);
  assert.strictEqual(Rookhub.AUTO_USE_KEY, 'rcAutoUseForExtension');
});

test('courseImport (alle vier Kurs-Welten): useForExtension reist mit — klein, und in JEDEM Teil', async () => {
  for (const wert of [undefined, false]) {
    const storage = { rookhubConfig: { url: 'https://rookhub.example', token: 'rkh_x' } };
    if (wert === false) storage.rcAutoUseForExtension = false;
    const erwartet = wert !== false;
    const { chrome, gesendet } = fakeChrome(storage, (m) => (m.method === 'GET' ? { ok: true, status: 200, body: { found: false } }
      : { ok: true, status: 200, body: { pending: false, created: true } }));
    const client = Rookhub.create({ t, chrome, auth: 'import' });
    await client.courseImport({ source: 'chessiverse', courseId: 'k', pgn: '[Event "a"]\n\n1. e4 *\n' });
    assert.strictEqual(JSON.parse(gesendet[0].body).useForExtension, erwartet);
    gesendet.length = 0;
    let pgn = '';
    for (let i = 0; i < 40; i++) pgn += '[Event "L' + i + '"]\n\n{ ' + 'x'.repeat(3000) + ' } 1. e4 *\n\n';
    await client.courseImport({ source: 'chessly', courseId: 'k', pgn }, { partBytes: 70 * 1024 });
    const teile = gesendet.filter((m) => m.method === 'POST').map((m) => JSON.parse(m.body));
    assert.ok(teile.length > 1, 'in Teilen geschickt');
    for (const b of teile) { assert.strictEqual(b.useForExtension, erwartet); assert.ok(b.uploadId); }
  }
  // Die vier Welten gehen alle über client.courseImport (nicht über die nackte Lib-Funktion).
  for (const f of ['chessiverse-activity.js', 'chesscom-course-activity.js', 'chessly-activity.js', 'chessly2-activity.js']) {
    assert.match(lies(f), /Rookhub\.courseImport\(body/, f);
  }
});

// ─── Gast-Fallback ────────────────────────────────────────────────────────
const GAST = { url: 'https://rookhub.oberschmid.homes', token: 'rkh_gast', tokenId: 1, username: 'g', createdAt: 1 };

test('sendAuthed: 401 eines Gasts → verwerfen, mit Zustimmung EINMAL neu anlegen und wiederholen', async () => {
  let n = 0;
  const { chrome, gesendet, storage } = fakeChrome({ rookhubGuest: GAST, rcGuestConsent: 'granted' }, (m) => {
    if (/\/api\/extension\/guest$/.test(m.url)) return { ok: true, status: 200, body: { token: 'rkh_neu', tokenId: 2, username: 'g2' } };
    return ++n === 1 ? { ok: false, status: 401 } : { ok: true, status: 200, body: { shareToken: 's' } };
  });
  const cfg = await Rookhub.readImportConfig(chrome);
  const resp = await Rookhub.sendAuthed(chrome, cfg, '/api/extension/share-line', { body: { moves: ['e4'] } }, t);
  assert.strictEqual(resp.status, 200);
  assert.deepStrictEqual(gesendet.map((m) => m.headers.Authorization || 'ohne'), ['Bearer rkh_gast', 'ohne', 'Bearer rkh_neu']);
  assert.strictEqual(storage.rookhubGuest.token, 'rkh_neu');
  assert.strictEqual(cfg.token, 'rkh_neu');
  // installId (Phase 2) bzw. client: der Gast-Rumpf trägt nie einen Token.
  assert.doesNotMatch(gesendet[1].body, /rkh_/);
});

test('sendAuthed: ohne gemerkte Zustimmung wird KEIN Gast angelegt; ein echter Token wird nie getauscht', async () => {
  const ohne = fakeChrome({ rookhubGuest: GAST }, () => ({ ok: false, status: 401 }));
  const cfg = await Rookhub.readImportConfig(ohne.chrome);
  const r = await Rookhub.sendAuthed(ohne.chrome, cfg, '/api/extension/analyze-game', { body: {} }, t);
  assert.strictEqual(r.status, 401);
  assert.ok(!ohne.gesendet.some((m) => /\/guest$/.test(m.url)), 'Gast ohne Zustimmung angelegt');
  const echt = fakeChrome({ rookhubConfig: { url: 'https://rookhub.example', token: 'rkh_x' }, rookhubGuest: GAST, rcGuestConsent: 'granted' },
    () => ({ ok: false, status: 401 }));
  const r2 = await Rookhub.sendAuthed(echt.chrome, await Rookhub.readImportConfig(echt.chrome), '/x', { method: 'GET' }, t);
  assert.strictEqual(r2.status, 401);
  assert.strictEqual(echt.gesendet.length, 1);
  assert.strictEqual(echt.gesendet[0].headers.Authorization, 'Bearer rkh_x');
});

test('content/store.js: ohne Token gilt der Gast derselben Instanz (Prüfung, 💾, Zeilenknopf), fremde Origin nicht', async () => {
  const fn = finde('  async function loadRookhubConfig() {', '  // pgnTexts-Cache');
  const lade = (storage) => {
    const { chrome } = fakeChrome(storage);
    const readLocalRookhubConfig = () => new Promise((r) => chrome.storage.local.get('rookhubConfig', (x) => r(x.rookhubConfig || null)));
    return new Function('chrome', 'self', 'readLocalRookhubConfig', 'idbGet', 'idbPut', 'IDB_ROOKHUB_STORE', 'IDB_ROOKHUB_CONFIG_KEY',
      fn + '\nreturn loadRookhubConfig;')(chrome, { RepCheckRookhub: Rookhub }, readLocalRookhubConfig, async () => null, async () => {}, 'rookhub', 'config')();
  };
  assert.deepStrictEqual(await lade({ rookhubGuest: GAST }), { url: GAST.url, token: 'rkh_gast', guest: true });
  assert.deepStrictEqual(await lade({ rookhubConfig: { url: 'https://rookhub.example', token: 'rkh_x' }, rookhubGuest: GAST }),
    { url: 'https://rookhub.example', token: 'rkh_x' });
  assert.deepStrictEqual(await lade({ rookhubConfig: { url: 'https://andere.example' }, rookhubGuest: GAST }), { url: 'https://andere.example' });
  assert.strictEqual(await lade({}), null);
});

test('Gast-Fallback je Funktion: Content-Welt, Sharebar, Popup-Status, chessable-Wege', () => {
  // chess.com/lichess: die Lib lädt VOR store.js; alle vier Aufrufe gehen über authed() (Token ODER Gast).
  const cs = JSON.parse(lies('manifest.json')).content_scripts.find((c) => c.js.includes('content.js')).js;
  assert.ok(cs.indexOf('lib/rookhub-client.js') >= 0 && cs.indexOf('lib/rookhub-client.js') < cs.indexOf('content/store.js'));
  const api = lies('content/rookhub-api.js');
  for (const p of ['analyze-game', 'games', 'games/known']) assert.match(api, new RegExp("authed\\(cfg, '/api/extension/" + p.replace('/', '\\/') + "'"));
  assert.match(api, /authed\(cfg, '\/api\/extension\/games\/' \+ encodeURIComponent\(id\) \+ '\/analyze'/);
  assert.doesNotMatch(api, /'Bearer ' \+/, 'Kopfzeilen von Hand gebaut');
  // Popup: Status/Repertoire-Liste und Sharebar lesen Token ODER Gast.
  assert.match(finde('function readRookhubConfigFromStorage() {', '// Statuszeile'), /readImportConfig\(chrome\)/);
  assert.match(finde('async function postShareLine(', 'async function initShareBar('), /sendAuthed\(chrome, cfg, '\/api\/extension\/share-line'/);
  // chessable: Trainingszeit (T), Linien merken/Kursart (CX), problem-/session-moves/review-lines (CA) nehmen den Gast.
  const ca = lies('chessable-activity.js');
  for (const teil of ['T', 'CX', 'CA']) assert.match(ca, new RegExp(teil + '\\.init\\(\\{[^}]*readConfig: readImportConfig'), teil);
});

test('Content-Scripts legen nie selbst einen Gast an (kein ask außerhalb des Popups)', () => {
  for (const f of ['content/rookhub-api.js', 'content/store.js', 'content.js', 'chessable-activity.js']) {
    assert.doesNotMatch(lies(f), /ensureImportConfig\([^)]*ask/, f);
    assert.doesNotMatch(lies(f), /createGuest\(/, f);
  }
});

// ─── Repertoire-Liste + Schalter ──────────────────────────────────────────
test('fetchRepertoires: markierte bzw. all=true; setUseForExtension: PUT mit Rumpf, 404 ohne Text = RookHub zu alt', async () => {
  const cfg = { url: 'https://rookhub.example/', token: 'rkh_x' };
  const { chrome, gesendet } = fakeChrome({}, (m) => {
    if (m.method === 'PUT' && /\/7\//.test(m.url)) return { ok: true, status: 200, body: { id: 7, useForExtension: true } };
    if (m.method === 'PUT') return { ok: false, status: 404, body: null };
    return { ok: true, status: 200, body: [{ id: 7, name: 'A', useForExtension: false }] };
  });
  await Rookhub.fetchRepertoires(chrome, cfg, {}, t);
  await Rookhub.fetchRepertoires(chrome, cfg, { all: true }, t);
  assert.deepStrictEqual(gesendet.map((m) => m.url), ['https://rookhub.example/api/extension/repertoires?kind=opening',
    'https://rookhub.example/api/extension/repertoires?all=true&kind=opening']);
  assert.deepStrictEqual(await Rookhub.setUseForExtension(chrome, cfg, 7, true, t), { id: 7, useForExtension: true });
  assert.strictEqual(gesendet[2].method, 'PUT');
  assert.strictEqual(gesendet[2].url, 'https://rookhub.example/api/extension/repertoires/7/use-for-extension');
  assert.deepStrictEqual(JSON.parse(gesendet[2].body), { useForExtension: true });
  await assert.rejects(Rookhub.setUseForExtension(chrome, cfg, 8, true, t), (e) => e.rookhubTooOld === true);
});

test('isNoRepertoire: code no_repertoire oder repertoireFileCount 0 (alte RookHub), sonst nicht', () => {
  assert.strictEqual(Rookhub.isNoRepertoire({ code: 'no_repertoire' }), true);
  assert.strictEqual(Rookhub.isNoRepertoire({ repertoireFileCount: 0, deviation: -1 }), true);
  assert.strictEqual(Rookhub.isNoRepertoire({ repertoireFileCount: 3, deviation: 2 }), false);
  assert.strictEqual(Rookhub.isNoRepertoire({ deviation: 2 }), false);
  assert.strictEqual(Rookhub.isNoRepertoire(null), false);
});

// ─── Popup: Leerzustand + Einstellung (popup-repertoires.js in einer vm) ──
function popupRep(storage, antwort) {
  const { chrome, gesendet } = fakeChrome(storage, antwort);
  chrome.tabs = { create: (o) => gesendet.push({ tab: o.url }) };
  const els = new Map();
  const el = (id, tag) => {
    const e = { id, tagName: tag || 'DIV', style: {}, kinder: [], textContent: '', className: '', checked: false, disabled: false, listeners: {},
      replaceChildren(...k) { e.kinder = k; }, append(...k) { e.kinder.push(...k); }, appendChild(k) { e.kinder.push(k); return k; },
      addEventListener(typ, fn) { e.listeners[typ] = fn; } };
    return e;
  };
  const holen = (id) => { if (!els.has(id)) els.set(id, el(id)); return els.get(id); };
  const ruf = { status: 0, conn: 0, fragen: [] };
  const ctx = {
    document: { getElementById: holen, createElement: (tag) => el('', tag.toUpperCase()) },
    chrome, t, self: { RepCheckRookhub: Rookhub }, repEmptyState: null, repStateHooks: [], repaintHooks: [],
    refreshStatus: () => { ruf.status++; }, refreshConnState: () => { ruf.conn++; },
    readRookhubConfigFromStorage: async () => null,
    askGuestConsent: async (host, mode) => { ruf.fragen.push([host, mode]); return true; },
    String, Promise, Object, Array, JSON,
  };
  vm.createContext(ctx);
  vm.runInContext(lies('popup-repertoires.js'), ctx);
  const alle = (e, out = []) => { out.push(e); for (const k of e.kinder || []) if (k && typeof k === 'object') alle(k, out); return out; };
  const tick = () => new Promise((r) => setImmediate(r));
  return { ctx, holen, gesendet, ruf, alle, tick, storage };
}

test('Popup: Einstellung standardmäßig an, Abwählen speichert false', () => {
  const p = popupRep({});
  assert.strictEqual(p.holen('auto-use-ext').checked, true);
  const q = popupRep({ rcAutoUseForExtension: false });
  assert.strictEqual(q.holen('auto-use-ext').checked, false);
  p.holen('auto-use-ext').checked = false;
  p.holen('auto-use-ext').listeners.change();
  assert.strictEqual(p.storage.rcAutoUseForExtension, false);
  assert.match(lies('popup.html'), /id="auto-use-ext"/);
});

test('Popup-Leerzustand ohne Token und Gast: Wege + „Gastprofil anlegen" NUR über die Zustimmung', async () => {
  const p = popupRep({}, (m) => ({ ok: true, status: 200, body: { token: 'rkh_g', tokenId: 3, username: 'g' } }));
  p.ctx.repEmptyState = { cfg: null };
  for (const h of p.ctx.repStateHooks) h();
  await p.tick();
  const box = p.holen('rep-empty');
  assert.strictEqual(box.style.display, 'block');
  const texte = p.alle(box).map((e) => e.textContent).join(' | ');
  assert.match(texte, /emptyRep\.title/);
  assert.match(texte, /Chessable.*chess\.com.*chessiverse.*Chessly/);
  const knopf = p.alle(box).find((e) => e.id === 'rep-guest-create');
  assert.ok(knopf, 'Gastprofil-Knopf fehlt');
  await knopf.listeners.click();
  await p.tick();
  assert.deepStrictEqual(p.ruf.fragen, [['rookhub.oberschmid.homes', 'profile']]);
  assert.strictEqual(p.storage.rcGuestConsent, 'granted');
  assert.strictEqual(p.storage.rookhubGuest.token, 'rkh_g');
  assert.strictEqual(p.ruf.status, 1, 'Status neu geladen');
});

test('Popup-Leerzustand mit Konto: vorhandene Repertoires (all=true) mit Schalter → PUT, danach Status neu', async () => {
  const p = popupRep({}, (m) => (m.method === 'PUT' ? { ok: true, status: 200, body: { id: 5, useForExtension: true } }
    : { ok: true, status: 200, body: [{ id: 5, name: 'Sizilianisch', useForExtension: false }] }));
  p.ctx.repEmptyState = { cfg: { url: 'https://rookhub.example', token: 'rkh_x' } };
  for (const h of p.ctx.repStateHooks) h();
  await p.tick(); await p.tick();
  assert.match(p.gesendet[0].url, /repertoires\?all=true&kind=opening$/);
  const box = p.holen('rep-empty');
  const schalter = p.alle(box).find((e) => e.type === 'checkbox');
  assert.ok(schalter, 'kein Schalter');
  assert.ok(p.alle(box).some((e) => e.textContent === 'Sizilianisch'));
  assert.ok(p.alle(box).some((e) => /emptyRep\.pgn$/.test(e.textContent) || e.textContent === 'emptyRep.pgn'), 'PGN-Link fehlt (Konto)');
  await schalter.listeners.change();
  await p.tick();
  const put = p.gesendet.find((m) => m.method === 'PUT');
  assert.strictEqual(put.url, 'https://rookhub.example/api/extension/repertoires/5/use-for-extension');
  assert.strictEqual(p.ruf.status, 1);
  // Kein Leerzustand mehr → Box weg.
  p.ctx.repEmptyState = null;
  for (const h of p.ctx.repStateHooks) h();
  assert.strictEqual(box.style.display, 'none');
});

// ─── Karte auf chess.com/lichess ───────────────────────────────────────────
test('Karte am ♟-Knopf: bleibend, schließbar, Knopf bittet den Worker um das Popup', () => {
  const fn = finde('  const NOREP_CARD_ID =', '  function removeFloatingControls() {');
  const els = new Map();
  const gesendet = [];
  const mk = (tag) => {
    const e = { tagName: tag.toUpperCase(), kinder: [], listeners: {}, attrs: {}, textContent: '', title: '',
      set id(v) { this._id = v; els.set(v, this); }, get id() { return this._id; },
      append(...k) { e.kinder.push(...k); }, insertBefore(k) { e.kinder.unshift(k); }, setAttribute(k, v) { e.attrs[k] = v; },
      addEventListener(typ, f) { e.listeners[typ] = f; }, remove() { els.delete(e._id); } };
    return e;
  };
  const wrap = mk('div'); wrap.id = 'repcheck-floating-wrap';
  const document = { getElementById: (id) => els.get(id) || null, createElement: mk };
  const chrome = { runtime: { lastError: null, sendMessage: (m, cb) => { gesendet.push(m); cb && cb(); } } };
  const api = new Function('document', 'chrome', 't', 'injectFloatingButton', fn + '\nreturn { showNoRepertoireCard, hideNoRepertoireCard };')(
    document, chrome, (k) => k, () => {});
  api.showNoRepertoireCard();
  const card = els.get('repcheck-norep-card');
  assert.ok(card, 'keine Karte');
  assert.strictEqual(wrap.kinder[0], card);
  const knoepfe = card.kinder.flatMap((k) => [k, ...(k.kinder || [])]).filter((k) => k.tagName === 'BUTTON');
  const auf = knoepfe.find((k) => k.textContent === 'card.noRep.open');
  auf.listeners.click();
  assert.deepStrictEqual(gesendet, [{ type: 'rc-open-popup' }]);
  api.showNoRepertoireCard();   // zweimal → trotzdem nur eine
  assert.strictEqual([...els.keys()].filter((k) => k === 'repcheck-norep-card').length, 1);
  knoepfe.find((k) => k.textContent === '×').listeners.click();
  assert.ok(!els.has('repcheck-norep-card'), 'nicht schließbar');
});

// ─── Worker: rc-open-popup ────────────────────────────────────────────────
function ladeWorker({ openPopup } = {}) {
  const listener = [];
  const tabs = [];
  const noop = { addListener() {} };
  const chrome = {
    runtime: { id: 'probe', onMessage: { addListener: (f) => listener.push(f) }, onInstalled: noop, onStartup: noop,
      getURL: (p) => 'chrome-extension://probe/' + p, getManifest: () => ({ version: '9.9.9' }), setUninstallURL: () => {} },
    storage: { local: { get: (k, cb) => cb({}), set: (o, cb) => cb && cb(), remove: (k, cb) => cb && cb() }, onChanged: noop },
    tabs: { onUpdated: noop, onRemoved: noop, create: (o) => tabs.push(o.url) },
    action: openPopup ? { openPopup, setBadgeText() {}, setBadgeBackgroundColor() {} } : { setBadgeText() {}, setBadgeBackgroundColor() {} },
  };
  const ctx = vm.createContext({ chrome, console, URL, setTimeout, clearTimeout, setInterval, clearInterval, navigator: { userAgent: 'Chrome' },
    fetch: async () => ({ ok: false, status: 404, text: async () => '' }), crypto: { randomUUID: () => '00000000-0000-4000-8000-000000000000' } });
  vm.runInContext(lies('background.js'), ctx);
  const senden = (msg) => new Promise((resolve) => {
    let fertig = false;
    for (const f of listener) { const r = f(msg, { id: 'probe' }, (a) => { fertig = true; resolve(JSON.parse(JSON.stringify(a))); }); if (r === true || fertig) return; }
    resolve(undefined);
  });
  return { senden, tabs };
}

test('Worker: rc-open-popup öffnet das Popup, sonst die Willkommensseite (#usage)', async () => {
  let offen = 0;
  const mit = ladeWorker({ openPopup: async () => { offen++; } });
  assert.deepStrictEqual(await mit.senden({ type: 'rc-open-popup' }), { ok: true, popup: true });
  assert.strictEqual(offen, 1);
  assert.deepStrictEqual(mit.tabs, []);
  const ohneGeste = ladeWorker({ openPopup: async () => { throw new Error('requires user gesture'); } });
  assert.deepStrictEqual(await ohneGeste.senden({ type: 'rc-open-popup' }), { ok: true, popup: false });
  assert.deepStrictEqual(ohneGeste.tabs, ['chrome-extension://probe/welcome.html#usage']);
  const alt = ladeWorker({});
  await alt.senden({ type: 'rc-open-popup' });
  assert.deepStrictEqual(alt.tabs, ['chrome-extension://probe/welcome.html#usage']);
});
