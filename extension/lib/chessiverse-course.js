// chessiverse.com: Kurs-Id aus der Adresse, Klartext-PGN aus dem Website-Speicher, Zugbaum des Explorer-Endpunkts → PGN.
// Reine Helfer (Node-getestet, test/chessiverse-course.test.js); das Content-Script chessiverse-activity.js liest die
// Daten und schickt das PGN an RookHub (POST /api/extension/course-import).
//
// Woher die Daten kommen (Mitschnitt 19.12.2026):
// - Die Seite entschlüsselt den Kursinhalt selbst und legt ihn in der IndexedDB `chessiverse-course-content`
//   (Store `content`, keyPath `key`) ab: `chapter:<uid>:<packId>:<n>` trägt in `data` das VOLLSTÄNDIGE PGN eines
//   Kapitels mit Kommentaren und Varianten, `bootstrap:reader:…` in `data.manifest` die Kapitelliste und die
//   `packId` des aktuellen Stands; jeder Eintrag nennt in `courseKeys` [UUID, shortName] seines Kurses. Befüllt wird
//   sie erst, wenn der Nutzer den Kurs einmal im Lesemodus („Study") geöffnet hat.
// - Sonst: GET /users/<uid>/courses/<UUID>/explorer?library=main liefert den Zugbaum im Klartext — `positions[]`
//   (FEN ohne Zugzähler), `uciMoves[]`, `nodes[]` = [Elternknoten, Stellung, Zug, ?, Kapitel] (Eltern stehen immer
//   VOR ihren Kindern, das erste Kind ist die Hauptlinie), `games[]` = Kapitel mit `title` und `rootFen`. Ohne
//   Kommentare.
// - Den verschleierten `content`-Endpunkt entschlüsselt RepCheck bewusst NICHT.

(function (root) {
  'use strict';

  const COURSE_PATH_RE = /^\/courses\/([A-Za-z0-9][A-Za-z0-9_-]{0,99})(?:\/|$)/;
  const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

  /** shortName des Kurses aus dem Pfad (`/courses/waywardcounter/study` → `waywardcounter`), sonst null. */
  function courseFromPath(pathname) {
    const m = COURSE_PATH_RE.exec(String(pathname || ''));
    return m ? m[1] : null;
  }

  function chapterIndex(key) {
    const m = /:(\d+)$/.exec(String(key || ''));
    return m ? Number(m[1]) : 0;
  }

  // Versionsangabe des Bootstrap-Eintrags (manifest.sourceVersion, z. B. "9") — der neueste Stand gewinnt.
  function bootstrapRank(e) {
    const m = (e && e.data && e.data.manifest) || {};
    const v = Number(m.sourceVersion);
    return Number.isFinite(v) ? v : -1;
  }

  /**
   * Kapitel eines Kurses aus den Einträgen der IndexedDB `chessiverse-course-content`. Liefert
   * `{ chapters: string[], courseUuid, titles: string[] }` in Kapitel-Reihenfolge oder null, wenn nichts da ist.
   * Gehören mehrere Stände (packId) zum Kurs, zählt der des neuesten Bootstrap-Eintrags; ohne Bootstrap der Stand mit
   * den meisten Kapiteln.
   */
  function pickChapters(entries, shortName) {
    if (!Array.isArray(entries) || !shortName) return null;
    const ofCourse = entries.filter((e) => e && typeof e.key === 'string'
      && Array.isArray(e.courseKeys) && e.courseKeys.includes(shortName));
    const chapters = ofCourse.filter((e) => e.key.startsWith('chapter:') && typeof e.data === 'string' && e.data.trim());
    if (!chapters.length) return null;
    const boot = ofCourse.filter((e) => e.key.startsWith('bootstrap:') && e.data && e.data.manifest)
      .sort((a, b) => bootstrapRank(b) - bootstrapRank(a))[0] || null;
    const packOf = (e) => e.packId || String(e.key).split(':')[2] || '';
    let pack = boot ? (boot.data.manifest.packId || boot.packId) : null;
    if (!pack || !chapters.some((e) => packOf(e) === pack)) {
      const count = new Map();
      for (const e of chapters) count.set(packOf(e), (count.get(packOf(e)) || 0) + 1);
      pack = [...count.entries()].sort((a, b) => b[1] - a[1])[0][0];
    }
    const own = chapters.filter((e) => packOf(e) === pack).sort((a, b) => chapterIndex(a.key) - chapterIndex(b.key));
    const uuid = (boot && boot.data.manifest.courseId)
      || (own[0].courseKeys || []).find((k) => /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(k)) || null;
    const titles = boot && Array.isArray(boot.data.manifest.chapters)
      ? boot.data.manifest.chapters.map((c) => (c && c.title) || '') : [];
    return { chapters: own.map((e) => normalizeChapterPgn(e.data)), courseUuid: uuid, titles };
  }

  /** Kopfzeilen der Seite tragen ein Leerzeichen vorn (` [Date "…"]`) — fürs PGN gerade ziehen. */
  function normalizeChapterPgn(text) {
    return String(text || '').replace(/\r\n?/g, '\n').replace(/^[ \t]+(\[[A-Za-z][A-Za-z0-9_]*\s+")/gm, '$1').trim();
  }

  /** Kapitel zu einer PGN-Datei (eine Partie je Kapitel). */
  function joinChapters(chapters) {
    return chapters.map((c) => String(c).trim()).filter(Boolean).join('\n\n') + '\n';
  }

  function headerValue(v) { return String(v == null ? '' : v).replace(/[\\"]/g, (c) => '\\' + c).replace(/[\r\n]+/g, ' '); }

  /** Wert einer Kopfzeile aus einem PGN-Text (erste Partie), sonst ''. */
  function pgnHeader(pgn, name) {
    const m = new RegExp('^\\s*\\[' + name + '\\s+"((?:[^"\\\\]|\\\\.)*)"\\]', 'm').exec(String(pgn || ''));
    return m ? m[1].replace(/\\(.)/g, '$1') : '';
  }

  function fullFen(fen) {
    const f = String(fen || '').trim();
    if (!f) return START_FEN;
    const teile = f.split(/\s+/);
    while (teile.length < 4) teile.push('-');
    if (teile.length === 4) teile.push('0', '1');
    else if (teile.length === 5) teile.push('1');
    return teile.slice(0, 6).join(' ');
  }

  // Ein UCI-Zug auf dem Brett; Rochade als König-auf-Turm (e1h1) wird zur üblichen Form (e1g1).
  function playUci(board, uci) {
    const m = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/.exec(String(uci || ''));
    if (!m) return null;
    const versuch = (from, to) => { try { return board.move({ from, to, promotion: m[3] || 'q' }); } catch (e) { return null; } };
    let zug = versuch(m[1], m[2]);
    if (!zug && m[1][0] === 'e' && (m[2][0] === 'h' || m[2][0] === 'a') && m[1][1] === m[2][1]) {
      zug = versuch(m[1], (m[2][0] === 'h' ? 'g' : 'c') + m[1][1]);
    }
    return zug;
  }

  /**
   * Explorer-Antwort (`data` des Endpunkts) → PGN, eine Partie je Kapitel, Varianten in Klammern. chess.js wird
   * hereingereicht (Content-Script: globales `Chess`, Test: das Modul). Ein Zug, der nicht spielbar ist, beendet nur
   * seinen Zweig (`skipped` zählt die Knoten, die dadurch fehlen). Liefert `{ pgn, games, moves, skipped }`.
   */
  function explorerToPgn(data, ChessCtor, opts) {
    const o = opts || {};
    const nodes = (data && Array.isArray(data.nodes)) ? data.nodes : [];
    const uci = (data && Array.isArray(data.uciMoves)) ? data.uciMoves : [];
    const games = (data && Array.isArray(data.games)) ? data.games : [];
    if (typeof ChessCtor !== 'function' || !nodes.length) return { pgn: '', games: 0, moves: 0, skipped: 0 };
    const kinder = nodes.map(() => []);
    const wurzeln = [];
    nodes.forEach((n, i) => {
      const p = Array.isArray(n) ? n[0] : -1;
      if (p >= 0 && p < i) kinder[p].push(i); else wurzeln.push(i);
    });
    let moves = 0, skipped = 0;
    const zaehle = (i) => { let n = 1; for (const k of kinder[i]) n += zaehle(k); return n; };

    // Text der Züge ab den Kindern von `knoten` auf `board` (Stellung von `knoten`).
    function linie(board, knoten, ersterZug) {
      const out = [];
      let aktuell = knoten, brett = board, nummerZeigen = ersterZug;
      for (;;) {
        const ks = kinder[aktuell];
        if (!ks.length) break;
        const fenVorher = brett.fen();
        const nummer = Number(fenVorher.split(' ')[5]) || 1;
        const weiss = fenVorher.split(' ')[1] === 'w';
        const haupt = ks[0];
        const zug = playUci(brett, uci[nodes[haupt][2]]);
        if (!zug) { skipped += zaehle(haupt); for (const k of ks.slice(1)) skipped += zaehle(k); break; }
        moves++;
        out.push((weiss ? nummer + '. ' : (nummerZeigen ? nummer + '... ' : '')) + zug.san);
        nummerZeigen = false;
        for (const neben of ks.slice(1)) {
          const b2 = new ChessCtor(fenVorher);
          const z2 = playUci(b2, uci[nodes[neben][2]]);
          if (!z2) { skipped += zaehle(neben); continue; }
          moves++;
          const rest = linie(b2, neben, false);
          out.push('(' + (weiss ? nummer + '. ' : nummer + '... ') + z2.san + (rest ? ' ' + rest : '') + ')');
          nummerZeigen = true;
        }
        aktuell = haupt;
      }
      return out.join(' ');
    }

    const teile = [];
    for (const w of wurzeln) {
      const gi = Array.isArray(nodes[w]) ? nodes[w][4] : 0;
      const g = games[gi] || {};
      const fen = fullFen(g.rootFen || (data.positions || [])[nodes[w][1]]);
      let board;
      try { board = new ChessCtor(fen); } catch (e) { board = null; }
      if (!board) { skipped += zaehle(w); continue; }
      const kopf = [
        ['Event', g.title || o.courseName || 'Chapter ' + (gi + 1)],
        ['Site', o.site || ''],
        ['Result', '*'],
        ['Annotator', o.annotator || ''],
      ].filter(([, v]) => v);
      if (fen !== START_FEN) kopf.push(['SetUp', '1'], ['FEN', fen]);
      const zuege = linie(board, w, fen.split(' ')[1] === 'b');
      teile.push(kopf.map(([k, v]) => '[' + k + ' "' + headerValue(v) + '"]').join('\n') + '\n\n' + (zuege ? zuege + ' ' : '') + '*');
    }
    return { pgn: teile.length ? teile.join('\n\n') + '\n' : '', games: teile.length, moves, skipped };
  }

  const api = { courseFromPath, pickChapters, normalizeChapterPgn, joinChapters, pgnHeader, explorerToPgn, fullFen, playUci, START_FEN };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RepCheckChessiverse = api;
})(typeof self !== 'undefined' ? self : this);
