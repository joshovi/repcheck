'use strict';

// lichess-Übertragung/-Studie beim Speichern (💾), v1.75.0. Gemeldet am 15.11.2026: eine laufende Bundesliga-Partie
// (/broadcast/german-bundesliga-202627-schachbundesliga/round-6/6k62uFr2/IVS3hDY1) kam bei RookHub ohne Spielernamen
// und Elo an. Dort gibt es keine Partie-Id (N8-001, test/lichess-game-id.test.js), also keinen Export-Abruf, und der
// og:title nennt Turnier und Runde. lichess liefert das Kapitel aber als PGN: /api/study/<runde>/<kapitel>.pgn.
//
// Drei Teile: die Adress-Regel und der PGN-Leser aus lib/repertoire-text.js (gegen ein echtes, einmal geholtes
// Kapitel-PGN), der Abruf (fetchLichessChapterOnce) und die Verdrahtung im AUSGELIEFERTEN getGameMeta.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const {
  lichessGameId, lichessChapterRef, parsePgnGame, chessComPlayedAt, fetchMetaWithRetry,
} = require('../extension/lib/repertoire-text.js');
const { finde } = require('./helpers/quelle.js');

// Echtes Kapitel-PGN der gemeldeten Partie, volle Fassung (Uhren, Bewertungen, Kommentare, Varianten).
const PGN = fs.readFileSync(path.join(__dirname, 'fixtures', 'lichess', 'broadcast-kapitel.pgn'), 'utf8');
const ZUEGE = ('d4 Nf6 c4 e6 Nf3 d5 Nc3 Bb4 Qa4+ Nc6 e3 Ne4 Qc2 Ba5 Be2 O-O O-O Bxc3 bxc3 b6 Ba3 Nd6 c5 bxc5 dxc5 Nc4 '
  + 'Bxc4 dxc4 Qa4 Qe8 Qxc4 a5 Rfd1 Ba6 Qe4 Be2 Ng5 f5 Qxe6+ Qxe6 Nxe6 Bxd1 Nxf8 Kxf8 Rxd1 Ke7 f4 Rf8 Kf2 Rf6 e4 fxe4 '
  + 'Ke3 Re6 c4 h5 f5 Re5 Rd5 Ke8 Rxe5+ Nxe5 Kxe4 Ng4 Bb2 Kf7 c6 Nf2+ Kd5 Nd3 Bc3 a4 a3 Nf4+ Ke4 Nxg2 Be5 Ne1 Bxc7 Ke7 '
  + 'Ba5 Nc2 Bc3 Kd8 Kd3 Nxa3 Bb4 Nb1 Kc2').split(' ');

// ─── Die Adress-Regel ───────────────────────────────────────────────────

test('Kapitel-Adressen: Übertragung (Runde + Kapitel) und Studie (Studie + Kapitel)', () => {
  assert.deepStrictEqual(
    lichessChapterRef('/broadcast/german-bundesliga-202627-schachbundesliga/round-6/6k62uFr2/IVS3hDY1'),
    { kind: 'broadcast', studyId: '6k62uFr2', chapterId: 'IVS3hDY1' });
  assert.deepStrictEqual(lichessChapterRef('/broadcast/tata-steel-2026/round-1/AbCdEfGh/IjKlMnOp/'),
    { kind: 'broadcast', studyId: 'AbCdEfGh', chapterId: 'IjKlMnOp' });
  // Auch ein achtstelliger Turnier- oder Rundenname ändert nichts: gezählt wird die Stelle im Pfad.
  assert.deepStrictEqual(lichessChapterRef('/broadcast/tata2026/round-01/AbCdEfGh/IjKlMnOp'),
    { kind: 'broadcast', studyId: 'AbCdEfGh', chapterId: 'IjKlMnOp' });
  assert.deepStrictEqual(lichessChapterRef('/study/AbCdEfGh/IjKlMnOp'),
    { kind: 'study', studyId: 'AbCdEfGh', chapterId: 'IjKlMnOp' });
  assert.deepStrictEqual(lichessChapterRef('/study/AbCdEfGh/IjKlMnOp/'),
    { kind: 'study', studyId: 'AbCdEfGh', chapterId: 'IjKlMnOp' });
});

test('ohne Kapitel-Id im Pfad kein Kapitel — lieber nichts holen als das falsche', () => {
  const keine = [
    '/broadcast', '/broadcast/',
    '/broadcast/tata-steel-2026/AbCdEfGh',                    // Turnierseite
    '/broadcast/tata-steel-2026/round-1/AbCdEfGh',            // Runde ohne Kapitel (Turnier-Laschen)
    '/broadcast/tata2026/round-01/AbCdEfGh',                  // achtstellige Namen sind keine Ids an dieser Stelle
    '/broadcast/tata-steel-2026/round-1/AbCdEfGh/IjKlMnO',    // sieben Zeichen
    '/broadcast/tata-steel-2026/round-1/AbCdEfGh/IjKlMnOpQ',  // neun Zeichen
    '/broadcast/tata-steel-2026/round-1/AbCdEfGh/IjKlMnOp/x',
    '/broadcast/tata-steel-2026/round-1/AbCdEfG-/IjKlMnOp',
    '/broadcast/round/AbCdEfGh/edit',
    '/embed/broadcast/tata-steel-2026/round-1/AbCdEfGh/IjKlMnOp',
    '/study', '/study/AbCdEfGh', '/study/AbCdEfGh/', '/study/AbCdEfGh/IjKlMnOp/config',
    '/study/by/kahalm', '/study/topic/Openings/hot', '/study/embed/AbCdEfGh/IjKlMnOp',
    '/practice/checkmates/piece-checkmates-i/BJy6fEDf/fE4k21MW',
    '/analysis', '/AbCd1234', '/AbCd1234wXyZ/black', '/', '', null, undefined,
  ];
  for (const pfad of keine) assert.strictEqual(lichessChapterRef(pfad), null, String(pfad));
});

test('Kapitel-Adressen haben weiterhin KEINE Partie-Id (N8-001)', () => {
  for (const pfad of ['/broadcast/tata-steel-2026/round-1/AbCdEfGh/IjKlMnOp', '/study/AbCdEfGh/IjKlMnOp']) {
    assert.ok(lichessChapterRef(pfad), pfad);
    assert.strictEqual(lichessGameId(pfad), null, pfad);
  }
});

// ─── Der PGN-Leser ──────────────────────────────────────────────────────

test('echtes Kapitel-PGN: Kopfzeilen', () => {
  const { headers: h } = parsePgnGame(PGN);
  assert.strictEqual(h.White, 'Martinovic, Sasa');
  assert.strictEqual(h.Black, 'De Vreugt, Dennis');
  assert.strictEqual(h.WhiteElo, '2547');
  assert.strictEqual(h.BlackElo, '2424');
  assert.strictEqual(h.Result, '1-0');
  assert.strictEqual(h.Date, '2026.11.15');
  assert.strictEqual(h.UTCDate, '2026.11.15');
  assert.strictEqual(h.UTCTime, '09:45:39');
  assert.strictEqual(h.WhiteTitle, 'GM');
  assert.strictEqual(h.Round, '6.14');
});

test('echtes Kapitel-PGN: Uhren, Bewertungen, Kommentare, Varianten und Zugzeichen stören die Hauptlinie nicht', () => {
  // Die Fassung enthält alles davon — sonst prüfte der Test nichts.
  assert.match(PGN, /\[%clk /);
  assert.match(PGN, /\[%eval /);
  assert.match(PGN, /Nd6\?! \{/);
  assert.match(PGN, /\{ Inaccuracy\. Re8 was best\. \}/);
  assert.match(PGN, /\(11\.\.\. Re8 /);
  const { moves } = parsePgnGame(PGN);
  assert.deepStrictEqual(moves, ZUEGE);
  assert.strictEqual(moves.length, 89);
});

test('laufende Partie: Result „*", Züge bis zum aktuellen Stand', () => {
  // Dieselbe Partie, wie sie nach 12 Halbzügen aussah (Kopf gekürzt, Zugteil abgeschnitten).
  const live = '[Event "Deutsche Schach-Bundesliga"]\n[White "Martinovic, Sasa"]\n[Black "De Vreugt, Dennis"]\n'
    + '[Result "*"]\n[WhiteElo "2547"]\n[BlackElo "2424"]\n\n'
    + '1. d4 { [%clk 1:30:59] } 1... Nf6 { [%clk 1:26:16] } 2. c4 { [%clk 1:31:25] } 2... e6 { [%clk 1:26:43] } '
    + '3. Nf3 { [%clk 1:31:49] } 3... d5 { [%clk 1:27:08] } 4. Nc3 { [%clk 1:32:11] } 4... Bb4 { [%clk 1:26:11] } '
    + '5. Qa4+ { [%clk 1:28:04] } 5... Nc6 { [%clk 1:26:20] } 6. e3 { [%clk 1:28:26] } 6... Ne4 { [%clk 1:19:33] } *\n';
  const { headers, moves } = parsePgnGame(live);
  assert.strictEqual(headers.Result, '*');
  assert.deepStrictEqual(moves, ZUEGE.slice(0, 12));
});

test('PGN-Leser: nur die erste Partie, Anführungszeichen im Wert, mehrzeilige Kommentare, kein PGN', () => {
  const zwei = '[Event "A"]\n[White "O\\"Neil, \\\\X"]\n[Black "B"]\n\n1. e4 {mehr\n[%clk 0:01:00]\nzeilig} e5 2. Nf3 *\n\n'
    + '[Event "B"]\n[White "Zweite"]\n\n1. d4 d5 *\n';
  const g = parsePgnGame(zwei);
  assert.strictEqual(g.headers.White, 'O"Neil, \\X');
  assert.strictEqual(g.headers.Event, 'A');
  assert.deepStrictEqual(g.moves, ['e4', 'e5', 'Nf3']);
  assert.deepStrictEqual(parsePgnGame(''), { headers: {}, moves: [] });
  assert.deepStrictEqual(parsePgnGame(null), { headers: {}, moves: [] });
  assert.deepStrictEqual(parsePgnGame('<!DOCTYPE html><html><body>Not found</body></html>').moves, []);
  // Alles oder nichts: ein Token, das kein Standard-SAN ist (Einsetzzug, Textrest), ergibt eine leere Liste.
  assert.deepStrictEqual(parsePgnGame('[Event "A"]\n\n1. e4 e5 2. N@f3 Nc6 *\n').moves, []);
  assert.deepStrictEqual(parsePgnGame('[Event "A"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Bxc6 dxc6 5. O-O f6 6. d4 exd4 7. Nxd4 c5 8. Nb3 Qxd1 9. Rxd1 Bg4 10. f3 Be6 11. Nc3 O-O-O 12. e5 fxe5 13. Rxd8+ Kxd8 14. Nxc5 b5 15. a4 b4 16. a5 bxc3 17. bxc3 Bc8 18. Rb1 e4 19. Rb8 exf3 20. gxf3 g5 21. Rxc8# 1-0\n').moves.length, 41);
  assert.deepStrictEqual(parsePgnGame('[Event "A"]\n\n1. e4 d5 2. exd5 c6 3. dxc6 e5 4. cxb7 Ke7 5. bxa8=Q Nf6 6. Qxb8 Nd5 7. Qd8+ *\n').moves.slice(8), ['bxa8=Q', 'Nf6', 'Qxb8', 'Nd5', 'Qd8+']);
  // Kapitel ohne Züge (Brett noch nicht begonnen)
  assert.deepStrictEqual(parsePgnGame('[Event "A"]\n[White "?"]\n[Result "*"]\n\n*\n').moves, []);
});

// ─── Der Abruf ──────────────────────────────────────────────────────────

const FETCH_ONCE = finde('async function fetchLichessChapterOnce(', '// Metadaten der aktuellen Partie');
const PARSE_ELO = finde('function parseElo(', '// Name + optionales trailing');

function ladeAbruf(antwort) {
  const rufe = [];
  const fetchStub = async (url, opts) => { rufe.push({ url, opts }); return antwort(url); };
  const fn = new Function('fetch', 'parsePgnGame', 'chessComPlayedAt',
    PARSE_ELO + '\n' + FETCH_ONCE + '\nreturn fetchLichessChapterOnce;');
  return { once: fn(fetchStub, parsePgnGame, chessComPlayedAt), rufe };
}
const pgnAntwort = (text, ok = true) => () => ({ ok, text: async () => text });
const REF = { kind: 'broadcast', studyId: '6k62uFr2', chapterId: 'IVS3hDY1' };

test('Abruf: same-origin Kapitel-PGN, daraus Namen, Elo, Ergebnis, Datum, Züge', async () => {
  const { once, rufe } = ladeAbruf(pgnAntwort(PGN));
  const g = await once(REF);
  assert.strictEqual(rufe.length, 1);
  assert.match(rufe[0].url, /^https:\/\/lichess\.org\/api\/study\/6k62uFr2\/IVS3hDY1\.pgn(\?|$)/);
  assert.deepStrictEqual({ ...g, moves: null }, {
    white: 'Martinovic, Sasa', black: 'De Vreugt, Dennis', result: '1-0', whiteElo: 2547, blackElo: 2424,
    playedAt: '2026-11-15T09:45:39.000Z', timeControl: null, moves: null,
  });
  assert.deepStrictEqual(g.moves, ZUEGE);
});

test('Abruf: laufende Partie → Ergebnis null (wie bisher), Namen und Elo trotzdem', async () => {
  const live = PGN.replace('[Result "1-0"]', '[Result "*"]').replace(/ 1-0\s*$/, ' *\n');
  const g = await ladeAbruf(pgnAntwort(live)).once(REF);
  assert.strictEqual(g.result, null);
  assert.strictEqual(g.white, 'Martinovic, Sasa');
  assert.strictEqual(g.blackElo, 2424);
  assert.strictEqual(g.moves.length, 89);
});

test('Abruf: „?" ist kein Name, Bedenkzeit wird übernommen', async () => {
  const pgn = '[Event "Studie: Kapitel 1"]\n[White "?"]\n[Black "?"]\n[Result "*"]\n[TimeControl "90+30"]\n\n1. e4 e5 *\n';
  const g = await ladeAbruf(pgnAntwort(pgn)).once({ kind: 'study', studyId: 'AbCdEfGh', chapterId: 'IjKlMnOp' });
  assert.strictEqual(g.white, null);
  assert.strictEqual(g.black, null);
  assert.strictEqual(g.timeControl, '90+30');
  assert.deepStrictEqual(g.moves, ['e4', 'e5']);
});

test('Abruf: Datum — Spieltag aus Date, Uhrzeit nur vom selben Tag, nie der Anlegetag einer alten Partie', async () => {
  const mit = (kopf) => ladeAbruf(pgnAntwort(kopf + '\n1. e4 *\n')).once(REF).then(g => g.playedAt);
  // Studie über eine alte Partie: UTCDate ist der Tag, an dem das Kapitel angelegt wurde.
  assert.strictEqual(await mit('[Date "1985.11.09"]\n[UTCDate "2024.03.01"]\n[UTCTime "12:00:00"]\n'), '1985-11-09T00:00:00.000Z');
  assert.strictEqual(await mit('[Date "1985.??.??"]\n[UTCDate "2024.03.01"]\n[UTCTime "12:00:00"]\n'), null);
  assert.strictEqual(await mit('[UTCDate "2024.03.01"]\n[UTCTime "12:00:00"]\n'), '2024-03-01T12:00:00.000Z');
  assert.strictEqual(await mit('[White "A"]\n'), null);
});

test('Abruf: HTML, Fehlerstatus, Netzfehler → null (dann bleibt es bei og:title und DOM-Zügen)', async () => {
  assert.strictEqual(await ladeAbruf(pgnAntwort('<!DOCTYPE html><html></html>')).once(REF), null);
  assert.strictEqual(await ladeAbruf(pgnAntwort(PGN, false)).once(REF), null);
  assert.strictEqual(await ladeAbruf(pgnAntwort('')).once(REF), null);
  assert.strictEqual(await ladeAbruf(() => { throw new Error('netz'); }).once(REF), null);
});

test('Wiederholung nur bei Übertragungen — ein Studienkapitel ohne Spieler ist der Normalfall', async () => {
  const WRAP = finde('function fetchLichessChapter(ref)', 'async function fetchLichessChapterOnce(');
  const lade = () => {
    let rufe = 0;
    const once = async () => { rufe++; return { white: null, black: null }; };
    const retry = (f) => fetchMetaWithRetry(f, { sleep: async () => {} });
    const fn = new Function('fetchMetaWithRetry', 'fetchLichessChapterOnce', WRAP + '\nreturn fetchLichessChapter;');
    return { holen: fn(retry, once), zahl: () => rufe };
  };
  const b = lade();
  await b.holen({ kind: 'broadcast', studyId: 'AbCdEfGh', chapterId: 'IjKlMnOp' });
  assert.strictEqual(b.zahl(), 3);
  const s = lade();
  await s.holen({ kind: 'study', studyId: 'AbCdEfGh', chapterId: 'IjKlMnOp' });
  assert.strictEqual(s.zahl(), 1);
});

// ─── Die Verdrahtung im ausgelieferten getGameMeta ──────────────────────

const GET_GAME_META = finde('async function getGameMeta()', '// ─── Export');
const KAPITEL = '/broadcast/german-bundesliga-202627-schachbundesliga/round-6/6k62uFr2/IVS3hDY1';

function ladeGetGameMeta(pathname, { kapitel = null, dom = [], domErgebnis = null } = {}) {
  const ruf = { lichess: [], kapitel: [] };
  const stubs = {
    location: { pathname, href: 'https://lichess.org' + pathname },
    detectSiteKey: () => 'lichess',
    getGameResult: () => domErgebnis,
    // og:title einer Übertragung nennt Turnier und Runde — parsePlayersFromMeta findet darin keine Spieler.
    parsePlayersFromMeta: () => ({ white: null, black: null, whiteElo: null, blackElo: null }),
    fetchLichessGame: async (id) => { ruf.lichess.push(id); return null; },
    fetchChessComHeaders: async () => { throw new Error('kein chess.com-Abruf auf lichess'); },
    fetchLichessChapter: async (ref) => { ruf.kapitel.push(ref); return kapitel; },
    getGameMoves: () => dom,
    lichessGameId, lichessChapterRef,
  };
  const namen = Object.keys(stubs);
  const fn = new Function(...namen, GET_GAME_META + '\nreturn getGameMeta;');
  return { getGameMeta: fn(...namen.map(k => stubs[k])), ruf };
}

const FERTIG = {
  white: 'Martinovic, Sasa', black: 'De Vreugt, Dennis', result: '1-0', whiteElo: 2547, blackElo: 2424,
  playedAt: '2026-11-15T09:45:39.000Z', timeControl: null, moves: ZUEGE,
};

test('getGameMeta auf einer Übertragungs-Partie: Namen, Elo, Ergebnis, Datum, Züge — externalId bleibt null', async () => {
  const { getGameMeta, ruf } = ladeGetGameMeta(KAPITEL, { kapitel: FERTIG, dom: ZUEGE });
  const meta = await getGameMeta();
  assert.deepStrictEqual(ruf.kapitel, [{ kind: 'broadcast', studyId: '6k62uFr2', chapterId: 'IVS3hDY1' }]);
  assert.deepStrictEqual(ruf.lichess, [], 'kein Export-Abruf: es gibt keine Partie-Id');
  assert.strictEqual(meta.externalId, null);
  assert.strictEqual(meta.white, 'Martinovic, Sasa');
  assert.strictEqual(meta.black, 'De Vreugt, Dennis');
  assert.strictEqual(meta.whiteElo, 2547);
  assert.strictEqual(meta.blackElo, 2424);
  assert.strictEqual(meta.result, '1-0');
  assert.strictEqual(meta.playedAt, '2026-11-15T09:45:39.000Z');
  assert.deepStrictEqual(meta.moves, ZUEGE);
  assert.strictEqual(meta.sourceUrl, 'https://lichess.org' + KAPITEL);
});

test('laufende Partie: die Seite ist einen Zug weiter als die Schnittstelle → DOM-Züge bleiben, Namen kommen trotzdem', async () => {
  const live = { ...FERTIG, result: null, moves: ZUEGE.slice(0, 40) };
  const { getGameMeta } = ladeGetGameMeta(KAPITEL, { kapitel: live, dom: ZUEGE.slice(0, 41) });
  const meta = await getGameMeta();
  assert.strictEqual(meta.moves, null, 'meta.moves leer → der Aufrufer nimmt getGameMoves()');
  assert.strictEqual(meta.white, 'Martinovic, Sasa');
  assert.strictEqual(meta.whiteElo, 2547);
  assert.strictEqual(meta.result, null);
});

test('laufende Partie: gleich lang oder die Schnittstelle weiter → PGN-Züge', async () => {
  for (const domLaenge of [40, 39, 0]) {
    const live = { ...FERTIG, result: null, moves: ZUEGE.slice(0, 40) };
    const { getGameMeta } = ladeGetGameMeta(KAPITEL, { kapitel: live, dom: ZUEGE.slice(0, domLaenge) });
    assert.deepStrictEqual((await getGameMeta()).moves, ZUEGE.slice(0, 40), 'DOM ' + domLaenge);
  }
});

test('Ergebnis „*" im PGN lässt das Ergebnis aus der Zugliste der Seite stehen', async () => {
  const { getGameMeta } = ladeGetGameMeta(KAPITEL, { kapitel: { ...FERTIG, result: null }, dom: ZUEGE, domErgebnis: '1/2-1/2' });
  assert.strictEqual((await getGameMeta()).result, '1/2-1/2');
});

test('Abruf scheitert: alles wie bisher (keine Namen, DOM-Züge)', async () => {
  const { getGameMeta, ruf } = ladeGetGameMeta(KAPITEL, { kapitel: null, dom: ZUEGE });
  const meta = await getGameMeta();
  assert.strictEqual(ruf.kapitel.length, 1);
  assert.strictEqual(meta.white, null);
  assert.strictEqual(meta.moves, null);
  assert.strictEqual(meta.externalId, null);
});

test('Studienkapitel wird gefragt, Runde/Studie ohne Kapitel-Id und Analysebrett nicht', async () => {
  const s = ladeGetGameMeta('/study/AbCdEfGh/IjKlMnOp', { kapitel: FERTIG });
  const meta = await s.getGameMeta();
  assert.deepStrictEqual(s.ruf.kapitel, [{ kind: 'study', studyId: 'AbCdEfGh', chapterId: 'IjKlMnOp' }]);
  assert.strictEqual(meta.externalId, null);
  for (const pfad of ['/broadcast/tata-steel-2026/round-1/AbCdEfGh', '/study/AbCdEfGh', '/analysis']) {
    const { getGameMeta, ruf } = ladeGetGameMeta(pfad, { kapitel: FERTIG });
    const m = await getGameMeta();
    assert.deepStrictEqual(ruf.kapitel, [], pfad);
    assert.strictEqual(m.white, null, pfad);
  }
});

test('game-meta.js bekommt getGameMoves von content.js', () => {
  const content = fs.readFileSync(path.join(__dirname, '..', 'extension', 'content.js'), 'utf8');
  assert.match(content, /C\.gameMeta\.init\(\{[^}]*\bgetGameMoves\b[^}]*\}\)/);
});
