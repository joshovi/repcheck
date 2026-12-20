'use strict';

// Große Kurse in Teilen (v1.84.0, lib/rookhub-client.js courseImport). Anlass 19.12.2026: ein chessiverse-Kurs > 15 MB bekam als EINE
// Anfrage eine HTML-413 von nginx („invalid json“), langsame Uploads rissen nach 30 s ab. Jetzt: Hash-Vorabprüfung, Teile ≤ 3 MB
// (als JSON), exakt wieder zusammensetzbar, ältere RookHub erkannt, 413 mit eigener Meldung.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const Rookhub = require('../extension/lib/rookhub-client.js');

const t = (k, p) => k + (p ? ' ' + JSON.stringify(p) : '');

function bigPgn(minBytes) {
  let s = '';
  const komm = 'x'.repeat(3000) + ' Läufer ♗ "Zitat" \\ 😀 ';
  for (let i = 1; Buffer.byteLength(s) < minBytes; i++) {
    s += '[Event "Big: Line ' + i + '"]\n[Round "' + i + '"]\n[Result "*"]\n\n{ ' + komm + ' } 1. e4 e5 2. Nf3 Nc6 *\n\n';
  }
  return s;
}

test('splitCoursePgn: Teile passen als JSON, schneiden an Partiegrenzen und ergeben zusammen exakt das PGN', () => {
  const pgn = bigPgn(400 * 1024);
  const max = 50 * 1024;
  const teile = Rookhub.splitCoursePgn(pgn, max);
  assert.ok(teile.length > 5);
  assert.strictEqual(teile.join(''), pgn);
  for (const p of teile) {
    assert.ok(Buffer.byteLength(JSON.stringify(p)) - 2 <= max, 'Teil zu groß');
    assert.ok(p.startsWith('[Event '), 'Teil beginnt nicht an einer Partiegrenze');
  }
});

test('splitCoursePgn: eine Riesenpartie wird hart geteilt, ohne ein Ersatzzeichenpaar zu zerreißen', () => {
  const pgn = '[Event "X"]\n\n{ ' + '😀a'.repeat(30000) + ' } 1. e4 *\n';
  const teile = Rookhub.splitCoursePgn(pgn, 4096);
  assert.ok(teile.length > 10);
  assert.strictEqual(teile.join(''), pgn);
  for (const p of teile) {
    assert.ok(Buffer.byteLength(JSON.stringify(p)) - 2 <= 4096);
    const c = p.charCodeAt(p.length - 1);
    assert.ok(!(c >= 0xd800 && c <= 0xdbff), 'endet mit halbem Ersatzzeichenpaar');
  }
});

test('utf8Length zählt wie Buffer.byteLength', () => {
  for (const s of ['', 'abc', 'Läufer', '♗♘', '😀x😀', bigPgn(10000)]) assert.strictEqual(Rookhub.utf8Length(s), Buffer.byteLength(s));
});

test('courseImport: kleiner Kurs = EINE Anfrage wie bisher', async () => {
  const calls = [];
  const req = async (p, o) => { calls.push({ p, o }); return { created: true }; };
  const body = { source: 'chessiverse', courseId: 'k', courseName: 'K', pgn: '[Event "a"]\n\n1. e4 *\n' };
  const r = await Rookhub.courseImport(req, body, t);
  assert.deepStrictEqual(r, { created: true });
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].o.method, 'POST');
  assert.strictEqual(calls[0].o.body.pgn, body.pgn);
});

test('courseImport: großer Kurs in Teilen — pgn leer, pgnPart je Teil, gleiche uploadId, letzter liefert das Ergebnis', async () => {
  const pgn = bigPgn(13 * 1024 * 1024);
  const posts = [];
  const fortschritt = [];
  const req = async (p, o) => {
    if (o.method === 'GET') { assert.match(p, /meta=true/); return { found: false, games: 0 }; }
    posts.push(o.body);
    const b = o.body;
    assert.ok(Buffer.byteLength(JSON.stringify(b)) <= Rookhub.COURSE_PART_BYTES, 'Anfrage über 3 MB');
    return b.part < b.parts - 1 ? { pending: true, received: b.part + 1, parts: b.parts } : { created: true, repertoireId: 7, received: b.parts, parts: b.parts };
  };
  const r = await Rookhub.courseImport(req, { source: 'chessiverse', courseId: 'big', courseName: 'Big', pgn }, t,
    { onProgress: (x) => fortschritt.push(x) });
  assert.strictEqual(r.repertoireId, 7);
  assert.ok(posts.length >= 5);
  assert.strictEqual(new Set(posts.map((b) => b.uploadId)).size, 1);
  assert.match(posts[0].uploadId, /^[A-Za-z0-9][A-Za-z0-9_-]{7,63}$/);
  assert.ok(posts.every((b) => b.pgn === '' && b.parts === posts.length));
  assert.deepStrictEqual(posts.map((b) => b.part), posts.map((_, i) => i));
  assert.strictEqual(posts.map((b) => b.pgnPart).join(''), pgn);
  assert.deepStrictEqual(fortschritt[fortschritt.length - 1], { part: posts.length, parts: posts.length });
});

test('courseImport: gleicher Hash wie gespeichert → nichts senden, unchanged', async () => {
  const pgn = bigPgn(200 * 1024);
  const hash = crypto.createHash('sha256').update(pgn, 'utf8').digest('hex');
  let posts = 0;
  const req = async (p, o) => {
    if (o.method === 'GET') return { found: true, target: 'repertoire', repertoireId: 3, name: 'Big', hash, games: 50 };
    posts++; return {};
  };
  const r = await Rookhub.courseImport(req, { source: 'chessiverse', courseId: 'big', pgn }, t, { partBytes: 64 * 1024 });
  assert.strictEqual(posts, 0);
  assert.strictEqual(r.unchanged, true);
  assert.strictEqual(r.repertoireId, 3);
});

test('courseImport: anderer Hash oder anderes Ziel → wird gesendet', async () => {
  const pgn = bigPgn(200 * 1024);
  let posts = 0;
  const req = async (p, o) => {
    if (o.method === 'GET') return { found: true, target: 'course', courseId: 9, hash: crypto.createHash('sha256').update(pgn).digest('hex') };
    posts++; const b = o.body; return b.part < b.parts - 1 ? { pending: true } : { created: false };
  };
  await Rookhub.courseImport(req, { source: 'chessly', courseId: 'x', pgn }, t, { partBytes: 64 * 1024 });
  assert.ok(posts > 1, 'Ziel repertoire ≠ gespeichertes course: muss senden');
});

test('courseImport: ältere RookHub lehnt den ersten Teil mit „valid PGN“ ab → rookhubTooOld, kein weiterer Teil', async () => {
  let posts = 0;
  const req = async (p, o) => {
    if (o.method === 'GET') return { found: false };
    posts++;
    throw Object.assign(new Error('The content does not look like a valid PGN.'), { status: 400 });
  };
  await assert.rejects(Rookhub.courseImport(req, { source: 'chessiverse', courseId: 'x', pgn: bigPgn(200 * 1024) }, t, { partBytes: 64 * 1024 }),
    (e) => e.rookhubTooOld === true);
  assert.strictEqual(posts, 1);
});

test('courseImport: abgerissener Teil wird wiederholt (Server überschreibt), HTTP-Fehler nicht', async () => {
  const alt = Rookhub.PART_RETRY_MS.slice();
  Rookhub.PART_RETRY_MS.fill(0);
  try {
    let n = 0;
    const req = async (p, o) => {
      if (o.method === 'GET') return { found: false };
      n++;
      if (n === 2) throw new Error('The message port closed before a response was received.');
      const b = o.body; return b.part < b.parts - 1 ? { pending: true } : { created: true };
    };
    const r = await Rookhub.courseImport(req, { source: 'chessiverse', courseId: 'x', pgn: bigPgn(200 * 1024) }, t, { partBytes: 64 * 1024 });
    assert.strictEqual(r.created, true);

    let m = 0;
    const req2 = async (p, o) => {
      if (o.method === 'GET') return { found: false };
      m++; throw Object.assign(new Error('Too many unfinished course uploads'), { status: 400 });
    };
    await assert.rejects(Rookhub.courseImport(req2, { source: 'chessiverse', courseId: 'x', pgn: bigPgn(200 * 1024) }, t, { partBytes: 64 * 1024 }));
    assert.strictEqual(m, 1);
  } finally { alt.forEach((v, i) => { Rookhub.PART_RETRY_MS[i] = v; }); }
});

test('responseError: 413 (nginx-HTML → „invalid json“) wird zur verständlichen Meldung', () => {
  const e = Rookhub.responseError({ ok: false, status: 413, error: 'invalid json' }, t);
  assert.strictEqual(e.message, 'err.courseTooLarge');
  assert.strictEqual(e.courseTooLarge, true);
});

test('alle Kurs-Importe gehen über courseImport', () => {
  for (const f of ['chessiverse-activity.js', 'chesscom-course-activity.js', 'chessly-activity.js', 'chessly2-activity.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'extension', f), 'utf8');
    assert.match(src, /Rookhub\.courseImport\(/, f);
  }
});
