'use strict';

// Video-Liste je Kurs (v1.92.0, RookHub ≥ 1.190.0): „Kurs holen" speichert die dabei gesehenen Video-Angaben, „Ganzer Kurs" reiht
// aus der gespeicherten Liste ein, ohne den Anbieter zu fragen, und holt sonst nur, was fehlt.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const EXT = path.join(__dirname, '..', 'extension');
const Src = require('../extension/lib/video-sources.js');
const Hls = require('../extension/lib/vimeo-hls.js');
const Pacing = require('../extension/lib/video-pacing.js');
const Queue = require('../extension/lib/video-queue.js');
const { createVideoArchiv } = require('../extension/video-archiv.js');
const klar = (x) => JSON.parse(JSON.stringify(x));
const warte = async (fn) => { for (let i = 0; i < 3000; i++) { if (await fn()) return; await new Promise((r) => setImmediate(r)); } assert.fail('Zeit um'); };

// ---- Chessable: Kurs 500 mit drei Kapiteln, Kapitel 2 ohne Video ----
const kapitel = (id, vimeo, min) => ({ id, title: 'Kap ' + id, video: vimeo ? 'https://vimeo.com/' + vimeo : '', videoProviderId: vimeo || null, providerName: vimeo ? 'vimeo' : null, vTotal: min ? min * 60 : 0 });
const KURS = (data) => JSON.stringify({ course: { name: 'Mein Kurs', data: data || [kapitel(11, '900000011', 20), kapitel(12), kapitel(13, '900000013', 5)] } });
const LISTE = (lid, vimeo, start = 10) => JSON.stringify({ list: { title: 'Kap ' + lid, name: 'Mein Kurs', data: [{ id: 1, name: 'A', videoStart: 0, videoEnd: start }, { id: 2, name: 'B', videoStart: start, videoEnd: start + 5 }],
  videoInformation: vimeo ? { providerId: vimeo, providerName: 'vimeo' } : null } });
const CHESSABLE = { 'getCourse?bid=500': KURS(), 'getList?bid=500&lid=11': LISTE(11, '900000011'), 'getList?bid=500&lid=12': LISTE(12), 'getList?bid=500&lid=13': LISTE(13, '900000013') };
const punkt = (lid, vimeo, extra) => Object.assign({ vimeoId: vimeo, title: 'Kap ' + lid, chapterId: String(lid), chapterTitle: 'Kap ' + lid, chapterNo: lid - 10, lessonId: null, lessonTitle: null, lessonNo: null,
  durationSec: 1200, markers: [{ id: '1', title: 'A', startSec: 0, endSec: 10 }] }, extra);
const GESPEICHERT = (o) => Object.assign({ found: true, complete: true, videoCount: 2, courseTitle: 'Mein Kurs', updatedAt: '2026-12-21T09:00:00Z',
  chapters: [11, 12, 13].map((l) => ({ chapterId: String(l), chapterTitle: 'Kap ' + l, chapterNo: l - 10, seen: true })), items: [punkt(11, '900000011'), punkt(13, '900000013')] }, o);

function seite({ host = 'www.chessable.com', pathname = '/course/500', antworten = CHESSABLE, liste = null, nextData = null } = {}) {
  const abrufe = [], eingereiht = [], gespeichert = [], gefragt = [];
  let onMsg = null;
  const ctx = {
    console, setTimeout: (fn) => setImmediate(fn), setInterval: () => 0, navigator: { languages: ['de'] },
    location: { hostname: host, pathname, href: 'https://' + host + pathname },
    document: { getElementById: (id) => (id === '__NEXT_DATA__' && nextData ? { textContent: JSON.stringify(nextData) } : null), querySelectorAll: () => [], title: 'x' },
    fetch: async (url) => {
      const p = url.replace('https://cag.chessly.com/beta', '');
      abrufe.push(p);
      const b = antworten[p];
      return { ok: b !== undefined, status: b !== undefined ? 200 : 404, text: async () => JSON.stringify(b === undefined ? {} : b) };
    },
    addEventListener() {},
    chrome: {
      runtime: { lastError: null, onMessage: { addListener: (fn) => { onMsg = fn; } },
        sendMessage: (msg, cb) => {
          const m = klar(msg);
          if (m.action === 'available') return cb({ available: true });
          if (m.action === 'courseListGet') { gefragt.push(m); return cb({ list: liste ? klar(liste) : null }); }
          if (m.action === 'courseListSave') { gespeichert.push(m.list); return cb({ ok: true, complete: true, videoCount: 2, updatedAt: '2026-12-21T10:00:00Z' }); }
          if (m.action === 'enqueue') { eingereiht.push(...m.items.map((i) => Object.assign({ fresh: !!m.fresh }, i))); return cb({ added: m.items.length, known: 0, already: 0 }); }
          cb({});
        } },
      storage: { local: { get: (k, cb) => cb({}) }, onChanged: { addListener() {} } },
    },
  };
  ctx.window = ctx; ctx.self = ctx;
  vm.createContext(ctx);
  for (const f of ['lib/i18n.js', 'lib/video-sources.js', 'lib/video-status.js', 'lib/video-queue.js', 'lib/vimeo-hls.js', 'lib/chessly-course.js', 'video-archiv-page.js']) vm.runInContext(fs.readFileSync(path.join(EXT, f), 'utf8'), ctx, { filename: f });
  ctx.RepCheckActivity = { fetch: { crawlPauseMs: () => 0, chessableGetChecked: async (p) => { abrufe.push(p); if (!(p in antworten)) throw new Error('kein Abruf erwartet: ' + p); return antworten[p]; } } };
  const frage = (action) => new Promise((r) => onMsg({ type: 'rc-video-page', action }, {}, r));
  const lauf = async (action) => { await new Promise((r) => setImmediate(r)); await frage(action); await warte(async () => !(await frage('info')).busy); return frage('info'); };
  return { abrufe, eingereiht, gespeichert, gefragt, frage, lauf };
}

test('Ganzer Kurs mit vollständiger Liste: sofort eingereiht, KEIN Abruf bei Chessable', async () => {
  const w = seite({ liste: GESPEICHERT() });
  const info = await w.lauf('saveAll');
  assert.deepStrictEqual(w.abrufe, []);
  assert.deepStrictEqual(w.eingereiht.map((i) => [i.source, i.vimeoId, i.courseId, i.courseTitle, i.chapterId, i.chapterNo, i.title, i.markers.length, i.fresh]),
    [['chessable', '900000011', '500', 'Mein Kurs', '11', 1, 'Kap 11', 1, false], ['chessable', '900000013', '500', 'Mein Kurs', '13', 3, 'Kap 13', 1, false]]);
  assert.ok(w.eingereiht.every((i) => !('lessonId' in i)), 'leere Felder fallen weg');
  assert.match(info.message, /aus der gespeicherten Liste vom/);
  assert.strictEqual(w.gefragt[0].fill, true, 'Teilbestand aus dem Kurs-Cache anfordern');
  assert.deepStrictEqual([info.list.count, info.list.complete], [2, true]);
  assert.strictEqual(w.gespeichert.length, 0);
});

test('Ohne Liste (auch älteres RookHub): ein getCourse, getList nur für Kapitel mit Video, Liste gespeichert', async () => {
  const w = seite();
  await w.lauf('saveAll');
  assert.deepStrictEqual(w.abrufe, ['getCourse?bid=500', 'getList?bid=500&lid=11', 'getList?bid=500&lid=13']);
  assert.deepStrictEqual(w.eingereiht.map((i) => i.vimeoId), ['900000011', '900000013']);
  const l = w.gespeichert[w.gespeichert.length - 1];
  assert.deepStrictEqual([l.source, l.courseId, l.courseTitle], ['chessable', '500', 'Mein Kurs']);
  assert.deepStrictEqual(l.chapters.map((c) => [c.chapterId, c.seen]), [['11', true], ['12', true], ['13', true]]);
  assert.deepStrictEqual(l.items.map((i) => [i.vimeoId, i.chapterId, i.durationSec, i.markers.length]), [['900000011', '11', 1200, 2], ['900000013', '13', 300, 2]]);
});

test('getCourse ohne Video-Felder: wie bisher jedes Kapitel lesen', async () => {
  const w = seite({ antworten: Object.assign({}, CHESSABLE, { 'getCourse?bid=500': JSON.stringify({ course: { name: 'Mein Kurs', data: [{ id: 11 }, { id: 12 }, { id: 13 }] } }) }) });
  await w.lauf('saveAll');
  assert.strictEqual(w.abrufe.length, 4);
  assert.deepStrictEqual(w.eingereiht.map((i) => i.vimeoId), ['900000011', '900000013']);
});

test('Unvollständige Liste: nur das fehlende Kapitel abrufen; andere Nummer als gespeichert → neu lesen', async () => {
  const teil = GESPEICHERT({ complete: false, chapters: GESPEICHERT().chapters.map((c) => Object.assign(c, { seen: false })), items: [punkt(11, '900000011')] });
  const w = seite({ liste: teil });
  await w.lauf('saveAll');
  assert.deepStrictEqual(w.abrufe, ['getCourse?bid=500', 'getList?bid=500&lid=13']);
  assert.deepStrictEqual(w.eingereiht.map((i) => i.vimeoId), ['900000011', '900000013']);
  assert.ok(w.gespeichert[0].chapters.every((c) => c.seen));
  const x = seite({ liste: Object.assign({}, teil, { items: [punkt(11, '800000000')] }) });
  await x.lauf('saveAll');
  assert.ok(x.abrufe.includes('getList?bid=500&lid=11'));
  assert.deepStrictEqual(x.eingereiht.map((i) => i.vimeoId), ['900000011', '900000013'], 'die veraltete Nummer wird nicht eingereiht');
});

test('Liste mit Kurzfassungen (Abschnitte über das Video hinaus, Kurs 19145): EIN getCourse sieht nach', async () => {
  const kurz = GESPEICHERT({ items: [punkt(11, '700000011', { durationSec: 180, markers: [{ id: '1', startSec: 1500, endSec: 1600 }] }), punkt(13, '900000013')] });
  assert.ok(Src.looksLikeClip(kurz.items[0]) && !Src.looksLikeClip(kurz.items[1]));
  const w = seite({ liste: kurz });
  await w.lauf('saveAll');
  assert.deepStrictEqual(w.abrufe, ['getCourse?bid=500', 'getList?bid=500&lid=11']);
  assert.deepStrictEqual(w.eingereiht.map((i) => i.vimeoId), ['900000011', '900000013']);
});

test('Kurs neu einlesen übergeht die Liste und reiht mit fresh ein', async () => {
  const w = seite({ liste: GESPEICHERT() });
  await w.lauf('readAgain');
  assert.deepStrictEqual(w.abrufe, ['getCourse?bid=500', 'getList?bid=500&lid=11', 'getList?bid=500&lid=13']);
  assert.ok(w.eingereiht.length === 2 && w.eingereiht.every((i) => i.fresh));
  assert.strictEqual(w.gespeichert.length, 1);
});

// ---- Chessly ----
const C = 'fd553528-dcac-4f4f-a735-774502af7612', K1 = '0cb79bd9-5f1b-45bc-87fb-b294f063f5ca', K2 = '1cb79bd9-5f1b-45bc-87fb-b294f063f5ca';
const L1 = 'e414ad63-97d1-4ca0-bb34-507408d1dec0', L2 = 'f414ad63-97d1-4ca0-bb34-507408d1dec0';
const chListe = (o) => Object.assign({ found: true, complete: false, videoCount: 1, courseTitle: 'Taktik', updatedAt: '2026-12-21T09:00:00Z',
  chapters: [{ chapterId: K1, chapterTitle: 'K1', chapterNo: 1, seen: true }, { chapterId: K2, chapterTitle: 'K2', chapterNo: 2, seen: true }],
  items: [{ vimeoId: '900000001', title: 'V1', chapterId: K1, chapterTitle: 'K1', chapterNo: 1, lessonId: L1, lessonTitle: 'V1', lessonNo: 1, durationSec: 60 },
    { vimeoId: null, title: 'V2', chapterId: K2, chapterTitle: 'K2', chapterNo: 2, lessonId: L2, lessonTitle: 'V2', lessonNo: 3 }] }, o);

test('Chessly nach „Kurs holen": Aufbau bekannt → nur die fehlende Nummer, ein Abruf; Liste danach vollständig', async () => {
  for (const [pfad, adresse] of [['/courses/' + C, '/openings/courses/studies/' + L2 + '/video'], ['/non-opening-courses/' + C, '/legacy/courses/lessons/' + L2]]) {
    const w = seite({ host: 'chessly.com', pathname: pfad, liste: chListe(), antworten: { [adresse]: { vimeoId: 900000002, durationSec: 77 } } });
    await w.lauf('saveAll');
    assert.deepStrictEqual(w.abrufe, [adresse]);
    assert.deepStrictEqual(w.eingereiht.map((i) => [i.vimeoId, i.courseTitle, i.lessonId, i.lessonNo]), [['900000001', 'Taktik', L1, 1], ['900000002', 'Taktik', L2, 3]]);
    const l = w.gespeichert[0];
    assert.ok(l.chapters.every((c) => c.seen) && l.items.every((i) => i.vimeoId));
  }
});

test('Chessly mit vollständiger Liste: kein Abruf; nur ein Kapitel gelesen → nur das andere', async () => {
  const voll = chListe({ complete: true }); voll.items[1].vimeoId = '900000002';
  const w = seite({ host: 'chessly.com', pathname: '/non-opening-courses/' + C, liste: voll });
  await w.lauf('saveAll');
  assert.deepStrictEqual(w.abrufe, []);
  assert.strictEqual(w.eingereiht.length, 2);
  const teil = chListe(); teil.chapters[1].seen = false; teil.items.pop();
  const x = seite({ host: 'chessly.com', pathname: '/non-opening-courses/' + C, liste: teil, antworten: {
    ['/legacy/courses/' + C]: { name: 'Taktik' }, ['/legacy/courses/' + C + '/chapters']: [{ id: K1, name: 'K1' }, { id: K2, name: 'K2' }],
    ['/legacy/courses/chapters/' + K2 + '/lessons']: [{ id: L2, name: 'V2', type: 'VIDEO' }], ['/legacy/courses/lessons/' + L2]: { videoVimeoId: '900000002', videoDurationSec: 5 } } });
  await x.lauf('saveAll');
  assert.ok(!x.abrufe.some((u) => u.includes(K1) || u.includes(L1)), x.abrufe.join(' '));
  assert.deepStrictEqual(x.eingereiht.map((i) => i.vimeoId), ['900000001', '900000002']);
});

test('old.chessly.com: Next-Daten → vollständige Liste; ein VIDEO ohne Nummer lässt das Kapitel offen', async () => {
  const kurs = { ID: C, Name: 'Alt', Modules: [{ ID: K1, Name: 'M1', Lessons: [{ ID: L1, Name: 'V1', LessonType: 'VIDEO', VimeoVideoID: '900000001' }] }, { ID: K2, Name: 'M2', Lessons: [{ ID: L2, Name: 'V2', LessonType: 'VIDEO' }] }] };
  const w = seite({ host: 'old.chessly.com', pathname: '/dashboard/courses/' + C, nextData: { props: { pageProps: { course: kurs } } } });
  await w.lauf('saveAll');
  assert.deepStrictEqual(w.abrufe, []);
  assert.deepStrictEqual(w.gespeichert[0].chapters.map((c) => c.seen), [true, false]);
  assert.deepStrictEqual(w.gespeichert[0].items.map((i) => [i.vimeoId, i.lessonId, 'courseId' in i]), [['900000001', L1, false]]);
});

// ---- Liste beim Kurs holen ----
test('chessableList: aus getCourse + getList, ungelesenes Kapitel mit Video bleibt offen', () => {
  const l = Src.chessableList('500', KURS(), { 11: LISTE(11, '900000011') }, 'Eigener Name');
  assert.strictEqual(l.courseTitle, 'Eigener Name');
  assert.deepStrictEqual(l.chapters.map((c) => c.seen), [true, true, false]);
  assert.deepStrictEqual(l.items.map((i) => [i.vimeoId, i.durationSec]), [['900000011', 1200]]);
  assert.strictEqual(Src.chessableList('500', '{}', {}), null);
  const fremd = Src.chessableCourse({ course: { data: [{ id: 1, video: 'x', videoProviderId: '123456', providerName: 'youtube' }] } }).chapters[0];
  assert.ok(!fremd.known && !fremd.vimeoId, 'anderer Anbieter: die Kapitelliste entscheidet');
});

test('chesslyList: Eröffnung und Nicht-Eröffnung — Videos ohne Nummer mit Lektion, bekannte Nummer übernommen', () => {
  const L = require('../extension/lib/chessly2-course.js');
  const tree = L.parseTree({ chapters: [{ id: K1, name: 'K1', index: 1, studies: [{ id: L1, name: 'S1', index: 1, tiles: [{ kind: 'learn' }] }, { id: L2, name: 'S2', index: 2, tiles: [{ kind: 'learn' }, { kind: 'video' }] }] }] });
  const a = Src.chesslyList(C, 'Kurs', tree);
  assert.deepStrictEqual(a.items.map((i) => [i.lessonId, i.lessonNo, i.vimeoId]), [[L2, 2, undefined]]);
  assert.deepStrictEqual(a.chapters, [{ chapterId: K1, chapterTitle: 'K1', chapterNo: 1, seen: true }]);
  const leg = L.legacyTree([{ id: K1, name: 'K1', order: 0 }], new Map([[K1, [{ id: L1, name: 'V', type: 'VIDEO' }, { id: L2, name: 'S', type: 'STUDY' }]]]));
  assert.deepStrictEqual(Src.chesslyList(C, 'Kurs', leg, () => ({ vimeoId: '900000009' })).items.map((i) => [i.lessonId, i.vimeoId]), [[L1, '900000009']]);
});

// ---- Hintergrund ----
function hintergrund(antwort) {
  const anfragen = [], store = {};
  const archiv = createVideoArchiv({
    Hls, Pacing, Queue, storeGet: async (k) => (store[k] === undefined ? undefined : klar(store[k])), storeSet: async (o) => { Object.assign(store, klar(o)); },
    rookhubConfig: async () => ({ url: 'https://rookhub.test', token: 'rkh_test' }), dnrSet: async () => {}, dnrClear: async () => {}, sleep: async () => {}, now: () => 1700000000000,
    fetch: async (url, init) => {
      const u = new URL(url);
      anfragen.push({ host: u.host, pfad: u.pathname + u.search, method: init.method, body: init.body ? JSON.parse(init.body) : null });
      const [status, body] = antwort(u, init) || (u.pathname.endsWith('/videos/known') ? [200, { known: [] }] : [404, '']);
      return { ok: status < 300, status, headers: { get: () => null }, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) };
    },
  });
  return { archiv, anfragen, store, listen: () => anfragen.filter((a) => a.pfad.includes('course-list')) };
}

test('Hintergrund: Liste lesen und speichern; älteres RookHub (404) → still keine Liste', async () => {
  const w = hintergrund((u, i) => (u.pathname.endsWith('/course-list') ? (i.method === 'GET' ? [200, { found: true, complete: true, chapters: [], items: [] }] : [200, { complete: true, videoCount: 1, updatedAt: 'x' }]) : null));
  assert.strictEqual((await w.archiv.handle({ action: 'courseListGet', source: 'chessable', courseId: '500', fill: true })).list.complete, true);
  const r = await w.archiv.handle({ action: 'courseListSave', list: { source: 'chessable', courseId: '500', courseTitle: 'K', chapters: [{ chapterId: '1', seen: true }], items: [], fremd: 1 } });
  assert.deepStrictEqual([r.ok, r.videoCount], [true, 1]);
  assert.deepStrictEqual(w.listen().map((a) => [a.method, a.pfad]), [['GET', '/api/extension/videos/course-list?source=chessable&courseId=500&fill=true'], ['PUT', '/api/extension/videos/course-list']]);
  assert.deepStrictEqual(Object.keys(w.listen()[1].body), ['source', 'courseId', 'courseTitle', 'chapters', 'items']);
  const alt = hintergrund(() => null);
  assert.deepStrictEqual(await alt.archiv.handle({ action: 'courseListGet', source: 'chessable', courseId: '500' }), { list: null });
  assert.deepStrictEqual(await alt.archiv.handle({ action: 'courseListSave', list: { source: 'chessable', courseId: '500' } }), { ok: false });
  const ohne = hintergrund((u) => (u.pathname.endsWith('/videos/known') ? [404, ''] : null));   // RookHub ohne Video-Archiv
  await ohne.archiv.handle({ action: 'courseListSave', list: {} });
  assert.strictEqual(ohne.listen().length, 0, 'gar nicht erst gefragt');
});

test('Nummer nicht mehr bei Vimeo: eigener Fehlercode, kein erneuter Versuch — erst nach dem Neu-Einlesen', async () => {
  const w = hintergrund((u) => (u.host === 'player.vimeo.com' ? [404, 'not found'] : null));
  const item = { source: 'chessable', vimeoId: '900000011', title: 'Kap 11', durationSec: 1200 };
  const vimeo = () => w.anfragen.filter((a) => a.host === 'player.vimeo.com').length;
  await w.archiv.handle({ action: 'enqueue', items: [item], referer: 'https://www.chessable.com/' });
  await warte(() => !w.archiv.busy);
  assert.strictEqual(w.store.rcVideoArchiv.errors[0].code, 'video_gone');
  assert.strictEqual(vimeo(), 1);
  await w.archiv.handle({ action: 'retry' });
  await w.archiv.handle({ action: 'retryOne', key: 'chessable:900000011' });
  const r = await w.archiv.handle({ action: 'enqueue', items: [item], referer: 'https://www.chessable.com/' });
  assert.deepStrictEqual([r.added, r.gone], [0, 1]);
  await warte(() => !w.archiv.busy);
  assert.strictEqual(vimeo(), 1, 'nicht noch einmal gefragt');
  assert.strictEqual(w.store.rcVideoArchiv.errors.length, 1);
  assert.strictEqual((await w.archiv.handle({ action: 'enqueue', items: [item], referer: 'https://www.chessable.com/', fresh: true })).added, 1);
  await warte(() => !w.archiv.busy);
  assert.strictEqual(vimeo(), 2);
});
