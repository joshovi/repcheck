'use strict';

// chessiverse.com (v1.76.0): Kurs-Id aus der Adresse, Kapitel aus der IndexedDB der Seite, Explorer-Baum → PGN.
// Die Formen der Einträge sind dem Mitschnitt vom 19.12.2026 nachgebaut (Kurs „The Wayward Countergambit",
// shortName waywardcounter, UUID 96dc17bd-…): Schlüssel, courseKeys, packId und manifest wie dort.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { Chess } = require('../extension/chess.min.js');
const L = require('../extension/lib/chessiverse-course.js');

const UUID = '96dc17bd-592f-4274-afa8-b024b48dc039';
const UID = '22WDQk5NLTMmr5No0Jzb46lj9pq1';
const PACK = '0b079fc3a21ad87605869e4648318a8f1586f937879df4887442044ed1f20e2c';
const KEYS = [UUID, 'waywardcounter'];
const KAPITEL1 = '[Event "Wayward Counter: Chapter 1"]\n [Date "2026.01.21"]\n [Result "*"]\n [StudyName "Wayward Counter"]\n { Welcome! } 1. e4 e5 2. Qh5 Nf6 (2... Nc6) *';
const KAPITEL2 = '[Event "Chapter 2"]\n [Result "*"]\n 1. e4 e5 2. Qh5 Nf6 3. Qxe5+ *';

function boot(pack, sourceVersion) {
  return { key: 'bootstrap:reader:1:' + UID + ':' + UUID + ':' + sourceVersion + '.1|abc', courseKeys: KEYS, packId: pack,
    data: { manifest: { courseId: UUID, sourceVersion: String(sourceVersion), packId: pack,
      chapters: [{ id: '0', title: 'Wayward Counter: Chapter 1' }, { id: '1', title: 'Chapter 2' }] } } };
}
const kapitel = (pack, n, text) => ({ key: 'chapter:' + UID + ':' + pack + ':' + n, courseKeys: KEYS, packId: pack, data: text });

test('Kurs-Id aus der Adresse: /courses/<shortName>/…', () => {
  assert.strictEqual(L.courseFromPath('/courses/waywardcounter/study'), 'waywardcounter');
  assert.strictEqual(L.courseFromPath('/courses/waywardcounter/overview'), 'waywardcounter');
  assert.strictEqual(L.courseFromPath('/courses/waywardcounter'), 'waywardcounter');
  assert.strictEqual(L.courseFromPath('/courses'), null);
  assert.strictEqual(L.courseFromPath('/courses/'), null);
  assert.strictEqual(L.courseFromPath('/play/waywardcounter'), null);
  assert.strictEqual(L.courseFromPath('/courses/../x'), null);
  assert.strictEqual(L.courseFromPath(undefined), null);
});

test('Kapitel aus der IndexedDB: nur dieser Kurs, Reihenfolge nach Kapitelnummer, Kopfzeilen gerade gezogen', () => {
  const fremd = { key: 'chapter:' + UID + ':ffff:0', courseKeys: ['andere-uuid', 'anderer'], packId: 'ffff', data: '[Event "x"] 1. d4 *' };
  const r = L.pickChapters([kapitel(PACK, 1, KAPITEL2), fremd, boot(PACK, 9), kapitel(PACK, 0, KAPITEL1),
    { key: 'parsed:2:' + UID, courseKeys: KEYS, data: { schema: 2 } }], 'waywardcounter');
  assert.strictEqual(r.chapters.length, 2);
  assert.ok(r.chapters[0].startsWith('[Event "Wayward Counter: Chapter 1"]\n[Date "2026.01.21"]'));
  assert.ok(r.chapters[0].includes('{ Welcome! }'), 'Kommentare bleiben');
  assert.ok(r.chapters[1].startsWith('[Event "Chapter 2"]\n[Result'));
  assert.strictEqual(r.courseUuid, UUID);
  assert.deepStrictEqual(r.titles, ['Wayward Counter: Chapter 1', 'Chapter 2']);
  const pgn = L.joinChapters(r.chapters);
  assert.strictEqual((pgn.match(/^\[Event /gm) || []).length, 2);
  assert.strictEqual(L.pgnHeader(pgn, 'StudyName'), 'Wayward Counter');
});

test('mehrere Stände eines Kurses: der des neuesten Bootstrap-Eintrags gewinnt', () => {
  const alt = 'a'.repeat(64);
  const r = L.pickChapters([kapitel(alt, 0, '[Event "alt"] 1. e4 *'), kapitel(alt, 1, '[Event "alt2"] 1. d4 *'),
    boot(alt, 8), boot(PACK, 9), kapitel(PACK, 0, KAPITEL1)], 'waywardcounter');
  assert.strictEqual(r.chapters.length, 1);
  assert.ok(r.chapters[0].includes('Wayward'));
});

test('ohne Bootstrap: der Stand mit den meisten Kapiteln', () => {
  const r = L.pickChapters([kapitel('b', 0, '[Event "b"] 1. e4 *'), kapitel(PACK, 0, KAPITEL1), kapitel(PACK, 1, KAPITEL2)], 'waywardcounter');
  assert.strictEqual(r.chapters.length, 2);
  assert.strictEqual(r.courseUuid, UUID, 'UUID aus courseKeys');
});

test('nichts da (Kurs nie im Lesemodus geöffnet, anderer Kurs, leere Kapitel) → null', () => {
  assert.strictEqual(L.pickChapters([], 'waywardcounter'), null);
  assert.strictEqual(L.pickChapters([boot(PACK, 9)], 'waywardcounter'), null);
  assert.strictEqual(L.pickChapters([kapitel(PACK, 0, KAPITEL1)], 'anderer'), null);
  assert.strictEqual(L.pickChapters([kapitel(PACK, 0, '   ')], 'waywardcounter'), null);
  assert.strictEqual(L.pickChapters(null, 'waywardcounter'), null);
});

// Explorer-Antwort wie im Mitschnitt: nodes = [Eltern, Stellung, Zug, ?, Kapitel]; das erste Kind ist die Hauptlinie.
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
function explorer(nodes, uciMoves, games) {
  return { shortName: 'waywardcounter', title: 'The Wayward Countergambit', courseId: UUID, positions: [START.split(' ').slice(0, 4).join(' ')],
    uciMoves, games: games || [{ id: '0', title: 'Wayward Counter: Chapter 1', rootFen: START }], nodes };
}

test('Explorer-Baum → PGN: Hauptlinie, Variante mit Zugnummer, Fortsetzung nach der Variante', () => {
  const data = explorer([
    [-1, 0, -1, -1, 0], [0, 1, 0, 0, 0], [1, 2, 1, 1, 0], [2, 3, 2, 2, 0],
    [3, 4, 3, 3, 0],    // 2... Nf6 (Hauptlinie)
    [3, 5, 4, 4, 0],    // 2... Nc6 (Variante)
    [4, 6, 5, 5, 0],    // 3. Qxe5+
    [5, 7, 6, 6, 0],    // in der Variante: 3. Bc4
  ], ['e2e4', 'e7e5', 'd1h5', 'g8f6', 'b8c6', 'h5e5', 'f1c4']);
  const r = L.explorerToPgn(data, Chess, { site: 'https://chessiverse.com/courses/waywardcounter' });
  assert.strictEqual(r.games, 1);
  assert.strictEqual(r.moves, 7);
  assert.strictEqual(r.skipped, 0);
  assert.strictEqual(r.pgn, '[Event "Wayward Counter: Chapter 1"]\n[Site "https://chessiverse.com/courses/waywardcounter"]\n[Result "*"]\n\n'
    + '1. e4 e5 2. Qh5 Nf6 (2... Nc6 3. Bc4) 3. Qxe5+ *\n');
});

test('Variante auf einem weißen Zug, danach Schwarz mit „…"-Nummer', () => {
  const data = explorer([[-1, 0, -1, -1, 0], [0, 1, 0, 0, 0], [0, 2, 1, 1, 0], [1, 3, 2, 2, 0]], ['e2e4', 'd2d4', 'e7e5']);
  assert.match(L.explorerToPgn(data, Chess).pgn, /\n1\. e4 \(1\. d4\) 1\.\.\. e5 \*\n$/);
});

test('Kapitel mit eigener Startstellung (Schwarz am Zug) bekommt SetUp/FEN und „1..."', () => {
  const fen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
  const data = explorer([[-1, 0, -1, -1, 0], [0, 1, 0, 0, 0]], ['e7e5'], [{ id: '0', title: 'Kapitel', rootFen: fen }]);
  const pgn = L.explorerToPgn(data, Chess).pgn;
  assert.ok(pgn.includes('[SetUp "1"]\n[FEN "' + fen + '"]'));
  assert.match(pgn, /\n1\.\.\. e5 \*\n$/);
});

test('FEN ohne Zugzähler (wie positions[]) wird ergänzt', () => {
  assert.strictEqual(L.fullFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -'), START);
  assert.strictEqual(L.fullFen(''), START);
});

test('Rochade als König-auf-Turm (e1h1) wird gespielt', () => {
  const fen = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
  const data = explorer([[-1, 0, -1, -1, 0], [0, 1, 0, 0, 0], [1, 2, 1, 1, 0]], ['e1h1', 'e8c8'], [{ title: 'R', rootFen: fen }]);
  assert.match(L.explorerToPgn(data, Chess).pgn, /1\. O-O O-O-O \*/);
});

test('ein unspielbarer Zug beendet nur seinen Zweig und wird gezählt', () => {
  const data = explorer([[-1, 0, -1, -1, 0], [0, 1, 0, 0, 0], [1, 2, 1, 1, 0], [2, 3, 2, 2, 0], [1, 4, 3, 3, 0]],
    ['e2e4', 'e7e5', 'a1a8', 'c7c5']);
  const r = L.explorerToPgn(data, Chess);
  assert.strictEqual(r.skipped, 1);
  assert.match(r.pgn, /1\. e4 e5 \(1\.\.\. c5\) \*/);
});

test('mehrere Kapitel = mehrere Partien, Anführungszeichen im Titel maskiert', () => {
  const data = explorer([[-1, 0, -1, -1, 0], [0, 1, 0, 0, 0], [-1, 0, -1, -1, 1], [2, 1, 1, 1, 1]], ['e2e4', 'd2d4'],
    [{ title: 'Eins', rootFen: START }, { title: 'Der "Zwei"', rootFen: START }]);
  const r = L.explorerToPgn(data, Chess);
  assert.strictEqual(r.games, 2);
  assert.ok(r.pgn.includes('[Event "Der \\"Zwei\\""]'));
  assert.strictEqual(L.pgnHeader(r.pgn.split('\n\n[')[1] ? '[' + r.pgn.split('\n\n[')[1] : '', 'Event'), 'Der "Zwei"');
});

test('leere oder kaputte Antwort → leeres PGN', () => {
  assert.strictEqual(L.explorerToPgn(null, Chess).pgn, '');
  assert.strictEqual(L.explorerToPgn({ nodes: [] }, Chess).pgn, '');
  assert.strictEqual(L.explorerToPgn(explorer([[-1, 0, -1, -1, 0]], []), undefined).pgn, '');
});

test('Manifest: chessiverse-Welt lädt chess.js, i18n, RookHub-Client und die Lib VOR dem Content-Script', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'extension', 'manifest.json'), 'utf8'));
  const e = manifest.content_scripts.find((cs) => cs.js.includes('chessiverse-activity.js'));
  assert.ok(e, 'kein Eintrag für chessiverse-activity.js');
  assert.ok(!e.world || e.world === 'ISOLATED', 'isolierte Welt (chrome.runtime für RookHub)');
  assert.deepStrictEqual(e.matches.slice().sort(), ['https://chessiverse.com/*', 'https://www.chessiverse.com/*']);
  const i = (f) => e.js.indexOf(f);
  for (const f of ['chess.min.js', 'lib/i18n.js', 'lib/rookhub-client.js', 'lib/chessiverse-course.js']) {
    assert.ok(i(f) >= 0 && i(f) < i('chessiverse-activity.js'), f);
  }
});

test('das Content-Script legt in den Datenbanken der Seite nichts an und schreibt nicht zu chessiverse', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'extension', 'chessiverse-activity.js'), 'utf8');
  assert.match(src, /onupgradeneeded = \(\) => \{ try \{ req\.transaction\.abort\(\)/, 'Anlegen wird abgebrochen');
  assert.doesNotMatch(src, /'readwrite'/);
  assert.doesNotMatch(src, /method:\s*'(POST|PUT|DELETE|PATCH)'[^\n]*chessiverse/i);
  // Der einzige Abruf bei chessiverse ist apiGet (fetch ohne Methode = GET); der verschleierte content-Endpunkt bleibt unberührt.
  assert.strictEqual((src.match(/\bfetch\(/g) || []).length, 1);
  assert.doesNotMatch(src, /\/content\?/);
});
