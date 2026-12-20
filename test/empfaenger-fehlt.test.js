'use strict';

// „Could not establish connection. Receiving end does not exist." (gemeldet 19.12.2026, RepCheck 1.81.0, Download auf
// chessiverse): runtime.sendMessage fand keinen Empfänger, weil das Hintergrundskript nicht lief bzw. gerade startete.
// Das Popup zeigte die rohe englische Browsermeldung in „Download fehlgeschlagen: …". Seit 1.81.2: wecken, bis zu
// dreimal neu senden, sonst übersetzter Hinweis (err.backgroundUnreachable). Im chessiverse-Popup lädt ein fehlender
// Empfänger im Tab die Welt einmal nach.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Rookhub = require('../extension/lib/rookhub-client.js');
const I = require('../extension/lib/i18n.js');

const ROOT = path.join(__dirname, '..');
const lies = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const t = (k, p) => (p ? k + ' ' + JSON.stringify(p) : k);
const NO_RECEIVER = 'Could not establish connection. Receiving end does not exist.';

// Pausen für die Tests auf 0 (dasselbe Array-Objekt wie in der Lib).
const ORIGINAL = Rookhub.WAKE_RETRY_MS.slice();
test.before(() => { Rookhub.WAKE_RETRY_MS.fill(0); });
test.after(() => { ORIGINAL.forEach((v, i) => { Rookhub.WAKE_RETRY_MS[i] = v; }); });

// Worker, der die ersten `fehlt` Nachrichten nicht empfängt (lastError wie im Browser), danach antwortet.
function fakeChrome(storage, fehlt, antwort, extra) {
  const gesendet = [];
  let geweckt = 0;
  const chrome = {
    storage: { local: {
      get: (keys, cb) => { const out = {}; for (const k of (Array.isArray(keys) ? keys : [keys])) if (k in storage) out[k] = storage[k]; cb(out); },
      set: (obj, cb) => { Object.assign(storage, obj); if (cb) cb(); },
      remove: (k, cb) => { delete storage[k]; if (cb) cb(); },
    } },
    runtime: {
      id: 'repcheck-test', lastError: null,
      sendMessage: (msg, cb) => {
        gesendet.push(msg);
        setTimeout(() => {
          if (gesendet.length <= fehlt) {
            chrome.runtime.lastError = { message: NO_RECEIVER };
            cb(undefined);
            chrome.runtime.lastError = null;
            return;
          }
          cb(antwort(msg));
        }, 0);
      },
      getBackgroundPage: (cb) => { geweckt++; setTimeout(() => cb({}), 0); },
    },
  };
  Object.assign(chrome.runtime, extra || {});
  return { chrome, gesendet, geweckt: () => geweckt };
}
const VERBUNDEN = () => ({ rookhubConfig: { url: 'https://rh.example', token: 'rkh_echt' } });

test('isNoReceiver erkennt die Browsermeldung (Chrome und Firefox), sonst nichts', () => {
  assert.ok(Rookhub.isNoReceiver(new Error(NO_RECEIVER)));
  assert.ok(Rookhub.isNoReceiver('Could not establish connection'));
  assert.ok(!Rookhub.isNoReceiver(new Error('Extension context invalidated.')));
  assert.ok(!Rookhub.isNoReceiver(new Error('HTTP 500')));
});

test('Download: Hintergrund wacht nach zwei Fehlversuchen auf → geweckt, neu gesendet, PGN kommt an', async () => {
  const f = fakeChrome(VERBUNDEN(), 2, () => ({ ok: true, status: 200, body: '1. e4 *' }));
  const r = await Rookhub.fetchCoursePgn(f.chrome, 'chessiverse', 'wayward', t, 'lines');
  assert.deepStrictEqual(r, { pgn: '1. e4 *' });
  assert.strictEqual(f.gesendet.length, 3);
  assert.strictEqual(f.geweckt(), 1, 'einmal geweckt');
});

test('Download: Hintergrund bleibt weg → übersetzter Fehler backgroundUnreachable, keine rohe Browsermeldung', async () => {
  const f = fakeChrome(VERBUNDEN(), 99, () => { throw new Error('darf nicht ankommen'); });
  await assert.rejects(Rookhub.fetchCoursePgn(f.chrome, 'chessiverse', 'wayward', t),
    (e) => e.backgroundUnreachable === true && e.message === 'err.backgroundUnreachable' && !/Receiving end/.test(e.message));
  assert.strictEqual(f.gesendet.length, 1 + Rookhub.WAKE_RETRY_MS.length);
});

test('Ohne getBackgroundPage (Content-Script, Chrome-Worker) wird trotzdem wiederholt', async () => {
  const f = fakeChrome(VERBUNDEN(), 1, () => ({ ok: true, status: 200, body: { ok: 1 } }), { getBackgroundPage: undefined });
  const c = Rookhub.create({ t, chrome: f.chrome });
  assert.deepStrictEqual(await c.request('/api/extension/x', { method: 'GET' }), { ok: 1 });
  assert.strictEqual(f.gesendet.length, 2);
});

test('Andere Laufzeitfehler werden NICHT wiederholt', async () => {
  const f = fakeChrome(VERBUNDEN(), 0, () => ({}));
  f.chrome.runtime.sendMessage = (msg, cb) => { f.gesendet.push(msg); f.chrome.runtime.lastError = { message: 'boom' }; cb(); f.chrome.runtime.lastError = null; };
  await assert.rejects(Rookhub.fetchCoursePgn(f.chrome, 'chessiverse', 'w', t), /boom/);
  assert.strictEqual(f.gesendet.length, 1);
});

test('Popup: Download ohne Hintergrund zeigt err.backgroundUnreachable in #import-note', async () => {
  const storage = VERBUNDEN();
  const f = fakeChrome(storage, 99, () => null);
  const els = new Map();
  const el = (id) => { if (!els.has(id)) els.set(id, { id, style: {}, textContent: '', className: '', replaceChildren() {}, addEventListener() {} }); return els.get(id); };
  const ctx = vm.createContext({
    chrome: f.chrome, document: { getElementById: el, createElement: () => el('neu' + Math.random()) }, console, URL, Blob: class {},
    setTimeout, Promise, JSON, Object, Array, String, Error, t,
    repaintHooks: [], refreshStatus() {}, refreshConnState() {}, readRawRookhubConfig: async () => null,
  });
  ctx.self = ctx;
  ctx.RepCheckRookhub = Rookhub;
  vm.runInContext(lies('extension/popup-guest.js'), ctx);
  await ctx.downloadCoursePgn('chessiverse', 'wayward', 'Wayward', null, 'tree');
  assert.strictEqual(el('import-note').textContent, 'err.backgroundUnreachable');
  assert.strictEqual(el('import-note').className, 'status error');
});

test('i18n: err.backgroundUnreachable in en/de/hr, sagt „neu laden"', () => {
  assert.match(I.rcTranslate('en', 'err.backgroundUnreachable'), /reload the page/);
  assert.match(I.rcTranslate('de', 'err.backgroundUnreachable'), /Seite neu laden/);
  assert.match(I.rcTranslate('hr', 'err.backgroundUnreachable'), /ponovno učitaj stranicu/);
});

test('chessiverse-Popup: fehlender Empfänger im Tab → Welt einmal nachladen und Nachricht wiederholen', async () => {
  const ereignisse = [];
  let geladen = false;
  const chrome = {
    runtime: { lastError: null },
    tabs: { sendMessage: (tabId, msg, cb) => {
      ereignisse.push(['send', msg.action]);
      setTimeout(() => {
        if (!geladen) { chrome.runtime.lastError = { message: NO_RECEIVER }; cb(); chrome.runtime.lastError = null; return; }
        cb({ onCourse: true, courseId: 'wayward', courseName: 'Wayward', busy: false, status: '', ok: null });
      }, 0);
    } },
    scripting: { executeScript: async (o) => { ereignisse.push(['inject', o.target.tabId, o.files.at(-1)]); geladen = true; } },
  };
  const els = new Map();
  const el = (id) => { if (!els.has(id)) els.set(id, { id, style: {}, textContent: '', disabled: false, listeners: {}, addEventListener(typ, fn) { this.listeners[typ] = fn; } }); return els.get(id); };
  const intervalle = [];
  const ctx = vm.createContext({
    chrome, document: { getElementById: el }, console, Promise, setTimeout,
    setInterval: (fn, ms) => { intervalle.push(ms); return 1; }, clearInterval() {},
    window: { addEventListener() {} }, t,
    repaintHooks: [],
    getActiveTab: async () => ({ id: 7, url: 'https://chessiverse.com/courses/wayward/study' }),
    manifestScripts: (c) => ['lib/i18n.js', c],
    ensureImportAccess: async () => true, downloadCoursePgn() {},
  });
  vm.runInContext(lies('extension/popup-chessiverse.js'), ctx);
  // Auf den Zustand warten statt fest 20 ms: send → setTimeout(0) → inject → send → setTimeout(0) sind zwei Timer-Runden
  // nacheinander. Hing die Schleife (langsame Maschine, GC, parallele Tests) länger als 20 ms, liefen der erste
  // Antwort-Timer und der 20-ms-Timer in derselben Runde ab, die zweite Antwort kam erst danach → cv-course leer
  // (wackelte z. B. beim Commit von v1.88.5).
  const bis = Date.now() + 10000;
  while (!(ereignisse.length >= 3 && el('cv-course').textContent) && Date.now() < bis) await new Promise((r) => setTimeout(r, 1));
  await new Promise((r) => setImmediate(r));
  assert.deepStrictEqual(ereignisse, [['send', 'state'], ['inject', 7, 'chessiverse-activity.js'], ['send', 'state']]);
  assert.strictEqual(el('cv-course').textContent, 'cvImport.course {"name":"Wayward"}');
  assert.strictEqual(el('cv-dl-lines').disabled, false);
  // Ein zweites Mal wird in diesem Popup nicht nachgeladen.
  geladen = false;
  await vm.runInContext('cvSend("state")', ctx);
  assert.strictEqual(ereignisse.filter((e) => e[0] === 'inject').length, 1);
});
