'use strict';

// Leiste „Videos sichern" (video-archiv-page.js, v1.87.0) in einer vm: auf einer chessly.com-Lektionsseite
// (Nicht-Eröffnungskurs) holt „Video sichern" Kurs, Kapitel, Lektionsliste und Lektion (nur GET, mit Cookie) und reiht
// genau dieses Video mit Metadaten beim Hintergrund ein; „Alle" nimmt alle VIDEO-Lektionen des Kurses.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const EXT = path.join(__dirname, '..', 'extension');
const C = 'fd553528-dcac-4f4f-a735-774502af7612', K1 = '0cb79bd9-5f1b-45bc-87fb-b294f063f5ca', K2 = '1cb79bd9-5f1b-45bc-87fb-b294f063f5ca';
const L1 = 'e414ad63-97d1-4ca0-bb34-507408d1dec0', L2 = 'f414ad63-97d1-4ca0-bb34-507408d1dec0', L3 = 'a414ad63-97d1-4ca0-bb34-507408d1dec0';
const API = 'https://cag.chessly.com/beta';
const ANTWORT = {
  ['/legacy/courses/' + C]: { id: C, name: 'Tactics Masterclass' },
  ['/legacy/courses/' + C + '/chapters']: [{ id: K1, name: 'Chapter 1: Forks' }, { id: K2, name: 'Chapter 2: Pins' }],
  ['/legacy/courses/chapters/' + K1 + '/lessons']: [{ id: L1, name: 'Introduction to Forks', type: 'VIDEO' }, { id: 'x', name: 'Study 1', type: 'STUDY' }],
  ['/legacy/courses/chapters/' + K2 + '/lessons']: [{ id: L2, name: 'Pins 1', type: 'VIDEO' }, { id: L3, name: 'Pins 2', type: 'VIDEO' }],
  ['/legacy/courses/lessons/' + L1]: { id: L1, type: 'VIDEO', videoVimeoId: '879509094', videoDurationSec: 611 },
  ['/legacy/courses/lessons/' + L2]: { id: L2, type: 'VIDEO', videoVimeoId: '879509095', videoDurationSec: 300 },
  ['/legacy/courses/lessons/' + L3]: { id: L3, type: 'VIDEO', videoVimeoId: '879509096', videoDurationSec: 200 },
};

function welt(pathname, opts) {
  const o = opts || {};
  const abrufe = [], listen = [], nachrichten = [], fensterHorcher = [], folge = [];
  let onMsg = null;
  const el = () => ({ style: {}, append() {}, replaceChildren() {}, addEventListener() {}, remove() {}, getAttribute: () => null });
  const ctx = {
    console, setTimeout: (fn) => setImmediate(fn), setInterval: () => 0, navigator: { languages: ['de'] },
    location: { hostname: 'chessly.com', pathname, href: 'https://chessly.com' + pathname },
    document: { getElementById: () => null, createElement: el, body: { appendChild() {} }, querySelectorAll: () => [], title: 'Chessly' },
    fetch: async (url, init) => {
      abrufe.push({ url, method: init.method, credentials: init.credentials });
      folge.push('GET ' + url.slice(API.length));
      if (o.antwort) { const r = o.antwort(url.slice(API.length), abrufe.length); if (r) return r; }
      const body = ANTWORT[url.slice(API.length)];
      return { ok: !!body, status: body ? 200 : 404, text: async () => JSON.stringify(body || {}) };
    },
    chrome: {
      runtime: {
        lastError: null,
        sendMessage: (msg, cb) => {
          if (msg.action === 'available') { cb({ available: o.available !== false, reason: o.available === false ? 'too_old' : 'ok' }); return; }
          // Video-Liste je Kurs (v1.92.0): getrennt gezählt; ohne o.liste wie ein älteres RookHub.
          if (/^courseList/.test(msg.action)) {
            listen.push(JSON.parse(JSON.stringify(msg)));
            cb(msg.action === 'courseListGet' ? { list: o.liste ? JSON.parse(JSON.stringify(o.liste)) : null } : (o.liste === undefined ? { ok: false } : { ok: true, complete: true, videoCount: 1, updatedAt: '2026-12-21T10:00:00Z' }));
            return;
          }
          nachrichten.push(msg); folge.push(msg.action);
          if (msg.action === 'enqueue') { cb({ added: msg.items.length, known: 0, already: 0 }); if (o.nachEnqueue) o.nachEnqueue(); return; }
          cb({ ok: true });
        },
        onMessage: { addListener: (fn) => { onMsg = fn; } },
      },
      storage: { local: { get: (k, cb) => cb(Object.assign({}, o.store || {})) }, onChanged: { addListener() {} } },
    },
  };
  ctx.addEventListener = (typ, fn) => { if (typ === 'message') fensterHorcher.push(fn); };
  ctx.window = ctx; ctx.self = ctx;
  vm.createContext(ctx);
  for (const f of ['lib/i18n.js', 'lib/video-sources.js', 'lib/video-status.js', 'lib/video-queue.js', 'lib/vimeo-hls.js', 'video-archiv-page.js']) vm.runInContext(fs.readFileSync(path.join(EXT, f), 'utf8'), ctx, { filename: f });
  const vimeo = (data, origin) => fensterHorcher.forEach((fn) => fn({ origin: origin || 'https://player.vimeo.com', data, source: null }));
  return { ctx, abrufe, listen, nachrichten, folge, vimeo, frage: (action) => new Promise((r) => onMsg({ type: 'rc-video-page', action }, {}, r)) };
}

async function ruhe() { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); }

async function warten(w, n) { for (let i = 0; i < 400 && w.nachrichten.length < n; i++) await new Promise((r) => setImmediate(r)); }

test('Lektion: genau dieses Video mit Kurs/Kapitel/Lektion einreihen', async () => {
  const w = welt('/non-opening-courses/' + C + '/chapters/' + K1 + '/lessons/' + L1);
  await ruhe();
  const info = await w.frage('info');
  assert.strictEqual(info.onCourse, true);
  assert.strictEqual(info.single, true);
  await w.frage('saveOne');
  await warten(w, 1);
  assert.strictEqual(w.nachrichten.length, 1);
  const m = w.nachrichten[0];
  assert.strictEqual(m.type, 'rc-video');
  assert.strictEqual(m.action, 'enqueue');
  assert.strictEqual(m.referer, 'https://chessly.com/');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(m.items)), [{ source: 'chessly', courseId: C, courseTitle: 'Tactics Masterclass', chapterId: K1, chapterTitle: 'Chapter 1: Forks',
    chapterNo: 1, lessonId: L1, lessonTitle: 'Introduction to Forks', lessonNo: 1, title: 'Introduction to Forks', vimeoId: '879509094', durationSec: 611 }]);
  assert.ok(w.abrufe.every((a) => a.method === 'GET' && a.credentials === 'include' && a.url.startsWith(API + '/legacy/')));
  assert.ok(!w.abrufe.some((a) => a.url.includes(K2)), 'nur das Kapitel der Lektion');
});

test('Kurs: alle VIDEO-Lektionen aller Kapitel', async () => {
  const w = welt('/non-opening-courses/' + C);
  await ruhe();
  const info = await w.frage('info');
  assert.strictEqual(info.single, false);
  await w.frage('saveAll');
  await warten(w, 3);
  // v1.88.6: je gefundenem Video sofort eingereiht (nicht als ein Block am Ende).
  assert.deepStrictEqual(w.nachrichten.map((m) => m.items.length), [1, 1, 1]);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(w.nachrichten.map((m) => m.items[0]).map((i) => [i.vimeoId, i.chapterNo, i.lessonNo]))), [['879509094', 1, 1], ['879509095', 2, 1], ['879509096', 2, 2]]);
  await ruhe();
  const info2 = await w.frage('info');
  assert.match(info2.message, /Letzter Klick: 3 eingereiht/);
});

test('Keine Kursseite: keine Leiste, nichts zu tun', async () => {
  const w = welt('/home');
  const info = await w.frage('info');
  assert.strictEqual(info.onCourse, false);
});

test('RookHub ohne Video-Endpunkte: keine Leiste, Knöpfe tun nichts', async () => {
  const w = welt('/non-opening-courses/' + C + '/chapters/' + K1 + '/lessons/' + L1, { available: false });
  await ruhe();
  const info = await w.frage('info');
  assert.strictEqual(info.available, false);
  await w.frage('saveOne');
  await ruhe();
  assert.strictEqual(w.nachrichten.length, 0);
  assert.strictEqual(w.abrufe.length, 0, 'nicht einmal Chessly gefragt');
});

test('Chessable-Kursübersicht (v1.88.3): Kapitel mit gesichertem Video bekommen „🎬 ✓", eine Anfrage je Kurs', async () => {
  const anfragen = [];
  let tick = null;
  const kachel = (href) => {
    const kinder = [];
    const pv = { appendChild: (c) => kinder.push(c) };
    return { href, kinder, getAttribute: (k) => (k === 'href' ? href : null),
      querySelector: (s) => (s === '.rc-video-saved' ? kinder.find((c) => c.className === 'rc-video-saved') || null : s === '.progressVisuals' ? pv : null) };
  };
  const kacheln = [kachel('/course/207313/115'), kachel('/course/207313/116')];
  const ctx = {
    console, setTimeout: (fn) => setImmediate(fn), setInterval: (fn) => { tick = fn; return 0; }, navigator: { languages: ['de'] },
    location: { hostname: 'www.chessable.com', pathname: '/course/207313', href: 'https://www.chessable.com/course/207313' },
    document: {
      getElementById: () => null, body: { appendChild() {} }, title: 'Chessable',
      createElement: () => ({ style: {}, append() {}, replaceChildren() {}, addEventListener() {}, remove() {} }),
      querySelectorAll: (s) => (s === '#chapterBoxes a.levelBox[href]' ? kacheln : []),
    },
    fetch: async () => ({ ok: false, status: 404, text: async () => '' }),
    chrome: {
      runtime: {
        lastError: null,
        sendMessage: (msg, cb) => {
          anfragen.push(msg);
          if (msg.action === 'available') { cb({ available: true, reason: 'ok' }); return; }
          if (msg.action === 'course') { cb({ items: [{ vimeoId: '1133955738', chapterId: '115', lessonId: null }] }); return; }
          cb(null);
        },
        onMessage: { addListener() {} },
      },
      storage: { local: { get: (k, cb) => cb({}) }, onChanged: { addListener() {} } },
    },
  };
  ctx.addEventListener = () => {};
  ctx.window = ctx; ctx.self = ctx;
  vm.createContext(ctx);
  for (const f of ['lib/i18n.js', 'lib/video-sources.js', 'lib/video-status.js', 'lib/video-queue.js', 'lib/vimeo-hls.js', 'video-archiv-page.js']) vm.runInContext(fs.readFileSync(path.join(EXT, f), 'utf8'), ctx, { filename: f });
  await ruhe();
  tick(); await ruhe();
  tick(); await ruhe();
  const kurs = anfragen.filter((m) => m.action === 'course');
  assert.strictEqual(kurs.length, 1, 'gedrosselt: eine Anfrage');
  assert.deepStrictEqual({ source: kurs[0].source, courseId: kurs[0].courseId }, { source: 'chessable', courseId: '207313' });
  assert.strictEqual(kacheln[0].kinder.length, 1);
  assert.strictEqual(kacheln[0].kinder[0].textContent, '🎬 ✓');
  assert.strictEqual(kacheln[0].kinder[0].title, 'Video in RookHub gesichert');
  assert.strictEqual(kacheln[1].kinder.length, 0);
});

test('Kein automatisches Sichern mehr (v1.88.4): Abspielen reiht nichts ein, auch nicht mit altem rcVideoAuto', async () => {
  const w = welt('/non-opening-courses/' + C + '/chapters/' + K1 + '/lessons/' + L1, { store: { rcVideoAuto: true } });
  await ruhe();
  w.vimeo({ event: 'ready' });
  w.vimeo('{"event":"play","data":{"seconds":0}}');
  await ruhe();
  assert.strictEqual(w.nachrichten.length, 0);
  const quelle = fs.readFileSync(path.join(EXT, 'video-archiv-page.js'), 'utf8');
  assert.ok(!/postMessage|rcVideoAuto\b.*get|createAutoGate/.test(quelle.replace(/\/\/[^\n]*/g, '')), 'kein Player-Abo, keine Einstellung');
});

test('Keine schwebende Leiste mehr (v1.88.5): die Seite zeichnet nichts, Knöpfe nur im Popup', () => {
  const quelle = fs.readFileSync(path.join(EXT, 'video-archiv-page.js'), 'utf8').replace(/\/\/[^\n]*/g, '');
  assert.ok(!/position:fixed/.test(quelle), 'keine fixierte Leiste');
  assert.ok(!/body\.appendChild/.test(quelle), 'nichts an den Seitenkörper gehängt');
  assert.ok(/'info'/.test(quelle) && /'saveOne'/.test(quelle) && /'saveAll'/.test(quelle), 'Popup-Nachrichten bleiben');
});

// ---- v1.88.6: beim Einlesen einreihen, Abbrechen stoppt das Einlesen, Pausier-Schutz beim Einlesen ----
test('Ganzer Kurs: das erste Video ist eingereiht, bevor das nächste Kapitel gelesen wird; Fortschritt „Kurs wird gelesen"', async () => {
  const meldungen = [];
  const w = welt('/non-opening-courses/' + C);
  await ruhe();
  await w.frage('saveAll');
  for (let i = 0; i < 400 && w.nachrichten.filter((m) => m.action === 'enqueue').length < 3; i++) {
    await new Promise((r) => setImmediate(r));
    const inf = await w.frage('info'); if (inf.busy) meldungen.push(inf.message);
  }
  const erstes = w.folge.indexOf('enqueue');
  assert.ok(erstes >= 0 && erstes < w.folge.indexOf('GET /legacy/courses/chapters/' + K2 + '/lessons'), w.folge.join(' | '));
  assert.ok(meldungen.some((m) => /Kurs wird gelesen … \d+\/2 Kapitel · \d+ eingereiht/.test(m)), meldungen.join(' | '));
});

test('Abbrechen (stop) beendet das Einlesen; schon Eingereihtes bleibt', async () => {
  let w;
  w = welt('/non-opening-courses/' + C, { nachEnqueue: () => { w.frage('stop'); } });
  await ruhe();
  await w.frage('saveAll');
  for (let i = 0; i < 400; i++) { await new Promise((r) => setImmediate(r)); if (!(await w.frage('info')).busy && w.nachrichten.length) break; }
  assert.strictEqual(w.nachrichten.filter((m) => m.action === 'enqueue').length, 1);
  assert.ok(!w.abrufe.some((a) => a.url.includes('/lessons/' + L2)), 'nach dem Stopp nichts mehr gelesen');
  assert.match((await w.frage('info')).message, /abgebrochen/);
});

test('Pausier-Schutz beim Einlesen: 403/HTML → kein weiterer Abruf, Hintergrund hält die Warteschlange an (providerBlocked)', async () => {
  for (const [name, antwort] of [
    ['403', () => ({ ok: false, status: 403, text: async () => 'Forbidden' })],
    ['html', () => ({ ok: true, status: 200, headers: { get: (k) => (k === 'content-type' ? 'text/html' : null) }, text: async () => '<!DOCTYPE html><title>Just a moment...</title>' })],
    ['429', () => ({ ok: false, status: 429, headers: { get: (k) => (k === 'retry-after' ? '60' : null) }, text: async () => '' })],
  ]) {
    const w = welt('/non-opening-courses/' + C, { antwort: (p) => (p === '/legacy/courses/lessons/' + L1 ? antwort() : null) });
    await ruhe();
    await w.frage('saveAll');
    for (let i = 0; i < 400 && !w.nachrichten.some((m) => m.action === 'providerBlocked'); i++) await new Promise((r) => setImmediate(r));
    const b = w.nachrichten.find((m) => m.action === 'providerBlocked');
    assert.ok(b, name);
    assert.strictEqual(w.abrufe.filter((a) => a.url.endsWith('/lessons/' + L1)).length, 1, name + ': keine Wiederholung');
    assert.ok(!w.abrufe.some((a) => a.url.includes(K2)), name + ': danach nichts mehr gelesen');
    assert.strictEqual(b.info.block, true, name);
    assert.strictEqual(b.courseId, C);
    if (name === '429') assert.strictEqual(b.info.retryAfterSec, 60);
    if (name === 'html') assert.strictEqual(b.info.reason, 'challenge');
  }
});

test('Einlesen: 5xx → genau eine Wiederholung, dann weiter', async () => {
  let n = 0;
  const w = welt('/non-opening-courses/' + C, { antwort: (p) => (p === '/legacy/courses/lessons/' + L1 && n++ === 0 ? { ok: false, status: 502, text: async () => '' } : null) });
  await ruhe();
  await w.frage('saveAll');
  await warten(w, 3);
  assert.strictEqual(w.abrufe.filter((a) => a.url.endsWith('/lessons/' + L1)).length, 2);
  assert.strictEqual(w.nachrichten.filter((m) => m.action === 'enqueue').length, 3);
});
