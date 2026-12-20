// Content-Script (ISOLIERTE Welt, v1.87.0): „Video sichern" / „Alle Videos des Kurses
// sichern" auf chessly.com (2.0), old.chessly.com und chessable.com. Sucht die Vimeo-Ids samt Metadaten (Kurs, Kapitel,
// Lektion, bei Chessable die Varianten-Zeiten als Marken) über dieselben lesenden Abrufe, die die Seite selbst macht, und
// gibt sie an den Hintergrund ({type:'rc-video', action:'enqueue'}), der lädt und an RookHub schickt (video-archiv.js).
// Zeigt unten rechts eine kleine Leiste mit beiden Knöpfen und dem Fortschritt. Eigener content_scripts-Eintrag NACH den
// übrigen Welten der Seite (nutzt deren self.RepCheckI18n, auf Chessable self.RepCheckChessableToken/RepCheckActivity).
// Nur GET bei Chessly/Chessable, gedrosselt; nie /progress/…, kein Klick auf der Seite.
(function () {
  'use strict';
  if (window.__repcheckVideoPage) return;
  window.__repcheckVideoPage = true;

  const V = self.RepCheckVideoSources;
  const Q = self.RepCheckVideoQueue;
  if (!V || !Q) return;
  const STATE_KEY = 'rcVideoArchiv';
  const BOX_ID = 'repcheck-video-box';
  const host = location.hostname;
  const site = /(^|\.)chessable\.com$/.test(host) ? 'chessable' : host === 'old.chessly.com' ? 'oldchessly' : 'chessly';
  const REFERER = site === 'chessable' ? 'https://www.chessable.com/' : 'https://chessly.com/';
  const SOURCE = site === 'chessable' ? 'chessable' : 'chessly';

  let rcLang = 'en';
  function t(key, params) {
    const i18n = self.RepCheckI18n;
    return i18n && i18n.translate ? i18n.translate(rcLang, key, params) : key;
  }
  try {
    chrome.storage.local.get(['rcLang'], (r) => {
      const i18n = self.RepCheckI18n;
      rcLang = i18n && i18n.resolveLang ? i18n.resolveLang(r && r.rcLang, navigator.languages) : 'en';
      render();
    });
  } catch (e) { /* en */ }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let suchen = false, meldung = '', meldungOk = true, versteckt = false, lastState = null;
  // Leiste und automatische Sicherung nur, wenn die verbundene RookHub-Instanz die Video-Endpunkte hat (Hintergrund fragt
  // POST videos/known mit leerer Liste und merkt sich das Ergebnis, v1.87.0). Ohne Verbindung oder bei älterem RookHub: nichts.
  let verfuegbar = false;

  // ---- Abrufe ----
  const pageFetch = (typeof content !== 'undefined' && content && typeof content.fetch === 'function') ? content.fetch.bind(content) : fetch;
  let abrufe = 0;
  async function chesslyGet(url) {
    for (let attempt = 1; attempt <= 5; attempt++) {
      if (abrufe++ > 0) await sleep(900 + Math.floor(Math.random() * 600));
      const res = await pageFetch(url, { method: 'GET', credentials: 'include', headers: { accept: 'application/json' } });
      const text = await res.text().catch(() => '');
      if (res.ok) { try { return JSON.parse(text); } catch (e) { throw new Error(t('video.err.format')); } }
      if (res.status === 401 || res.status === 403) throw new Error(t('video.err.login', { status: res.status }));
      if (![429, 500, 502, 503, 504].includes(res.status) || attempt === 5) throw new Error('HTTP ' + res.status);
      await sleep(Math.min(30000, 3000 * Math.pow(2, attempt)));
    }
    return null;
  }

  async function chessableGet(path, kind) {
    const F = self.RepCheckActivity && self.RepCheckActivity.fetch;
    if (!F || typeof F.chessableGetChecked !== 'function') throw new Error(t('video.err.reload'));
    if (abrufe++ > 0) await sleep(F.crawlPauseMs ? F.crawlPauseMs() : 3000);
    return F.chessableGetChecked(path, kind);
  }

  function iframeVimeoId() {
    for (const f of document.querySelectorAll('iframe[src*="player.vimeo.com/video/"]')) {
      const id = V.vimeoIdFromSrc(f.getAttribute('src'));
      if (id) return id;
    }
    return null;
  }

  // ---- Videos finden ----
  async function chesslyItems(all) {
    const ref = V.chesslyRef(location.pathname);
    if (!ref) return null;
    const U = V.chesslyUrls;
    const base = { source: 'chessly', courseId: ref.courseId };
    const items = [];
    if (ref.kind === 'openings') {
      const meta = await chesslyGet(U.openingCourse(ref.courseId)).catch(() => null);
      base.courseTitle = V.courseTitle(meta);
      let studies = V.openingVideoStudies(await chesslyGet(U.openingTree(ref.courseId)));
      if (!all) studies = studies.filter((s) => s.lessonId === ref.lessonId);
      for (let i = 0; i < studies.length; i++) {
        setMeldung(t('video.searching', { done: i + 1, total: studies.length }), true);
        const v = V.chesslyVideo(await chesslyGet(U.openingVideo(studies[i].lessonId)));
        if (v) items.push(Object.assign({}, base, studies[i], { title: studies[i].lessonTitle }, v));
      }
    } else {
      const meta = await chesslyGet(U.legacyCourse(ref.courseId)).catch(() => null);
      base.courseTitle = V.courseTitle(meta);
      const chapters = await chesslyGet(U.legacyChapters(ref.courseId));
      const lessons = new Map();
      const chs = (Array.isArray(chapters) ? chapters : []).filter((c) => c && c.id && (all || String(c.id).toLowerCase() === ref.chapterId));
      for (const ch of chs) lessons.set(String(ch.id).toLowerCase(), await chesslyGet(U.legacyLessons(ch.id)));
      let vids = V.legacyVideoLessons(chapters, lessons);
      if (!all) vids = vids.filter((l) => l.lessonId === ref.lessonId);
      for (let i = 0; i < vids.length; i++) {
        setMeldung(t('video.searching', { done: i + 1, total: vids.length }), true);
        const v = V.chesslyVideo(await chesslyGet(U.legacyLesson(vids[i].lessonId)));
        if (v) items.push(Object.assign({}, base, vids[i], { title: vids[i].lessonTitle }, v));
      }
    }
    return items;
  }

  function nextData() {
    try { const el = document.getElementById('__NEXT_DATA__'); return el ? JSON.parse(el.textContent) : null; } catch (e) { return null; }
  }

  async function oldChesslyItems(all) {
    const Ly = self.RepCheckChessly;
    const cid = Ly && Ly.courseFromPath(location.pathname);
    if (!cid) return null;
    const nd = nextData();
    let kurs = nd ? V.oldChesslyVideos(nd) : null;
    if (!kurs || kurs.courseId !== cid) {
      const url = nd ? Ly.courseDataUrl(nd.buildId, nd.locale, cid) : null;
      if (!url) throw new Error(t('video.err.course'));
      kurs = V.oldChesslyVideos(await chesslyGet(url));
    }
    if (!kurs) throw new Error(t('video.err.course'));
    if (all) return kurs.items;
    const ids = (location.pathname.toLowerCase().match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g) || []).filter((x) => x !== cid);
    return kurs.items.filter((it) => ids.includes(it.lessonId));
  }

  async function chessableItems(all) {
    const ref = V.chessableRef(location.pathname);
    if (!ref) return null;
    const course = V.chessableCourse(await chessableGet('getCourse?bid=' + ref.bid, 'course'));
    if (!course) throw new Error(t('video.err.course'));
    let chs = course.chapters;
    if (!all) chs = chs.filter((c) => c.lid === ref.lid);
    const items = [];
    for (let i = 0; i < chs.length; i++) {
      setMeldung(t('video.searching', { done: i + 1, total: chs.length }), true);
      const l = V.chessableListVideo(await chessableGet('getList?bid=' + ref.bid + '&lid=' + chs[i].lid, 'list'));
      if (!l) continue;
      const title = l.chapterTitle || chs[i].title;
      items.push({
        source: 'chessable', vimeoId: l.vimeoId, courseId: ref.bid, courseTitle: course.title || l.courseTitle,
        chapterId: chs[i].lid, chapterTitle: title, chapterNo: chs[i].no, title, markers: l.markers,
      });
    }
    return items;
  }

  async function sammeln(all, opts) {
    const auto = !!(opts && opts.auto);
    if (suchen || !verfuegbar) return false;
    suchen = true; abrufe = 0;
    setMeldung(t('video.searching', { done: 0, total: '…' }), true);
    try {
      let items = site === 'chessable' ? await chessableItems(all) : site === 'oldchessly' ? await oldChesslyItems(all) : await chesslyItems(all);
      if ((!items || !items.length) && !all) {
        const id = iframeVimeoId();      // Rückfall: das Video, das auf der Seite eingebettet ist
        if (id) items = [{ source: SOURCE, vimeoId: id, title: (document.title || '').replace(/\s*[-|].*$/, '') || ('Vimeo ' + id) }];
      }
      if (!items || !items.length) { setMeldung(auto ? '' : t(all ? 'video.noneCourse' : 'video.noneHere'), !auto); return true; }
      const r = await send({ action: 'enqueue', items, referer: REFERER, auto });
      if (!r || r.error) throw new Error((r && r.error) || t('video.err.worker'));
      if (auto) setMeldung(r.added ? t('video.autoQueued', { added: r.added }) : '', true);
      else setMeldung(t('video.queued', { added: r.added, known: r.known, already: r.already }), true);
    } catch (e) {
      setMeldung(t('video.err.failed', { error: (e && e.message) || String(e) }), false);
    } finally {
      suchen = false;
      render();
    }
    return true;
  }

  // ---- Automatisch sichern beim Anschauen (Einstellung rcVideoAuto, Standard AN seit v1.88.2 — nur ein gespeichertes false schaltet aus) ----
  // Der Vimeo-Player meldet sich per postMessage bei der Elternseite („ready"); wir abonnieren „play"/„playProgress" und
  // reihen beim ersten Abspielen die geöffnete Lektion bzw. das Kapitel ein (je Seite einmal, Schranke createAutoGate;
  // Duplikate fängt außerdem der Hintergrund ab: Warteschlange, laufendes, zuletzt gesicherte/fehlgeschlagene, RookHub known).
  // Kommt nie eine Player-Nachricht an, reicht als Rückfall: Lektion mit eingebettetem Video 20 s geöffnet.
  let autoAn = Q.autoEnabled(undefined), vimeoGehoert = false, offenSeit = Date.now();
  const gate = Q.createAutoGate();
  try {
    chrome.storage.local.get(Q.AUTO_KEY, (r) => { autoAn = Q.autoEnabled(r && r[Q.AUTO_KEY]); });
    chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch[Q.AUTO_KEY]) autoAn = Q.autoEnabled(ch[Q.AUTO_KEY].newValue); });
  } catch (e) { /* Standard an */ }

  function abonnieren(win) {
    for (const value of ['play', 'playProgress']) {
      try { win.postMessage(JSON.stringify({ method: 'addEventListener', value }), 'https://player.vimeo.com'); } catch (e) { /* egal */ }
    }
  }
  function alleAbonnieren() {
    for (const f of document.querySelectorAll('iframe[src*="player.vimeo.com/video/"]')) if (f.contentWindow) abonnieren(f.contentWindow);
  }

  async function autoSichern() {
    if (!autoAn || !verfuegbar || !aufKursseite() || !hatEinzelnes()) return;
    const key = location.pathname;
    if (!gate.shouldFire(key)) return;
    const ok = await sammeln(false, { auto: true });
    if (!ok) gate.forget(key);   // gerade beschäftigt → beim nächsten Abspiel-Signal erneut
  }

  window.addEventListener('message', (e) => {
    const ev = Q.vimeoEvent(e.origin, e.data);
    if (!ev) return;
    vimeoGehoert = true;
    if (ev === 'ready' && e.source) abonnieren(e.source);
    else if (Q.isPlaying(ev)) autoSichern();
  });

  function send(msg) {
    return new Promise((resolve) => {
      try { chrome.runtime.sendMessage(Object.assign({ type: 'rc-video' }, msg), (r) => { void chrome.runtime.lastError; resolve(r || null); }); }
      catch (e) { resolve(null); }
    });
  }

  // ---- Anzeige ----
  function aufKursseite() {
    if (site === 'chessable') return !!V.chessableRef(location.pathname);
    if (site === 'oldchessly') return !!(self.RepCheckChessly && self.RepCheckChessly.courseFromPath(location.pathname));
    return !!V.chesslyRef(location.pathname);
  }
  function hatEinzelnes() {
    if (site === 'chessable') { const r = V.chessableRef(location.pathname); return !!(r && r.lid) || !!iframeVimeoId(); }
    if (site === 'oldchessly') return true;
    const r = V.chesslyRef(location.pathname);
    return !!(r && r.lessonId) || !!iframeVimeoId();
  }

  function setMeldung(text, ok) { meldung = text; meldungOk = ok; render(); }

  function fortschritt(st) {
    const RVA = self.RepCheckVideoText;
    return RVA ? RVA(st, t) : '';
  }

  function render() {
    try {
      const zeigen = verfuegbar && aufKursseite() && !versteckt;
      let box = document.getElementById(BOX_ID);
      if (!zeigen) { if (box) box.remove(); return; }
      if (!box) {
        box = document.createElement('div');
        box.id = BOX_ID;
        box.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:2147483645;width:270px;padding:8px 10px;background:#fff;color:#2c3e50;'
          + 'border:1px solid #c9d3dd;border-radius:8px;font:12px/1.4 system-ui,sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.25);';
        document.body.appendChild(box);
      }
      const kopf = document.createElement('div');
      kopf.style.cssText = 'display:flex;justify-content:space-between;align-items:center;font-weight:600;margin-bottom:6px;';
      const titel = document.createElement('span'); titel.textContent = t('video.heading');
      const zu = document.createElement('button'); zu.type = 'button'; zu.textContent = '×'; zu.title = t('video.hide');
      zu.style.cssText = 'border:0;background:none;font-size:16px;cursor:pointer;color:#7a8a9a;';
      zu.addEventListener('click', () => { versteckt = true; render(); });
      kopf.append(titel, zu);
      const knopf = (text, fn, an) => {
        const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.disabled = !an;
        b.style.cssText = 'display:block;width:100%;margin:0 0 5px 0;padding:5px;border:1px solid #2a6db0;border-radius:5px;'
          + 'background:' + (an ? '#2a6db0' : '#9bb4cc') + ';color:#fff;cursor:' + (an ? 'pointer' : 'default') + ';font:inherit;';
        b.addEventListener('click', fn);
        return b;
      };
      const einzeln = knopf(t(site === 'chessable' ? 'video.saveChapter' : 'video.saveOne'), () => sammeln(false), !suchen && hatEinzelnes());
      const alle = knopf(t('video.saveAll'), () => sammeln(true), !suchen);
      const info = document.createElement('div'); info.style.cssText = 'margin-top:4px;white-space:pre-line;';
      info.textContent = fortschritt(lastState);
      const msg = document.createElement('div'); msg.style.cssText = 'margin-top:4px;color:' + (meldungOk ? '#2a8c4a' : '#b03a2e') + ';';
      msg.textContent = meldung;
      box.replaceChildren(kopf, einzeln, alle, info, msg);
    } catch (e) { /* nie die Seite stören */ }
  }

  try {
    chrome.storage.local.get(STATE_KEY, (r) => { lastState = r && r[STATE_KEY]; render(); });
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area === 'local' && ch[STATE_KEY]) { lastState = ch[STATE_KEY].newValue; render(); }
    });
  } catch (e) { /* ohne Fortschritt */ }

  // SPA-Navigation: Leiste ein-/ausblenden, Knöpfe nachführen.
  let pfad = location.pathname;
  setInterval(() => {
    if (location.pathname !== pfad) { pfad = location.pathname; meldung = ''; offenSeit = Date.now(); alleAbonnieren(); render(); }
    else if (!vimeoGehoert && iframeVimeoId() && Date.now() - offenSeit > 20000) autoSichern();
  }, 1500);
  setTimeout(alleAbonnieren, 3000);

  // Popup → Seite
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.type !== 'rc-video-page') return false;
    if (msg.action === 'info') { sendResponse({ available: verfuegbar, onCourse: aufKursseite(), single: hatEinzelnes(), busy: suchen, site, message: meldung, ok: meldungOk }); return false; }
    // Vom Popup nach einer frisch angelegten Gast-Verbindung: Fähigkeit erst neu fragen, dann sammeln.
    if (msg.action === 'saveOne') { (verfuegbar ? Promise.resolve() : pruefen()).then(() => sammeln(false)); sendResponse({ ok: true }); return false; }
    if (msg.action === 'saveAll') { (verfuegbar ? Promise.resolve() : pruefen()).then(() => sammeln(true)); sendResponse({ ok: true }); return false; }
    if (msg.action === 'show') { versteckt = false; render(); sendResponse({ ok: true }); return false; }
    return false;
  });

  async function pruefen() {
    const r = await send({ action: 'available' });
    verfuegbar = !!(r && r.available);
    render();
  }
  try {
    chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && (ch.rookhubConfig || ch.rookhubGuest || ch.rcVideoAvailable)) pruefen(); });
  } catch (e) { /* ohne Nachführen */ }
  pruefen();
})();
