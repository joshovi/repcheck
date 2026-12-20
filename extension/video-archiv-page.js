// Content-Script (ISOLIERTE Welt, v1.87.0): „Video sichern" / „Alle Videos des Kurses
// sichern" auf chessly.com (2.0), old.chessly.com und chessable.com. Sucht die Vimeo-Ids samt Metadaten (Kurs, Kapitel,
// Lektion, bei Chessable die Varianten-Zeiten als Marken) über dieselben lesenden Abrufe, die die Seite selbst macht, und
// gibt sie an den Hintergrund ({type:'rc-video', action:'enqueue'}), der lädt und an RookHub schickt (video-archiv.js).
// Keine eigene Oberfläche auf der Seite (seit v1.88.5): die Knöpfe sitzen im Popup, das per {type:'rc-video-page'}
// 'info'/'saveOne'/'saveAll' hierher schickt; auf der Chessable-Kursübersicht nur die Markierung „🎬 ✓". Eigener content_scripts-Eintrag NACH den
// übrigen Welten der Seite (nutzt deren self.RepCheckI18n, auf Chessable self.RepCheckChessableToken/RepCheckActivity).
// Nur GET bei Chessly/Chessable, gedrosselt; nie /progress/…, kein Klick auf der Seite.
(function () {
  'use strict';
  if (window.__repcheckVideoPage) return;
  window.__repcheckVideoPage = true;

  const V = self.RepCheckVideoSources;
  const Q = self.RepCheckVideoQueue;
  const Hls = self.RepCheckVimeoHls;   // nur classifyResponse/cleanUrl/cleanSnippet/retryAfterSec (Pausier-Schutz, v1.88.6)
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
  let suchen = false, meldung = '', meldungOk = true, lastState = null;
  // Leiste nur, wenn die verbundene RookHub-Instanz die Video-Endpunkte hat (Hintergrund fragt
  // POST videos/known mit leerer Liste und merkt sich das Ergebnis, v1.87.0). Ohne Verbindung oder bei älterem RookHub: nichts.
  let verfuegbar = false;

  // ---- Abrufe ----
  const pageFetch = (typeof content !== 'undefined' && content && typeof content.fetch === 'function') ? content.fetch.bind(content) : fetch;
  // Pausier-Schutz beim Einlesen (v1.88.6, wie video-archiv.js): höchstens EINE Wiederholung nach kurzer Pause, nur bei
  // Netzfehler/5xx. Jede andere unerwartete Antwort (401/403/429, HTML/Captcha, Login-Umleitung, 404, kein JSON) beendet das
  // Einlesen mit err.provider; ist sie „hart" (block), hält der Hintergrund auch die Warteschlange an (providerBlocked).
  let abrufe = 0, stopp = false;
  const STOPP = () => Object.assign(new Error('stopped'), { stopped: true });
  function hostOf(u) { try { return new URL(String(u), location.href).host; } catch (e) { return ''; } }
  async function chesslyGet(url) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      if (stopp) throw STOPP();
      if (abrufe++ > 0) await sleep(900 + Math.floor(Math.random() * 600));
      if (stopp) throw STOPP();
      let res;
      try {
        res = await pageFetch(url, { method: 'GET', credentials: 'include', headers: { accept: 'application/json' } });
      } catch (e) {
        if (attempt === 2) throw e;
        await sleep(4000);
        continue;
      }
      const text = await res.text().catch(() => '');
      const ct = (res.headers && typeof res.headers.get === 'function' && res.headers.get('content-type')) || '';
      const bad = Hls ? Hls.classifyResponse({ status: res.status, contentType: ct, redirected: !!res.redirected, finalUrl: res.url || '', kind: 'json', text })
        : (res.ok ? null : { reason: 'http', block: res.status === 401 || res.status === 403 || res.status === 429, retry: res.status >= 500 });
      if (!bad) return JSON.parse(text);
      if (bad.retry && attempt < 2) { await sleep(4000); continue; }
      const err = new Error(bad.reason === 'http' ? (res.status === 401 || res.status === 403 ? t('video.err.login', { status: res.status }) : 'HTTP ' + res.status) : t('video.err.format'));
      err.provider = { host: hostOf(url), url: Hls ? Hls.cleanUrl(url) : '', status: res.status, reason: bad.reason, block: !!bad.block, endpoint: 'course',
        contentType: String(ct).slice(0, 100), snippet: Hls ? Hls.cleanSnippet(text) : null,
        retryAfterSec: res.status === 429 && Hls && res.headers && res.headers.get ? Hls.retryAfterSec(res.headers.get('retry-after')) : null };
      throw err;
    }
    return null;
  }
  // Metadaten, ohne die es auch geht (Kurstitel): weiche Fehler schlucken, harte (und Abbruch) weiterreichen.
  const weich = (p) => p.catch((e) => { if (e && (e.stopped || (e.provider && e.provider.block))) throw e; return null; });

  async function chessableGet(path, kind) {
    const F = self.RepCheckActivity && self.RepCheckActivity.fetch;
    if (!F || typeof F.chessableGetChecked !== 'function') throw new Error(t('video.err.reload'));
    if (stopp) throw STOPP();
    if (abrufe++ > 0) await sleep(F.crawlPauseMs ? F.crawlPauseMs() : 3000);
    if (stopp) throw STOPP();
    try {
      return await F.chessableGetChecked(path, kind);
    } catch (e) {
      // Unerwartete Chessable-Antwort (chessableGetChecked: e.unexpected) oder 401/403/429 → hart: Einlesen + Warteschlange anhalten.
      const status = (e && (e.chessableStatus || (e.unexpected && e.unexpected.status))) || null;
      if (e && (e.unexpected || [401, 403, 429].includes(status))) {
        e.provider = { host: 'www.chessable.com', url: 'https://www.chessable.com/api/v1/' + String(path).split('?')[0], status, endpoint: 'course',
          reason: (e.unexpected && e.unexpected.reason) || 'http', block: true, snippet: Hls && e.unexpected && e.unexpected.snippet ? Hls.cleanSnippet(e.unexpected.snippet) : null };
      }
      throw e;
    }
  }

  // Gefundene Videos SOFORT einreihen (v1.88.6, Wunsch des Users): nach jeder gelesenen Lektion bzw. jedem Kapitel, damit das
  // erste Video schon lädt, während der Rest noch gelesen wird. Der Hintergrund schließt Doppelte aus (serialisiert).
  let summe = { added: 0, known: 0, already: 0 }, gefunden = 0;
  async function einreihen(items) {
    if (!items || !items.length) return;
    gefunden += items.length;
    const r = await send({ action: 'enqueue', items, referer: REFERER });
    if (!r || r.error) throw new Error((r && r.error) || t('video.err.worker'));
    summe.added += r.added || 0; summe.known += r.known || 0; summe.already += r.already || 0;
  }
  function fortschritt(done, total) { setMeldung(t('video.crawling', { done, total, queued: summe.added }), true); }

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
      const meta = await weich(chesslyGet(U.openingCourse(ref.courseId)));
      base.courseTitle = V.courseTitle(meta);
      let studies = V.openingVideoStudies(await chesslyGet(U.openingTree(ref.courseId)));
      if (!all) studies = studies.filter((s) => s.lessonId === ref.lessonId);
      for (let i = 0; i < studies.length; i++) {
        fortschritt(i, studies.length);
        const v = V.chesslyVideo(await chesslyGet(U.openingVideo(studies[i].lessonId)));
        if (v) { const it = Object.assign({}, base, studies[i], { title: studies[i].lessonTitle }, v); items.push(it); await einreihen([it]); }
        fortschritt(i + 1, studies.length);
      }
    } else {
      const meta = await weich(chesslyGet(U.legacyCourse(ref.courseId)));
      base.courseTitle = V.courseTitle(meta);
      const chapters = await chesslyGet(U.legacyChapters(ref.courseId));
      const chs = (Array.isArray(chapters) ? chapters : []).filter((c) => c && c.id && (all || String(c.id).toLowerCase() === ref.chapterId));
      // Kapitel für Kapitel: Lektionsliste lesen, deren Videos holen und gleich einreihen.
      for (let k = 0; k < chs.length; k++) {
        const ch = chs[k];
        fortschritt(k, chs.length);
        const nur = new Map([[String(ch.id).toLowerCase(), await chesslyGet(U.legacyLessons(ch.id))]]);
        let vids = V.legacyVideoLessons(chapters, nur);
        if (!all) vids = vids.filter((l) => l.lessonId === ref.lessonId);
        for (const l of vids) {
          const v = V.chesslyVideo(await chesslyGet(U.legacyLesson(l.lessonId)));
          if (v) { const it = Object.assign({}, base, l, { title: l.lessonTitle }, v); items.push(it); await einreihen([it]); }
        }
        fortschritt(k + 1, chs.length);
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
      fortschritt(i, chs.length);
      const l = V.chessableListVideo(await chessableGet('getList?bid=' + ref.bid + '&lid=' + chs[i].lid, 'list'));
      if (!l) { fortschritt(i + 1, chs.length); continue; }
      const title = l.chapterTitle || chs[i].title;
      const it = {
        source: 'chessable', vimeoId: l.vimeoId, courseId: ref.bid, courseTitle: course.title || l.courseTitle,
        chapterId: chs[i].lid, chapterTitle: title, chapterNo: chs[i].no, title, markers: l.markers,
      };
      if (l.durationSec) it.durationSec = l.durationSec;
      items.push(it);
      await einreihen([it]);   // Kapitel gelesen → gleich einreihen
      fortschritt(i + 1, chs.length);
    }
    return items;
  }

  async function sammeln(all) {
    if (suchen || !verfuegbar) return false;
    suchen = true; abrufe = 0; stopp = false;
    summe = { added: 0, known: 0, already: 0 }; gefunden = 0;
    setMeldung(t('video.searching', { done: 0, total: '…' }), true);
    try {
      let items = site === 'chessable' ? await chessableItems(all) : site === 'oldchessly' ? await oldChesslyItems(all) : await chesslyItems(all);
      if ((!items || !items.length) && !all) {
        const id = iframeVimeoId();      // Rückfall: das Video, das auf der Seite eingebettet ist
        if (id) items = [{ source: SOURCE, vimeoId: id, title: (document.title || '').replace(/\s*[-|].*$/, '') || ('Vimeo ' + id) }];
      }
      if (!items || !items.length) { setMeldung(t(all ? 'video.noneCourse' : 'video.noneHere'), false); return true; }
      // Was beim Lesen noch nicht eingereiht wurde (old.chessly: alles auf einmal aus den Next-Daten; Rückfall iframe).
      if (gefunden < items.length) await einreihen(items.slice(gefunden));
      setMeldung(t('video.queued', summe), true);
    } catch (e) {
      if (e && e.stopped) setMeldung(t('video.crawlStopped', summe), true);
      else {
        if (e && e.provider) {
          // Unerwartete Antwort beim Einlesen: harte → auch die Warteschlange anhalten; jede wird an RookHub gemeldet.
          const ref = site === 'chessable' ? V.chessableRef(location.pathname) : V.chesslyRef(location.pathname);
          await send({ action: 'providerBlocked', source: SOURCE, courseId: ref && (ref.bid || ref.courseId) || null, info: e.provider });
        }
        setMeldung(t('video.err.failed', { error: (e && e.message) || String(e) }) + (summe.added ? ' · ' + t('video.queued', summe) : ''), false);
      }
    } finally {
      suchen = false;
      render();
    }
    return true;
  }

  // Automatisches Sichern beim Anschauen (v1.87.0–1.88.3, Einstellung rcVideoAuto) ist seit v1.88.4 entfallen (Wunsch des
  // Users 20.12.2026): gesichert wird nur nach einem Klick. Ein alter gespeicherter Wert rcVideoAuto wird ignoriert.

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

  // Die schwebende Leiste unten rechts ist seit v1.88.5 entfallen (Wunsch des Users 20.12.2026): Knöpfe, Fortschritt und
  // Warteschlange gibt es nur noch im Popup (popup-video.js). render() räumt nur eine Leiste weg, die eine ältere Version
  // in einem offenen Tab hinterlassen hat.
  function render() {
    try { const box = document.getElementById(BOX_ID); if (box) box.remove(); } catch (e) { /* egal */ }
  }

  try {
    chrome.storage.local.get(STATE_KEY, (r) => { lastState = r && r[STATE_KEY]; render(); });
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area === 'local' && ch[STATE_KEY]) { lastState = ch[STATE_KEY].newValue; render(); }
    });
  } catch (e) { /* ohne Fortschritt */ }

  // ---- Chessable-Kursübersicht: Kapitel, deren Video schon in RookHub liegt, mit „🎬 ✓" markieren (v1.88.3) ----
  // Eine Anfrage je Kurs (GET videos/course über den Hintergrund), höchstens jede Minute bzw. nach einem fertigen Video.
  let gesichert = null, gesichertFuer = null, gesichertAm = 0, fertigZahl = -1;
  async function gesichertLaden(force) {
    if (site !== 'chessable' || !verfuegbar) return;
    const ref = V.chessableRef(location.pathname);
    if (!ref) return;
    if (!force && gesichertFuer === ref.bid && Date.now() - gesichertAm < 60000) return;
    gesichertFuer = ref.bid; gesichertAm = Date.now();
    const r = await send({ action: 'course', source: 'chessable', courseId: ref.bid });
    gesichert = r && Array.isArray(r.items) ? new Set(r.items.map((i) => String(i && i.chapterId))) : null;
    markieren();
  }
  function markieren() {
    try {
      const ref = site === 'chessable' ? V.chessableRef(location.pathname) : null;
      for (const a of document.querySelectorAll('#chapterBoxes a.levelBox[href]')) {
        const m = /\/course\/(\d+)\/(\d+)/.exec(a.getAttribute('href') || '');
        let b = a.querySelector('.rc-video-saved');
        const an = !!(gesichert && ref && m && m[1] === ref.bid && gesichertFuer === ref.bid && gesichert.has(m[2]));
        if (!an) { if (b) b.remove(); continue; }
        if (!b) {
          b = document.createElement('span');
          b.className = 'rc-video-saved';
          b.textContent = '🎬 ✓';
          b.style.cssText = 'margin-left:6px;font-weight:700;color:#4caf50;white-space:nowrap;';
          (a.querySelector('.progressVisuals') || a).appendChild(b);
        }
        b.title = t('video.savedBadge');
      }
    } catch (e) { /* nie die Seite stören */ }
  }

  // SPA-Navigation: Meldung des letzten Klicks zurücksetzen, Markierungen nachführen.
  let pfad = location.pathname;
  setInterval(() => {
    if (site === 'chessable') {
      const fz = ((lastState && lastState.done) || []).length;
      gesichertLaden(fz !== fertigZahl && fertigZahl >= 0);
      fertigZahl = fz;
      markieren();
    }
    if (location.pathname !== pfad) { pfad = location.pathname; meldung = ''; render(); }
  }, 1500);

  // Popup → Seite
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.type !== 'rc-video-page') return false;
    if (msg.action === 'info') { sendResponse({ available: verfuegbar, onCourse: aufKursseite(), single: hatEinzelnes(), busy: suchen, site, message: meldung, ok: meldungOk }); return false; }
    // Vom Popup nach einer frisch angelegten Gast-Verbindung: Fähigkeit erst neu fragen, dann sammeln.
    if (msg.action === 'saveOne') { (verfuegbar ? Promise.resolve() : pruefen()).then(() => sammeln(false)); sendResponse({ ok: true }); return false; }
    if (msg.action === 'stop') { if (suchen) stopp = true; sendResponse({ ok: true }); return false; }
    if (msg.action === 'saveAll') { (verfuegbar ? Promise.resolve() : pruefen()).then(() => sammeln(true)); sendResponse({ ok: true }); return false; }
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
