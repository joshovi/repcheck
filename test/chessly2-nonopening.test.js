'use strict';

// chessly.com Nicht-Eröffnungskurse (/non-opening-courses, v1.82.0): reine Helfer aus extension/lib/chessly2-course.js gegen
// echte, gekürzte Antworten vom 19.12.2026 (test/fixtures/chessly2/legacy-*.json): Adressen, Verzeichnis, Kapitel/Lektionen,
// Prüfung, Lektion → PGN (Study/Drill über lessonToGames, vier Quizarten als je eine Partie), Kursart, Zusammenführen.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const L2 = require('../extension/lib/chessly2-course.js');
const Ly = require('../extension/lib/chessly-course.js');
const Cc = require('../extension/lib/chesscom-course.js');
const Crawl = require('../extension/lib/chessable-crawl.js');
const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'extension', 'chess.min.js'), 'utf8') + ';this.Chess = Chess;', ctx);
const Chess = ctx.Chess;
const FX = path.join(__dirname, 'fixtures', 'chessly2');
const LES = JSON.parse(fs.readFileSync(path.join(FX, 'legacy-lessons.json'), 'utf8'));
const KAT = fs.readFileSync(path.join(FX, 'legacy-catalog.json'), 'utf8');
const LISTE = fs.readFileSync(path.join(FX, 'legacy-ch1-lessons.json'), 'utf8');
const CID = 'fd553528-dcac-4f4f-a735-774502af7612';
const CH1 = '0cb79bd9-5f1b-45bc-87fb-b294f063f5ca';
const B = 'https://cag.chessly.com/beta';
const tag = (pgn, t) => { const m = new RegExp('\\[' + t + ' "([^"]*)"\\]').exec(pgn); return m ? m[1] : null; };
const opts = { courseName: 'Tactics Masterclass', courseId: CID, chapterName: 'Chapter 1: Forks and Double Attacks', pos: 3, Chess };

test('Kurs-Id aus /non-opening-courses/… und Unterscheidung zu Eröffnungskursen', () => {
  assert.strictEqual(L2.legacyCourseFromPath('/non-opening-courses/' + CID.toUpperCase()), CID);
  assert.strictEqual(L2.legacyCourseFromPath('/non-opening-courses/' + CID + '/chapters/' + CH1 + '/lessons/x'), CID);
  assert.strictEqual(L2.legacyCourseFromPath('/courses/' + CID), null);
  assert.deepStrictEqual(L2.courseRefFromPath('/non-opening-courses/' + CID), { id: CID, legacy: true });
  assert.deepStrictEqual(L2.courseRefFromPath('/courses/' + CID), { id: CID, legacy: false });
  assert.strictEqual(L2.courseRefFromPath('/home'), null);
});

test('Legacy-Adressen erkennen, fremde nicht', () => {
  assert.deepStrictEqual(L2.classifyLegacyUrl(B + '/legacy/courses'), { kind: 'legacyCatalog' });
  assert.deepStrictEqual(L2.classifyLegacyUrl(L2.legacyCourseUrl(CID)), { kind: 'legacyCourse', courseId: CID });
  assert.deepStrictEqual(L2.classifyLegacyUrl(L2.legacyChaptersUrl(CID)), { kind: 'legacyChapters', courseId: CID });
  assert.deepStrictEqual(L2.classifyLegacyUrl(L2.legacyLessonsUrl(CH1)), { kind: 'legacyLessons', chapterId: CH1 });
  assert.deepStrictEqual(L2.classifyLegacyUrl(L2.legacyLessonUrl(CH1)), { kind: 'legacyLesson', lessonId: CH1 });
  assert.strictEqual(L2.classifyLegacyUrl(B + '/progress/legacy/courses/' + CID), null);
  assert.strictEqual(L2.classifyLegacyUrl('https://evil.test/beta/legacy/courses'), null);
  assert.strictEqual(L2.classifyUrl(B + '/legacy/courses'), null, 'Eröffnungs-Erkennung bleibt unberührt');
});

test('Verzeichnis, Kurs, Kapitel, Lektionen, Struktur (Videos nie abrufbar)', () => {
  const kat = L2.parseLegacyCatalog(KAT);
  assert.strictEqual(kat.length, 3);
  assert.deepStrictEqual(kat[0], { id: CID, name: 'Tactics Masterclass', tags: ['Middlegame'], legacy: true });
  assert.deepStrictEqual(L2.parseLegacyCourse(JSON.stringify(JSON.parse(KAT)[1])).tags, ['Endgame']);
  const chs = L2.parseLegacyChapters([{ id: CH1, name: 'Chapter 1: Forks and Double Attacks' }, { id: 'c2000000-0000-4000-8000-000000000002', name: 'Chapter 2' }]);
  const ls = L2.parseLegacyLessons(LISTE);
  assert.deepStrictEqual(ls.map((l) => l.type), ['VIDEO', 'STUDY', 'DRILL_AND_PRACTICE', 'VANILLA_QUIZ', 'MOVE_QUIZ']);
  const halb = L2.legacyTree(chs, new Map([[CH1, ls]]));
  assert.strictEqual(halb.complete, false);
  const tr = L2.legacyTree(chs, new Map([[CH1, ls], [chs[1].id, [{ id: LES.SAN_QUIZ.id, name: 'Quiz 1', type: 'SAN_QUIZ' }]]]));
  assert.strictEqual(tr.complete, true);
  assert.strictEqual(tr.legacy, true);
  assert.deepStrictEqual(tr.studies.map((s) => [s.type, s.fetchable, s.pos, s.chapterNo]), [
    ['VIDEO', false, null, 1], ['STUDY', true, 1, 1], ['DRILL_AND_PRACTICE', true, 2, 1], ['VANILLA_QUIZ', true, 3, 1],
    ['MOVE_QUIZ', true, 4, 1], ['SAN_QUIZ', true, 5, 2]]);
});

test('Prüfung: echte Antworten in Ordnung, fremde Form / Fehler / 401 nicht', () => {
  assert.strictEqual(L2.checkLegacyResponse('legacyCatalog', KAT, 200, Cc, Crawl), null);
  assert.strictEqual(L2.checkLegacyResponse('legacyLessons', LISTE, 200, Cc, Crawl), null);
  for (const l of Object.values(LES)) assert.strictEqual(L2.checkLegacyResponse('legacyLesson', JSON.stringify(l), 200, Cc, Crawl), null, l.type);
  assert.strictEqual(L2.checkLegacyResponse('legacyLesson', '{}', 200, Cc, Crawl).reason, 'shape');
  assert.strictEqual(L2.checkLegacyResponse('legacyLesson', JSON.stringify(Object.assign({}, LES.STUDY, { study: null })), 200, Cc, Crawl).reason, 'shape');
  assert.strictEqual(L2.checkLegacyResponse('legacyLesson', '{"message":"Unauthorized"}', 401, Cc, Crawl).reason, 'auth');
  assert.strictEqual(L2.checkLegacyResponse('legacyLesson', '<html>Just a moment...</html>', 403, Cc, Crawl).reason, 'challenge');
  const b = L2.checkLegacyResponse('legacyLesson', '{"message":"Your account has been banned"}', 200, Cc, Crawl);
  assert.strictEqual(b.reason, 'error');
  assert.ok(b.banned);
  assert.deepStrictEqual(L2.LEGACY_ENDPOINTS, { legacyCatalog: 'ChesslyLicenses', legacyCourse: 'ChesslyCourse',
    legacyChapters: 'ChesslyCourse', legacyLessons: 'ChesslyCourse', legacyLesson: 'ChesslyLesson' });
});

test('Study → eine Partie je Linie mit eigener Startstellung, Kommentaren und Markierungen', () => {
  const r = L2.legacyLessonToGames(JSON.stringify(LES.STUDY), opts);
  assert.strictEqual(r.kind, 'study');
  assert.strictEqual(r.games.length, 4);
  assert.strictEqual(r.skipped, 0);
  const g = r.games[0].pgn;
  assert.strictEqual(tag(g, 'FEN'), '2rqk2r/1p3pp1/p3bn1p/2np4/8/2NBP1NP/PPQ2PP1/R3K2R b KQk - 1 1');
  assert.strictEqual(tag(g, 'SetUp'), '1');
  assert.strictEqual(tag(g, 'Site'), 'https://chessly.com/non-opening-courses/' + CID);
  assert.strictEqual(tag(g, 'Black'), 'Chapter 1: Forks and Double Attacks');
  assert.strictEqual(tag(g, 'White'), 'Study 1: Forks 101 - Winning Material · Line 1');
  assert.strictEqual(tag(g, 'ChesslyLessonId'), LES.STUDY.id);
  assert.strictEqual(tag(g, 'ChesslyLessonType'), 'Study');
  assert.match(g, /\{ Welcome to the Tactics Masterclass course!/);
  assert.match(g, /1\.\.\. d4 \{ \[%csl Rc3,Rd4\] \[%cal Ge3d4\] In this position/);
  // jede Linie endet in einem anderen Blatt
  assert.strictEqual(new Set(r.games.map((x) => Ly.lineKeyOf(x.pgn))).size, 4);
});

test('Drill → Hinweise am Zug des Lernenden, Abschlusskommentar am Ende', () => {
  const r = L2.legacyLessonToGames(LES.DRILL_AND_PRACTICE, opts);
  assert.strictEqual(r.games.length, 1);
  const g = r.games[0].pgn;
  assert.strictEqual(tag(g, 'ChesslyLessonType'), 'Drill');
  assert.match(g, /1\.\.\. Rd8 \{ Black plays \.\.\.Rd8\./);
  assert.match(g, /2\. Ne4 \{ Hint: How can you get a piece to the center/);
  assert.match(g, /5\. Nxg4 \{ Hint: Is there a pawn that's hanging\? A fork is often preceded by an attack\./);
});

test('MOVE_QUIZ: Zug des Gegners mit Frage, Lösung als Zug mit Rückmeldung, „*" als Satz', () => {
  const g = L2.legacyLessonToGames(LES.MOVE_QUIZ, opts).games[0].pgn;
  assert.strictEqual(tag(g, 'ChesslyLessonType'), 'Quiz');
  assert.strictEqual(tag(g, 'ChesslyQuizType'), 'MOVE_QUIZ');
  assert.strictEqual(tag(g, 'FEN'), LES.MOVE_QUIZ.quiz.positionFen);
  assert.match(g, /1\. Qc3 \{ White steps away with their queen\. How can you create two threats at the same time\? \} 1\.\.\. Qe7 \{ \[%csl Re5\] \[%cal Rc5b4\] Nice job!.* Other moves: Do you have a double attack/);
});

test('SAN_QUIZ: falsche Züge als Varianten mit „Wrong: …"', () => {
  const g = L2.legacyLessonToGames(LES.SAN_QUIZ, opts).games[0].pgn;
  assert.match(g, /1\.\.\. Nxc5 \{ In this position.*\} 2\. Rxc5 \{[^}]*Good job!/);
  assert.match(g, /\(2\. dxc5 \{ \[%csl Rd5\] Wrong: Black will have no problem/);
  assert.match(g, /\(2\. Rab1 \{ \[%cal Rc5b3\] Wrong: Black can go for \.\.\.Nb3/);
});

test('VANILLA_/SPOTTER_QUIZ: Textantworten im Kommentar', () => {
  const v = L2.legacyLessonToGames(LES.VANILLA_QUIZ, opts).games[0].pgn;
  assert.match(v, /1\.\.\. Rac8 \{ \[%csl Gc6\] \[%cal Rc7c6,Gd5e7\] There's tension between the rooks\..* Answer: It doesn't\. — Let's not go.* Wrong: It does win a piece! — /);
  const s = L2.legacyLessonToGames(LES.SPOTTER_QUIZ, opts).games[0].pgn;
  assert.match(s, /Answer: d4-d2-g1-h2 — Awesome job!.* Other answers: There is also a safe square/);
  assert.strictEqual(tag(s, 'ChesslyQuizType'), 'SPOTTER_QUIZ');
});

test('Video und Kaputtes → null', () => {
  assert.strictEqual(L2.legacyLessonToGames(LES.VIDEO, opts), null);
  assert.strictEqual(L2.legacyLessonToGames('{}', opts), null);
  assert.strictEqual(L2.legacyLessonToGames(Object.assign({}, LES.MOVE_QUIZ, { quiz: null }), opts), null);
});

test('Kursart für RookHub aus Tags und Name', () => {
  assert.strictEqual(L2.legacyKindOf('Endgame Masterclass', ['Endgame']), 'endgame');
  assert.strictEqual(L2.legacyKindOf('Beginner Endgames', ['Beginners', 'Endgame']), 'endgame');
  assert.strictEqual(L2.legacyKindOf('Tactics Masterclass', ['Middlegame']), 'tactics');
  assert.strictEqual(L2.legacyKindOf('10 Most Common Checkmates', ['Coming soon']), 'tactics');
  assert.strictEqual(L2.legacyKindOf('How To Attack', ['Middlegame']), 'middlegame');
  assert.strictEqual(L2.legacyKindOf('Beginner Openings', ['Beginners']), 'opening');
});

test('Zusammenführen: Quizze bleiben, auch wenn ihre Zugfolge in einer anderen Linie steckt', () => {
  const quiz = L2.legacyLessonToGames(LES.VANILLA_QUIZ, opts);
  // Ein künstlicher Drill mit derselben Startstellung und Fortsetzung
  const drill = '[Event "T"]\n[ChesslyLessonId "d1000000-0000-4000-8000-000000000001"]\n[ChesslyLessonType "Drill"]\n[SetUp "1"]\n[FEN "' + LES.VANILLA_QUIZ.quiz.positionFen + '"]\n\n1... Rac8 2. Rxc6 *';
  const m = L2.mergeCoursePgn('', [{ lessonId: quiz.lessonId, games: quiz.games }, { lessonId: 'd1000000-0000-4000-8000-000000000001', games: [{ pgn: drill }] }], []);
  assert.strictEqual(m.games, 2);
  assert.strictEqual(m.dropped, 0);
  assert.deepStrictEqual([...L2.lessonIdsInPgn(m.pgn)].sort(), [quiz.lessonId, 'd1000000-0000-4000-8000-000000000001'].sort());
});


// ---- v1.83.0: Zugfolge wie auf chessly.com (im Browser nachgesehen 20.12.2026) + Quizze als Auswahl in RookHub ----
const quizAus = (pgn) => { const b = tag(pgn, 'RookHubQuiz'); return b ? JSON.parse(Buffer.from(b, 'base64').toString('utf8')) : null; };

test('Drill: SolverColor aus studentColor (der erste Zug ist der des Gegners), Format 2, kein Info-Marker', () => {
  const res = L2.legacyLessonToGames(JSON.stringify(LES.DRILL_AND_PRACTICE), opts);
  assert.ok(res.games.length >= 1);
  for (const g of res.games) {
    assert.strictEqual(tag(g.pgn, 'SolverColor'), 'white');
    assert.strictEqual(tag(g.pgn, 'ChesslyFormat'), '2');
    assert.doesNotMatch(g.pgn, /\[%info\]/);
    assert.match(g.pgn, /\b1\.\.\. Rd8\b/);   // Gegnerzug zuerst, Schwarz am Zug in der FEN
  }
});

test('Study: Durchklicken wie auf chessly → [%info] am Anfang, kein SolverColor', () => {
  const res = L2.legacyLessonToGames(JSON.stringify(LES.STUDY), opts);
  for (const g of res.games) {
    assert.match(g.pgn, /\n\n\{\[%info\]\} /);
    assert.strictEqual(tag(g.pgn, 'SolverColor'), null);
    assert.strictEqual(tag(g.pgn, 'ChesslyFormat'), '2');
  }
});

test('SAN_QUIZ → Auswahlfrage mit SAN + Zusatz, Zug je Antwort, Rückmeldung und Pfeilen', () => {
  const g = L2.legacyLessonToGames(JSON.stringify(LES.SAN_QUIZ), opts).games[0];
  assert.strictEqual(tag(g.pgn, 'SolverColor'), 'white');
  const q = quizAus(g.pgn);
  assert.strictEqual(q.kind, 'choice');
  assert.match(q.question, /Which capture/);
  const richtig = q.options.filter((o) => o.correct);
  assert.deepStrictEqual(richtig.map((o) => o.text), ['Rxc5, capturing with the rook.']);
  assert.strictEqual(richtig[0].move, 'c1c5');
  assert.deepStrictEqual(richtig[0].shapes.filter((s) => s.d).map((s) => s.o + s.d + s.b), ['c5d5green', 'e3e8green']);
  assert.ok(richtig[0].shapes.some((s) => s.o === 'd5' && !s.d && s.b === 'red'));
  assert.deepStrictEqual(q.options.filter((o) => !o.correct).map((o) => o.text).sort(), ['Rab1, attacking the queen first.', 'dxc5, creating a passed pawn.']);
  assert.match(q.options.find((o) => o.text.startsWith('dxc5')).feedback, /passed pawn/);
});

test('VANILLA_QUIZ → Auswahlfrage mit Textantworten; Frage-Pfeile', () => {
  const g = L2.legacyLessonToGames(JSON.stringify(LES.VANILLA_QUIZ), opts).games[0];
  const q = quizAus(g.pgn);
  assert.strictEqual(q.kind, 'choice');
  assert.deepStrictEqual(q.options.map((o) => [o.text, o.correct]), [["It doesn't.", true], ['It does win a piece!', false]]);
  assert.ok(q.options.every((o) => o.move === undefined));
  assert.deepStrictEqual(q.shapes.map((s) => s.o + (s.d || '') + s.b), ['c7c6red', 'd5e7green', 'c6green']);
  assert.match(q.question, /\n\nLet's calculate/);   // Absätze bleiben
});

test('SPOTTER_QUIZ → Felder anklicken; MOVE_QUIZ bleibt Zugaufgabe ohne Quiz-Kopfzeile', () => {
  const s = quizAus(L2.legacyLessonToGames(JSON.stringify(LES.SPOTTER_QUIZ), opts).games[0].pgn);
  assert.strictEqual(s.kind, 'squares');
  assert.deepStrictEqual(s.squares, ['d4', 'd2', 'g1', 'h2']);
  assert.match(s.feedbackCorrect, /Awesome/);
  assert.match(s.feedbackWrong, /safe square/);
  const m = L2.legacyLessonToGames(JSON.stringify(LES.MOVE_QUIZ), opts).games[0].pgn;
  assert.strictEqual(tag(m, 'RookHubQuiz'), null);
  assert.strictEqual(tag(m, 'SolverColor'), 'black');
});

test('Base64 der Quiz-Kopfzeile ist UTF-8 (Umlaute, Gedankenstrich)', () => {
  const les = JSON.parse(JSON.stringify(LES.VANILLA_QUIZ));
  les.quiz.question = 'Läuft — ja? ♞';
  const q = quizAus(L2.legacyLessonToGames(JSON.stringify(les), opts).games[0].pgn);
  assert.strictEqual(q.question, 'Läuft — ja? ♞');
});

test('Format 2: Drill-Linien fallen nicht weg, weil die Study dieselben Züge zeigt; alte Lektionen gelten als nicht geholt', () => {
  const kopf = (id, typ, fmt) => '[Event "K"]\n[ChesslyLessonId "' + id + '"]\n[ChesslyLessonType "' + typ + '"]' + (fmt ? '\n[ChesslyFormat "2"]' : '');
  const study = kopf('s1', 'Study', true) + '\n\n{[%info]} 1. e4 e5 2. Nf3 *';
  const drill = kopf('d1', 'Drill', true) + '\n[SolverColor "black"]\n\n1. e4 e5 *';
  const m = Ly.mergeCoursePgn('', [{ lessonId: 's1', games: [{ pgn: study }] }, { lessonId: 'd1', games: [{ pgn: drill }] }], ['s1', 'd1']);
  assert.strictEqual(m.games, 2);
  // altes Format: wie bisher zusammengefasst
  const alt = Ly.mergeCoursePgn('', [{ lessonId: 's1', games: [{ pgn: kopf('s1', 'Study') + '\n\n1. e4 e5 2. Nf3 *' }] }, { lessonId: 'd1', games: [{ pgn: kopf('d1', 'Drill') + '\n\n1. e4 e5 *' }] }], ['s1', 'd1']);
  assert.strictEqual(alt.games, 1);
  const ids = L2.legacyLessonIdsInPgn(alt.pgn + '\n\n' + kopf('q1', 'Quiz', true) + '\n\n*\n');
  assert.deepStrictEqual([...ids], ['q1']);
});
