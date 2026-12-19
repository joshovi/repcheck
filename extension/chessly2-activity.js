// Content-Script (ISOLIERTE Welt) auf chessly.com (Chessly 2.0, mit Abo, v1.81.0): Kurse nach RookHub — derselbe Weg wie
// old.chessly.com (chessly-activity.js), dieselbe RookHub-Quelle 'chessly'. Keine eigene Leiste auf der Seite; das Popup
// (popup-chessly.js) fragt den Zustand per {type:'rc-chessly2', action:'state'|'crawl'|'crawlAll'|'stop'|'importCaptured'} ab
// ('crawlAll' mit resume: true setzt einen abgebrochenen Lauf fort, v1.81.1).
//
// Drei Wege:
//   - „Mitschnitt importieren": die Studies, die die Seite beim Durchklicken selbst geladen hat (chessly2-capture.js in der
//     MAIN-World reicht moves/comments/tree herüber) — kein einziger zusätzlicher Abruf bei Chessly.
//   - „Kurs holen": Zugang (Abo?) → Kursstruktur (/tree) → je fehlender Study moves + comments, mit denselben Schutzregeln wie
//     bei Chessable/chess.com/old.chessly (runCrawl aus lib/chesscom-course.js): zufällige Pause vor JEDEM Abruf (crawlDelay),
//     Backoff 6/12/24/30 s bei 429/5xx, Abbruch bei jeder unerwarteten Antwort samt Meldung an RookHub und Hinweis
//     (rcChesslyCrawlAlert), nur fehlende Studies (der Stand in RookHub wird vorher gelesen), unterwegs sichern, Stopp-Knopf.
//   - „Alle Kurse holen": dasselbe nacheinander für jeden Kurs des Kursverzeichnisses (/openings/courses); Kurse, die schon
//     vollständig in RookHub liegen, kosten nur den /tree-Abruf.
// Angemeldet wird nur mit dem Session-Cookie der Seite (credentials: 'include'), Ziel nur cag.chessly.com/beta. NUR GET: nie
// /progress/… (Drill-/Video-/Review-Fortschritt), nie tiles/<id>/claim; kein Klick auf der Seite (auch nicht aufs Cookie-Banner).
(function () {
  'use strict';

  if (window.__repcheckChessly2) return;
  window.__repcheckChessly2 = true;

  const L2 = self.RepCheckChessly2;
  const Cc = self.RepCheckChesscomCourse;
  const Crawl = self.RepCheckCrawl;
  const ALERT_KEY = 'rcChesslyCrawlAlert';
  const ALERT_ID = 'repcheck-chessly-crawl-alert';
  const DISCORD_URL = 'https://discord.gg/wczc4BJtMf';
  const MAX_CAPTURED = 1000;

  let rcLang = 'en';
  function t(key, params) {
    const i18n = self.RepCheckI18n;
    if (!i18n || typeof i18n.translate !== 'function') return key;
    return i18n.translate(rcLang, key, params);
  }
  try {
    chrome.storage.local.get(['rcLang'], (r) => {
      const i18n = self.RepCheckI18n;
      rcLang = (i18n && typeof i18n.resolveLang === 'function') ? i18n.resolveLang(r && r.rcLang, navigator.languages) : 'en';
    });
  } catch (e) { /* bleibt en */ }

  const Rookhub = self.RepCheckRookhub ? self.RepCheckRookhub.create({ t, chrome: typeof chrome !== 'undefined' ? chrome : undefined, auth: 'import' }) : null;

  // Pause zwischen zwei Abrufen: dieselbe Einstellung wie bei Chessable (nur nach oben verstellbar), live nachgeführt.
  let crawlDelay = Crawl ? Crawl.normalizeCrawlDelay(null) : { minMs: 2500, maxMs: 3500 };
  try {
    chrome.storage.local.get('crawlDelay', (r) => { if (Crawl) crawlDelay = Crawl.normalizeCrawlDelay(r && r.crawlDelay); });
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area === 'local' && ch.crawlDelay && Crawl) crawlDelay = Crawl.normalizeCrawlDelay(ch.crawlDelay.newValue);
    });
  } catch (e) { /* Standard */ }
  function pauseMs() { return Crawl ? Crawl.pickCrawlDelayMs(crawlDelay) : 2500 + Math.floor(Math.random() * 1001); }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const S = {
    busy: false, stop: false, status: '', ok: null, progress: '', mode: null,
    subscribed: null,       // Abo laut /users/current/access (mitgeschnitten oder eigener Abruf)
    catalog: null,          // [{ id, name }] aus dem Kursverzeichnis
    names: new Map(),       // Kurs-Id → Name
    trees: new Map(),       // Kurs-Id → parseTree
    captured: new Map(),    // Study-Id → { moves?, comments? } (Texte aus dem Mitschnitt)
    abrufe: 0,              // echte Abrufe bei Chessly im laufenden Lauf (vor jedem außer dem ersten: Pause)
  };

  function currentCourseId() { return L2 ? L2.courseFromPath(location.pathname) : null; }

  function merkeKatalog(list) {
    if (!list) return;
    S.catalog = list;
    for (const c of list) if (c.name) S.names.set(c.id, c.name);
  }

  function capturedStudy(id) {
    const c = S.captured.get(id);
    return c && c.moves != null && c.comments != null ? c : null;
  }

  // ---- Mitschnitt aus der MAIN-World ----
  window.addEventListener('message', (e) => {
    if (e.source !== window || e.origin !== location.origin) return;
    const d = e.data;
    if (!d || d.__repcheck !== 'chessly2-capture' || typeof d.body !== 'string' || !L2 || !Cc) return;
    const art = L2.classifyUrl(d.url);
    if (!art) return;
    if (L2.checkResponse(art.kind, d.body, 200, Cc, Crawl)) return;
    if (art.kind === 'access') S.subscribed = L2.parseAccess(d.body);
    else if (art.kind === 'catalog') merkeKatalog(L2.parseCatalog(d.body));
    else if (art.kind === 'course') { const m = L2.parseCourseMeta(d.body); if (m && m.name) S.names.set(m.id, m.name); }
    else if (art.kind === 'tree') { const tr = L2.parseTree(d.body); if (tr) S.trees.set(art.courseId, tr); }
    else if (art.kind === 'moves' || art.kind === 'comments') {
      const alt = S.captured.get(art.studyId) || {};
      S.captured.delete(art.studyId);
      S.captured.set(art.studyId, Object.assign(alt, { [art.kind]: d.body }));
      while (S.captured.size > MAX_CAPTURED) S.captured.delete(S.captured.keys().next().value);
    }
  });

  // ---- Abrufe bei Chessly (nur GET, nur mit dem Cookie der Seite, vor jedem außer dem ersten eine Pause) ----
  const pageFetch = (typeof content !== 'undefined' && content && typeof content.fetch === 'function') ? content.fetch.bind(content) : fetch;

  async function holen(url) {
    if (S.abrufe++ > 0) await sleep(pauseMs());
    const res = await pageFetch(url, { method: 'GET', credentials: 'include', headers: { accept: 'application/json' } });
    let text = '';
    try { text = await res.text(); } catch (e) { text = ''; }
    return { status: res.status, text, retryAfter: res.headers.get('retry-after'), cfMitigated: res.headers.get('cf-mitigated') };
  }

  // Ein einzelner Strukturabruf (Zugang, Verzeichnis, Kurs, /tree) mit Backoff bei 429/5xx und Prüfung.
  async function holenGeprueft(kind, url) {
    let r = null;
    for (let attempt = 1; attempt <= Cc.MAX_ATTEMPTS; attempt++) {
      if (S.stop) return { stopped: true };
      r = await holen(url);
      if (!Cc.RETRYABLE.includes(Number(r.status)) || attempt === Cc.MAX_ATTEMPTS || Cc.looksLikeChallenge(r.text, r.cfMitigated)) break;
      const ra = Cc.retryAfterMs(r.retryAfter);
      const wait = (ra != null ? ra : Math.min(30000, 3000 * Math.pow(2, attempt))) + Math.floor(Math.random() * 400);
      S.status = t('clImport.throttled', { status: r.status, seconds: Math.round(wait / 1000), attempt, max: Cc.MAX_ATTEMPTS - 1 });
      await sleep(wait);
    }
    const bad = L2.checkResponse(kind, r.text, r.status, Cc, Crawl, r.cfMitigated);
    if (bad) {
      if (bad.reason === 'auth') return { auth: true };
      return { unexpected: Object.assign({ endpoint: L2.ENDPOINTS[kind], variationId: null }, bad) };
    }
    return { text: r.text };
  }

  async function ladeZugang() {
    if (S.subscribed != null) return {};
    const r = await holenGeprueft('access', L2.accessUrl());
    if (r.text) S.subscribed = L2.parseAccess(r.text);
    return r;
  }

  async function ladeKatalog() {
    if (S.catalog) return {};
    const r = await holenGeprueft('catalog', L2.catalogUrl());
    if (r.text) merkeKatalog(L2.parseCatalog(r.text));
    return r;
  }

  async function ladeBaum(cid) {
    const r = await holenGeprueft('tree', L2.treeUrl(cid));
    if (r.text) S.trees.set(cid, L2.parseTree(r.text));
    return r;
  }

  async function ladeName(cid) {
    if (S.names.has(cid)) return {};
    const r = await holenGeprueft('course', L2.courseUrl(cid));
    if (r.text) { const m = L2.parseCourseMeta(r.text); if (m && m.name) S.names.set(cid, m.name); }
    return r;
  }

  // ---- RookHub ----
  async function gespeichertesPgn(cid) {
    const r = await Rookhub.request('/api/extension/course-import?source=chessly&courseId=' + encodeURIComponent(cid), { method: 'GET' });
    return r && r.found && typeof r.pgn === 'string' ? r.pgn : '';
  }

  function kursName(cid) { return S.names.get(cid) || cid; }

  function zuPartien(text, study, cid) {
    let j = null;
    try { j = typeof text === 'string' ? JSON.parse(text) : text; } catch (e) { j = null; }
    if (!j) return null;
    const res = L2.studyToGames(j.moves, j.comments, {
      studyId: study.id, studyName: study.name, chapterName: study.chapterName, courseName: kursName(cid), courseId: cid,
      pos: study.pos, model: study.model, Chess: typeof Chess !== 'undefined' ? Chess : undefined,
    });
    return res && res.games.length ? res : null;
  }

  async function nachRookhub(cid, tree, basePgn, fresh) {
    const order = tree.studies.filter((s) => s.fetchable).map((s) => s.id);
    const merged = L2.mergeCoursePgn(basePgn, fresh.map((f) => ({ lessonId: f.lessonId, games: f.games })), order);
    return Rookhub.request('/api/extension/course-import', {
      method: 'POST', body: { source: 'chessly', courseId: cid, courseName: kursName(cid), kind: L2.kindOf(kursName(cid)), pgn: merged.pgn },
    });
  }

  // ---- Unerwartete Antwort: Hinweis, Karte, Meldung ----
  function chesslyDetail(u) {
    const was = u.message || (u.reason === 'json' ? 'no JSON' : u.reason === 'shape' ? 'unexpected format' : u.reason === 'challenge' ? 'security check' : '');
    return u.endpoint + (u.variationId ? ' ' + u.variationId.slice(0, 8) : '') + (u.status !== 200 ? ' · HTTP ' + u.status : '') + (was ? ' · ' + was : '');
  }

  function chesslyKarte(h) {
    try {
      let card = document.getElementById(ALERT_ID);
      if (!card) {
        card = document.createElement('div');
        card.id = ALERT_ID;
        card.setAttribute('role', 'alert');
        card.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:2147483646;max-width:360px;padding:10px 12px;'
          + 'background:#fff8e1;color:#5d4200;border-left:4px solid #e0a800;border-radius:6px;font:13px/1.4 system-ui,sans-serif;'
          + 'box-shadow:0 2px 10px rgba(0,0,0,.3);';
        document.body.appendChild(card);
      }
      const teile = [];
      const b = document.createElement('b'); b.textContent = t('clImport.alert.title'); teile.push(b);
      const absatz = (text) => { const d = document.createElement('div'); d.style.marginTop = '4px'; d.textContent = text; teile.push(d); };
      absatz(t('clImport.alert.body'));
      if (h.banned) absatz(t('clImport.alert.banned') + (h.adminNotified ? ' ' + t('import.unexpected.adminsNotified') : ''));
      if (h.saved) absatz(t('clImport2.alert.saved', { count: h.saved }));
      absatz(h.detail);
      const zeile = document.createElement('div');
      zeile.style.cssText = 'display:flex;gap:12px;justify-content:flex-end;margin-top:6px;';
      const a = document.createElement('a'); a.href = DISCORD_URL; a.target = '_blank'; a.rel = 'noopener'; a.textContent = t('import.unexpected.discord');
      const x = document.createElement('button'); x.type = 'button'; x.textContent = t('import.unexpected.dismiss');
      x.addEventListener('click', () => card.remove());
      zeile.append(a, x); teile.push(zeile);
      card.replaceChildren(...teile);
    } catch (e) { /* ohne Karte bleibt der Popup-Hinweis */ }
  }

  async function chesslyMelden(cid, name, u, saved) {
    const hinweis = {
      at: Date.now(), courseId: cid, courseName: name || null, detail: chesslyDetail(u),
      banned: !!u.banned, message: u.message || null, saved: saved || 0, adminNotified: false,
    };
    const merken = () => { try { chrome.storage.local.set({ [ALERT_KEY]: hinweis }); } catch (e) { /* egal */ } };
    S.ok = false;
    S.status = t('clImport.unexpected.status', { detail: hinweis.detail });
    merken();
    chesslyKarte(hinweis);
    let version = null;
    try { version = chrome.runtime.getManifest().version; } catch (e) { /* ohne */ }
    try {
      const res = await Rookhub.request('/api/extension/course-import/unexpected-response', {
        method: 'POST',
        body: {
          source: 'chessly', courseId: cid || null, courseName: name ? String(name).slice(0, 300) : null,
          endpoint: u.endpoint, variationId: u.variationId || null, status: u.status, reason: u.reason,
          message: u.message, snippet: u.snippet, extensionVersion: version,
        },
      });
      if (res) {
        hinweis.banned = hinweis.banned || !!res.banned;
        hinweis.adminNotified = !!res.adminNotified;
        merken();
        if (document.getElementById(ALERT_ID)) chesslyKarte(hinweis);
      }
    } catch (e) { /* Meldung best effort */ }
  }

  function fertigText(r, name, n) {
    const p = { name: (r && r.name) || name, count: n };
    if (r && r.created) return t('clImport2.doneCreated', p);
    if (r && r.unchanged) return t('clImport.doneUnchanged', p);
    return t('clImport2.doneUpdated', p);
  }

  // Ergebnis: { done, saved, result, upToDate, empty } | { unexpected, saved } | { auth } | { stopped, saved } | { error }
  async function einenKurs(cid, vorspann) {
    const basePgn = await gespeichertesPgn(cid);
    let tree = S.trees.get(cid);
    if (!tree) {
      const b = await ladeBaum(cid);
      if (b.stopped) return { stopped: true, saved: 0 };
      if (b.auth || b.unexpected) return b;
      tree = S.trees.get(cid);
    }
    if (!S.names.has(cid)) {
      const n = await ladeName(cid);
      if (n.stopped) return { stopped: true, saved: 0 };
      if (n.auth || n.unexpected) return n;
    }
    const skip = L2.lessonIdsInPgn(basePgn);
    const studies = tree.studies.filter((s) => s.fetchable);
    const todo = studies.filter((s) => !skip.has(s.id));
    if (!studies.length) return { done: true, empty: true, saved: 0 };
    if (!todo.length) return { done: true, upToDate: true, saved: 0, total: studies.length };
    let gesichert = null, savedCount = 0;
    const texte = new Map();
    const teil = async (s, part, url) => {
      const key = s.id + '|' + part;
      if (texte.has(key)) return null;
      const cap = S.captured.get(s.id);   // auch eine halb mitgeschnittene Study spart ihren Teil
      if (cap && cap[part] != null) { texte.set(key, cap[part]); return null; }
      const r = await holen(url);
      if (L2.checkResponse(part, r.text, r.status, Cc, Crawl, r.cfMitigated)) return Object.assign(r, { part });
      texte.set(key, r.text);
      return null;
    };
    const res = await Cc.runCrawl({
      variations: studies, skipIds: skip, Crawl,
      endpoint: L2.ENDPOINTS.study,
      check: (r) => L2.checkResponse(r.part || 'study', r.text, r.status, Cc, Crawl, r.cfMitigated),
      pauseMs: () => 0,   // die Pause steckt in holen() — vor jedem echten Abruf, auch zwischen moves und comments
      fetchTraining: async (s) => {
        const a = await teil(s, 'moves', L2.movesUrl(s.id));
        if (a) return a;
        const b = await teil(s, 'comments', L2.commentsUrl(s.id));
        if (b) return b;
        const text = '{"moves":' + texte.get(s.id + '|moves') + ',"comments":' + texte.get(s.id + '|comments') + '}';
        // Die Einzelteile werden nicht mehr gebraucht (v1.81.1: nichts über die Study hinaus festhalten).
        texte.delete(s.id + '|moves'); texte.delete(s.id + '|comments');
        return { status: 200, text, part: 'study' };
      },
      toGame: (text, s) => zuPartien(text, s, cid),
      shouldStop: () => S.stop,
      onProgress: ({ done, total }) => { S.progress = (vorspann || '') + t('clImport2.progress', { done, total }); S.status = ''; },
      onThrottle: ({ status, ms, attempt, max }) => { S.status = t('clImport.throttled', { status, seconds: Math.round(ms / 1000), attempt, max }); },
      save: async (games) => {
        S.status = t('ccImport.saving');
        gesichert = await nachRookhub(cid, tree, basePgn, games);
        savedCount = games.length;
      },
    });
    if (res.unexpected) return { unexpected: res.unexpected, saved: savedCount };
    if (res.error) return { error: res.error, saved: savedCount };
    if (res.auth) return { auth: true, saved: savedCount };
    if (res.stopped) return { stopped: true, saved: savedCount };
    return { done: true, saved: savedCount, result: gesichert, total: studies.length };
  }

  async function zugangPruefen() {
    const z = await ladeZugang();
    if (z.auth) throw Object.assign(new Error(t('clImport2.err.login')), { shown: true });
    if (z.unexpected) return z;
    if (S.subscribed === false) throw Object.assign(new Error(t('clImport2.err.noSub')), { shown: true });
    return {};
  }

  function abschluss(r, cid) {
    if (r.unexpected) return chesslyMelden(cid, kursName(cid), r.unexpected, r.saved);
    if (r.error) throw r.error;
    if (r.auth) { S.ok = false; S.status = t('clImport2.err.login') + (r.saved ? ' ' + t('clImport2.alert.saved', { count: r.saved }) : ''); return null; }
    return null;
  }

  // ---- Kurs holen ----
  async function kursHolen() {
    const cid = currentCourseId();
    if (!cid || S.busy || !L2 || !Cc) return;
    S.busy = true; S.stop = false; S.ok = null; S.progress = ''; S.mode = 'course'; S.abrufe = 0; S.status = t('clImport2.reading');
    try {
      if (!Rookhub) throw new Error(t('err.libMissing'));
      const z = await zugangPruefen();
      if (z.unexpected) { await chesslyMelden(cid, kursName(cid), z.unexpected, 0); return; }
      const r = await einenKurs(cid, '');
      if (r.unexpected || r.error || r.auth) { await abschluss(r, cid); return; }
      if (r.stopped) { S.ok = true; S.status = t('clImport2.stopped', { count: r.saved }); return; }
      S.ok = true;
      if (r.empty) S.status = t('clImport2.err.noStudies');
      else if (r.upToDate) S.status = t('clImport2.nothingNew', { count: r.total });
      else S.status = fertigText(r.result, kursName(cid), r.saved);
      if (r.saved) try { chrome.storage.local.set({ rcCourseFetched: true }); } catch (e) { /* nur Einführung */ }
    } catch (e) {
      S.ok = false;
      S.status = e && e.shown ? e.message : t('ccImport.err.failed', { error: (e && e.message) || String(e) });
    } finally {
      S.busy = false; S.stop = false;
    }
  }

  // ---- Alle Kurse holen ----
  // Laufstand für „Fortsetzen" (v1.81.1, lib: RUN_KEY/startRun/markRunDone). Best effort: ohne Speicher läuft alles wie vorher.
  function laufLesen() {
    return new Promise((resolve) => {
      try { chrome.storage.local.get(L2.RUN_KEY, (r) => resolve((r && r[L2.RUN_KEY]) || null)); } catch (e) { resolve(null); }
    });
  }
  // Schreiben ohne Warten: der Lauf hängt nie am Speicher (ein Kurs dauert ohnehin länger als ein set).
  function laufSchreiben(lauf) {
    try { chrome.storage.local.set({ [L2.RUN_KEY]: JSON.parse(JSON.stringify(lauf)) }); } catch (e) { /* best effort */ }
  }
  function laufLoeschen() {
    try { chrome.storage.local.remove(L2.RUN_KEY); } catch (e) { /* best effort */ }
  }

  // Speicher nach jedem Kurs freigeben (v1.81.1): die Kursstruktur eines fertigen Kurses wird nicht mehr gebraucht (außer für
  // den Kurs, auf dessen Seite der Tab steht — die zeigt das Popup an), der Mitschnitt seiner Studies ebenso.
  function kursFreigeben(cid, tree) {
    if (cid === currentCourseId()) return;
    S.trees.delete(cid);
    if (tree) for (const s of tree.studies) S.captured.delete(s.id);
  }

  async function alleHolen(opts) {
    if (S.busy || !L2 || !Cc) return;
    S.busy = true; S.stop = false; S.ok = null; S.progress = ''; S.mode = 'all'; S.abrufe = 0; S.status = t('clImport2.reading');
    const z = { neu: 0, aktuell: 0, leer: 0, studies: 0, uebersprungen: 0 };
    const resume = !!(opts && opts.resume);
    try {
      if (!Rookhub) throw new Error(t('err.libMissing'));
      const zg = await zugangPruefen();
      if (zg.unexpected) { await chesslyMelden(null, null, zg.unexpected, 0); return; }
      const k = await ladeKatalog();
      if (k.stopped) { S.ok = true; S.status = t('clImport2.allStopped', { done: 0, total: 0, count: 0 }); return; }
      if (k.auth) throw Object.assign(new Error(t('clImport2.err.login')), { shown: true });
      if (k.unexpected) { await chesslyMelden(null, null, k.unexpected, 0); return; }
      const kurse = S.catalog || [];
      if (!kurse.length) throw Object.assign(new Error(t('clImport2.err.noCatalog')), { shown: true });
      const lauf = L2.startRun(await laufLesen(), resume);
      lauf.total = kurse.length;
      laufSchreiben(lauf);
      const fertig = new Set(lauf.done);
      for (let i = 0; i < kurse.length; i++) {
        const c = kurse[i];
        // Im abgebrochenen Lauf schon fertig: weder /tree noch RookHub-Abruf.
        if (fertig.has(String(c.id).toLowerCase())) { z.uebersprungen++; continue; }
        if (S.stop) { S.ok = true; S.status = t('clImport2.allStopped', { done: i, total: kurse.length, count: z.studies }); return; }
        const vorspann = t('clImport2.allCourse', { done: i + 1, total: kurse.length, name: c.name || c.id }) + ' · ';
        S.progress = vorspann.replace(/ · $/, '');
        const r = await einenKurs(c.id, vorspann);
        z.studies += r.saved || 0;
        if (r.unexpected || r.error || r.auth) { await abschluss(r, c.id); return; }
        if (r.stopped) { S.ok = true; S.status = t('clImport2.allStopped', { done: i, total: kurse.length, count: z.studies }); return; }
        if (r.empty) z.leer++;
        else if (r.upToDate) z.aktuell++;
        else z.neu++;
        laufSchreiben(L2.markRunDone(lauf, c.id));
        kursFreigeben(c.id, S.trees.get(c.id));
      }
      laufLoeschen();
      S.ok = true;
      S.progress = '';
      S.status = z.uebersprungen
        ? t('clImport2.allDoneResumed', { total: kurse.length, skipped: z.uebersprungen, updated: z.neu, current: z.aktuell, count: z.studies })
        : t('clImport2.allDone', { total: kurse.length, updated: z.neu, current: z.aktuell, count: z.studies });
      if (z.studies) try { chrome.storage.local.set({ rcCourseFetched: true }); } catch (e) { /* nur Einführung */ }
    } catch (e) {
      S.ok = false;
      S.status = e && e.shown ? e.message : t('ccImport.err.failed', { error: (e && e.message) || String(e) });
    } finally {
      S.busy = false; S.stop = false;
    }
  }

  // ---- Mitschnitt importieren (kein Abruf bei Chessly) ----
  async function mitschnittImport() {
    const cid = currentCourseId();
    if (!cid || S.busy || !L2) return;
    const tree = S.trees.get(cid);
    if (!tree) { S.ok = false; S.status = t('clImport.err.course'); return; }
    S.busy = true; S.ok = null; S.progress = ''; S.mode = 'course'; S.status = t('ccImport.saving');
    try {
      if (!Rookhub) throw new Error(t('err.libMissing'));
      const fresh = [];
      for (const s of tree.studies) {
        if (!s.fetchable) continue;
        const cap = capturedStudy(s.id);
        if (!cap) continue;
        const g = zuPartien('{"moves":' + cap.moves + ',"comments":' + cap.comments + '}', s, cid);
        if (g) fresh.push(g);
      }
      if (!fresh.length) throw Object.assign(new Error(t('clImport2.err.noCaptured')), { shown: true });
      const basePgn = await gespeichertesPgn(cid);
      const r = await nachRookhub(cid, tree, basePgn, fresh);
      S.ok = true;
      S.status = fertigText(r, kursName(cid), fresh.length);
      try { chrome.storage.local.set({ rcCourseFetched: true }); } catch (e) { /* nur Einführung */ }
    } catch (e) {
      S.ok = false;
      S.status = e && e.shown ? e.message : t('ccImport.err.failed', { error: (e && e.message) || String(e) });
    } finally {
      S.busy = false;
    }
  }

  function mitgeschnitten(cid) {
    const tree = S.trees.get(cid);
    if (!tree) return 0;
    return tree.studies.filter((s) => s.fetchable && capturedStudy(s.id)).length;
  }

  function zustand() {
    const cid = currentCourseId();
    const tree = cid ? S.trees.get(cid) || null : null;
    const ss = tree ? tree.studies.filter((s) => s.fetchable) : null;
    return {
      site: 'chessly2', onCourse: !!cid, courseId: cid,
      courseName: cid ? S.names.get(cid) || null : null,
      lessons: ss ? ss.length : null,
      models: ss ? ss.filter((s) => s.model).length : null,
      subscribed: S.subscribed,
      catalogCount: S.catalog ? S.catalog.length : null,
      captured: cid ? mitgeschnitten(cid) : 0,
      busy: S.busy, stopping: S.busy && S.stop, mode: S.mode, status: S.status, ok: S.ok, progress: S.progress,
    };
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.type !== 'rc-chessly2') return false;
    if (msg.action === 'crawl') { kursHolen(); sendResponse(zustand()); return false; }
    if (msg.action === 'crawlAll') { alleHolen({ resume: !!msg.resume }); sendResponse(zustand()); return false; }
    if (msg.action === 'stop') { if (S.busy) { S.stop = true; S.status = t('clImport2.stopping'); } sendResponse(zustand()); return false; }
    if (msg.action === 'importCaptured') { mitschnittImport(); sendResponse(zustand()); return false; }
    if (msg.action === 'state') { sendResponse(zustand()); return false; }
    return false;
  });
})();
