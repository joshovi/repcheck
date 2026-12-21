'use strict';

// „✓ 60/60 · 🎬 1/5" an den Kurskacheln der Chessable-Startseite (v1.90.0): chessable-activity/video-count.js +
// progress-overlay.js in einer vm mit einem kleinen DOM. Geprüft: eine Anfrage an RookHub für alle Kurse, kein Abruf bei
// Chessable für die Gesamtzahl, Anzeigeregeln, älteres RookHub, Stand nach dem Sichern.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const EXT = path.join(__dirname, '..', 'extension');

function el(tag) {
  const e = { tagName: tag, className: '', textContent: '', title: '', style: {}, kinder: [], vater: null,
    get firstChild() { return e.kinder[0] || null; },
    appendChild(c) { c.vater = e; e.kinder.push(c); return c; },
    insertBefore(c, vor) { c.vater = e; const i = e.kinder.indexOf(vor); if (i < 0) e.kinder.push(c); else e.kinder.splice(i, 0, c); return c; },
    remove() { if (e.vater) e.vater.kinder.splice(e.vater.kinder.indexOf(e), 1); },
    querySelector(s) { const cls = s.replace(':scope > ', '').slice(1); return e.kinder.find((k) => k.className === cls) || null; } };
  return e;
}
function kachel(bid) {
  const k = el('div'); const d = el('div'); d.className = 'bookDetails'; k.appendChild(d);
  k.getAttribute = (a) => (a === 'data-bid' ? bid : null);
  k.zeile = () => { const b = d.querySelector('.rc-home-count'); return b ? b.kinder.map((x) => x.textContent).join('') : null; };
  k.titel = () => { const b = d.querySelector('.rc-home-count'); return b ? b.kinder.map((x) => x.title) : []; };
  return k;
}

function welt({ bids, videos, fortschritt = {}, storage = {}, config = { url: 'https://rookhub.example', token: 'x' } }) {
  const kacheln = bids.map(kachel);
  const anfragen = [], chessable = [];
  const w = { kacheln, anfragen, chessable, storage, videos };
  const ctx = {
    console, setTimeout, URL, JSON,
    location: { pathname: '/', origin: 'https://www.chessable.com' },
    document: {
      body: null, createElement: el,
      querySelectorAll: (s) => { const m = /data-bid="(\d+)"/.exec(s); return kacheln.filter((k) => !m || k.getAttribute('data-bid') === m[1]); },
    },
    chrome: {
      runtime: { lastError: null, sendMessage: (msg, cb) => {
        anfragen.push(msg.url);
        if (msg.url.includes('/videos/courses')) return cb(w.videos ? { ok: true, body: { items: w.videos } } : { ok: false, status: 404 });
        const bid = /bid=(\d+)/.exec(msg.url)[1];
        cb({ ok: true, body: fortschritt[bid] || { book: null, repertoire: null, oids: [] } });
      } },
      storage: { local: {
        get: (k, cb) => setImmediate(() => cb(k in storage ? { [k]: JSON.parse(JSON.stringify(storage[k])) } : {})),
        set: (o, cb) => { Object.assign(storage, JSON.parse(JSON.stringify(o))); if (cb) cb(); },
      } },
    },
  };
  ctx.window = ctx; ctx.self = ctx;
  vm.createContext(ctx);
  for (const f of ['lib/chessable-crawl.js', 'lib/chessable-course-id.js', 'lib/i18n.js', 'lib/video-sources.js', 'chessable-activity/video-count.js', 'chessable-activity/progress-overlay.js']) {
    vm.runInContext(fs.readFileSync(path.join(EXT, f), 'utf8'), ctx, { filename: f });
  }
  const A = ctx.RepCheckActivity;
  const readConfig = async () => config;
  A.videoCount.init({ readConfig, now: Date.now });
  A.progress.init({ S: {}, t: (k, p) => ctx.RepCheckI18n.translate('de', k, p), readConfig, now: Date.now, cap: {}, currentCourseId: () => null,
    chessableGet: async (p) => { chessable.push(p); throw new Error('kein Abruf erwartet'); }, sleep: async () => {}, crawlPauseMs: () => 0, applySuggestedTarget() {} });
  return Object.assign(w, { ctx, V: A.videoCount, P: A.progress });
}
const ruhe = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
const liste = (vimeo) => JSON.stringify({ list: Object.assign({ data: [{ id: 1, name: 'x' }] }, vimeo ? { videoInformation: { providerId: vimeo, providerName: 'vimeo' } } : {}) });
const struktur = (n) => ({ at: Date.now(), chapters: [{ lid: '1', oids: Array.from({ length: n }, (_, i) => String(i + 1)) }] });
const gesehen = (n, ohne = 0) => ({ at: 1, all: Array.from({ length: n + ohne }, (_, i) => String(i)),
  seen: Object.fromEntries(Array.from({ length: n + ohne }, (_, i) => [String(i), i < n ? '90000' + i : 0])) });

test('Startseite: Linien und Videos in einer Zeile, EINE Video-Anfrage für alle Kacheln, kein Abruf bei Chessable', async () => {
  const oids = Array.from({ length: 60 }, (_, i) => String(i + 1));
  const w = welt({
    bids: ['100', '200', '300', '400', '500', '600'],
    videos: [{ courseId: '100', count: 1 }, { courseId: '300', count: 2 }, { courseId: '400', count: 3 }],
    fortschritt: { 100: { book: 1, oids }, 200: { book: 1, oids } },
    storage: { courseStructures: { 100: struktur(60), 200: struktur(60) },
      courseVideos: { 100: gesehen(5), 200: gesehen(0, 4), 300: gesehen(2, 3), 500: gesehen(5), 600: { at: 1, all: ['1', '2'], seen: { 1: '900001' } } } },
  });
  await w.P.annotateHome(); await ruhe(); await w.P.annotateHome(); await ruhe();
  assert.deepStrictEqual(w.kacheln.map((k) => k.zeile()), [
    '✓ 60/60 · 🎬 1/5',   // beides
    '✓ 60/60',             // bekannt 0 Videos
    '🎬 2/2',              // nur Videos auf RookHub, keine Linien
    '🎬 3',                // Gesamtzahl unbekannt
    '🎬 0/5',              // bekannte Gesamtzahl, nichts gesichert
    null,                  // nichts gesichert, erst ein Teil der Kapitel gesehen
  ]);
  assert.deepStrictEqual(w.kacheln[0].titel(), ['Auf RookHub: 60 von 60', '1 von 5 Videos in RookHub gesichert']);
  assert.deepStrictEqual(w.kacheln[3].titel(), ['In RookHub gesicherte Videos: 3']);
  assert.deepStrictEqual(w.anfragen.filter((u) => u.includes('/videos/')), ['https://rookhub.example/api/extension/videos/courses?source=chessable']);
  assert.deepStrictEqual(w.chessable, []);
});

test('Nach dem Sichern: der nächste Besuch der Startseite holt den Stand neu', async () => {
  const w = welt({ bids: ['100'], videos: [{ courseId: '100', count: 1 }], storage: { courseVideos: { 100: gesehen(5) } } });
  await w.P.annotateHome(); await ruhe();
  assert.strictEqual(w.kacheln[0].zeile(), '🎬 1/5');
  w.videos = [{ courseId: '100', count: 2 }];
  w.ctx.location.pathname = '/course/100'; await w.P.annotateHome();
  w.ctx.location.pathname = '/'; await w.P.annotateHome(); await ruhe();
  assert.strictEqual(w.kacheln[0].zeile(), '🎬 2/5');
});

test('Älteres RookHub (404): nur der Varianten-Stand, auch bei bekannter Gesamtzahl', async () => {
  const w = welt({ bids: ['100', '200'], videos: null, fortschritt: { 100: { book: 1, oids: ['1'] } },
    storage: { courseStructures: { 100: struktur(2) }, courseVideos: { 100: gesehen(5), 200: gesehen(5) } } });
  await w.P.annotateHome(); await ruhe(); await w.P.annotateHome(); await ruhe();
  assert.deepStrictEqual(w.kacheln.map((k) => k.zeile()), ['✓ 1/2', null]);
  assert.strictEqual(w.anfragen.filter((u) => u.includes('/videos/')).length, 1, 'nicht wiederholt fragen');
});

test('Ohne Verbindung und ohne Gast: keine Anfrage, kein Abzeichen', async () => {
  const w = welt({ bids: ['100'], videos: [], storage: { courseVideos: { 100: gesehen(5) } }, config: null });
  await w.P.annotateHome(); await ruhe();
  assert.deepStrictEqual(w.anfragen, []);
  assert.strictEqual(w.kacheln[0].zeile(), null);
});

test('Kurs holen und „Videos sichern" zählen über chessableGetChecked mit, ohne zusätzlichen Abruf', async () => {
  const w = welt({ bids: [], videos: [] });
  const antwort = {
    'getCourse?bid=7': JSON.stringify({ course: { data: [{ id: 1, title: 'A' }, { id: 2, title: 'B' }] } }),
    'getList?bid=7&lid=1': liste('900001'), 'getList?bid=7&lid=2': liste(null),
  };
  const geholt = [];
  Object.assign(w.ctx, { AbortController, fetch: async (u) => { const p = String(u).split('/api/v1/')[1]; const k = Object.keys(antwort).find((x) => p === x || p.startsWith(x + '&uid') || p.startsWith(x + '&userL')); geholt.push(p);
    return { ok: true, status: 200, headers: { get: () => null }, text: async () => antwort[k] }; } });
  vm.runInContext(fs.readFileSync(path.join(EXT, 'chessable-activity/chessable-fetch.js'), 'utf8'), w.ctx);
  const F = w.ctx.RepCheckActivity.fetch;
  F.init({ t: (k) => k, setStatus() {}, readChessableToken: async () => 'x', decodeUid: () => '42', clearStoredChessableToken() {} });
  await F.chessableGetChecked('getCourse?bid=7', 'course');
  await F.chessableGetChecked('getList?bid=7&lid=1', 'list');
  await F.chessableGetChecked('getList?bid=7&lid=2', 'list');
  await ruhe();
  assert.strictEqual(w.V.totalOf(w.storage.courseVideos['7']), 1);
  assert.strictEqual(geholt.length, 3);
});

test('Gesamtzahl: erst wenn alle Kapitel gesehen sind; Fehlerantworten zählen nicht; geänderter Kurs', async () => {
  const w = welt({ bids: [], videos: [] });
  const stand = () => w.V.totalOf((w.storage.courseVideos || {})['7']);
  // Gleichzeitig gemeldet (Mitschnitt): nichts geht verloren.
  await Promise.all([w.V.noteList('7', '1', liste('900001')), w.V.noteCourse('7', ['1', '2', '3']), w.V.noteList('7', '2', liste(null))]);
  assert.strictEqual(stand(), null);
  await w.V.noteList('7', '3', JSON.stringify({ error: { message: 'x' } }));
  assert.strictEqual(stand(), null, 'Fehlerantwort heißt nicht „kein Video"');
  await w.V.noteList('7', '3', liste('900003'));
  assert.strictEqual(stand(), 2);
  await w.V.noteCourse('7', ['1', '2', '3', '4']);
  assert.strictEqual(stand(), null, 'neues Kapitel: wieder unbekannt');
  await w.V.noteCourse('7', ['1', '2']);
  assert.strictEqual(stand(), 1);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(w.V.anzeige(3, 1))), { saved: 3, total: null }, 'mehr gesichert als bekannt → keine Gesamtzahl');
});

test('Gesamtzahl aus RookHubs Video-Liste (v1.92.0) — auch auf einem Gerät ohne eigenen Stand; getCourse nennt alle Videos auf einmal', async () => {
  const w = welt({ bids: ['100', '200'], videos: [{ courseId: '100', count: 1, total: 5 }, { courseId: '200', count: 0, total: 3 }] });
  await w.P.annotateHome(); await ruhe();
  assert.deepStrictEqual(w.kacheln.map((k) => k.zeile()), ['🎬 1/5', '🎬 0/3']);
  assert.deepStrictEqual(w.chessable, []);
  const x = welt({ bids: ['100'], videos: [{ courseId: '100', count: 1 }] });
  await x.V.noteCourseText('100', JSON.stringify({ course: { data: [{ id: 1, videoProviderId: '900000001', providerName: 'vimeo' }, { id: 2, videoProviderId: null, video: '' }, { id: 3, videoProviderId: '900000003' }] } }));
  await x.P.annotateHome(); await ruhe();
  assert.deepStrictEqual(x.kacheln.map((k) => k.zeile()), ['🎬 1/2']);
});
