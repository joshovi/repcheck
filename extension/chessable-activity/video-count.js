// chessable-activity.js-Teil: „🎬 1/5" an den Kurskacheln der Startseite — wie viele Videos eines Kurses schon in RookHub
// gesichert sind.
//  • Gesichert: EINE Anfrage an RookHub je Startseiten-Besuch für alle Kurse (GET /api/extension/videos/courses,
//    RookHub ≥ 1.188.0; älter → 404 → keine Videozahl).
//  • Gesamtzahl (seit 1.92.0): zuerst `total` aus derselben RookHub-Antwort (vollständige Video-Liste des Kontos, RookHub ≥ 1.190.0,
//    auf allen Geräten gleich), sonst das hier Gemerkte. Ein Kapitel hat höchstens ein Video; gemerkt wird je Kurs, was ohnehin
//    vorbeikommt (Mitschnitt, Kurs holen, „Videos sichern", Linien-Zähler): Kapitel → Vimeo-Kennung oder 0. getCourse nennt sie
//    für alle Kapitel auf einmal (videoProviderId); fehlen die Felder, zählt getList je Kapitel, und die Zahl ist erst bekannt,
//    wenn ALLE Kapitel gesehen wurden. Dafür geht nie eine eigene Anfrage an Chessable (Sperr-Risiko).
//  • saveList: schickt nach „Kurs holen"/„Mitschnitt importieren" die dabei gesehenen Video-Angaben über den Hintergrund an
//    RookHub (videos/course-list) — aus den schon vorliegenden Antworten, ohne Abruf, ohne auf die Antwort zu warten.
//
// Zustand: chrome.storage.local `courseVideos` (bid → { at, all: [lid …], seen: { lid: vimeoId | 0 } }), dazu die Zahlen des
// aktuellen Besuchs. Keine Seiteneffekte beim Laden.
// Laden: Manifest content_scripts (chessable.com, isolierte Welt), VOR chessable-activity.js → self.RepCheckActivity.videoCount
(function () {
  'use strict';

  // Wie chessable-activity.js: laeuft die isolierte Welt in diesem Tab schon (das Popup laedt die Manifest-Liste nach),
  // nichts neu anlegen.
  if (window.__repcheckChessableActivity) return;

  let readConfig, now;

  const KEY = 'courseVideos';
  const MAX_COURSES = 200;

  function storageGet() {
    return new Promise((resolve) => {
      try { chrome.storage.local.get(KEY, (r) => resolve((r && r[KEY]) || {})); } catch (e) { resolve({}); }
    });
  }

  // Schreiben nacheinander (lesen–ändern–speichern); unveränderte Einträge werden nicht erneut gespeichert.
  let kette = Promise.resolve();
  function aendern(bid, fn) {
    if (!/^\d+$/.test(String(bid || ''))) return Promise.resolve();
    kette = kette.then(async () => {
      const alle = Object.assign({}, await storageGet());
      const alt = alle[bid] || {};
      const e = { all: alt.all || null, seen: Object.assign({}, alt.seen) };
      if (!fn(e)) return;
      e.at = now();
      alle[bid] = e;
      const bids = Object.keys(alle);
      if (bids.length > MAX_COURSES) {
        bids.sort((a, b) => ((alle[b] && alle[b].at) || 0) - ((alle[a] && alle[a].at) || 0));
        for (const b of bids.slice(MAX_COURSES)) delete alle[b];
      }
      await new Promise((resolve) => { chrome.storage.local.set({ [KEY]: alle }, () => { void chrome.runtime.lastError; resolve(); }); });
    }).catch(() => { /* Speicher nicht verfügbar — dann eben ohne Merken */ });
    return kette;
  }

  // Kapitel des Kurses (aus getCourse). Kapitel, die es nicht mehr gibt, fallen heraus.
  function noteCourse(bid, lids) {
    const all = [...new Set((lids || []).filter((l) => l != null).map(String))];
    if (!all.length) return Promise.resolve();
    return aendern(bid, (e) => {
      if (e.all && e.all.length === all.length && e.all.every((l, i) => l === all[i])) return false;
      e.all = all;
      for (const l of Object.keys(e.seen)) if (!all.includes(l)) delete e.seen[l];
      return true;
    });
  }

  // Rohe getCourse-Antwort: Kapitel und, wo sie es nennt, gleich deren Videos.
  function noteCourseText(bid, body) {
    const V = self.RepCheckVideoSources;
    const c = V ? V.chessableCourse(body) : null;
    if (!c || !c.chapters.length) return Promise.resolve();
    noteCourse(bid, c.chapters.map((x) => x.lid));
    return aendern(bid, (e) => {
      let neu = false;
      for (const x of c.chapters) {
        const wert = x.known ? (x.vimeoId || 0) : undefined;
        if (wert === undefined || e.seen[x.lid] === wert) continue;
        e.seen[x.lid] = wert; neu = true;
      }
      return neu;
    });
  }

  function saveList(bid, courseText, lists, title) {
    try {
      const V = self.RepCheckVideoSources;
      const list = V && courseText ? V.chessableList(bid, courseText, lists, title) : null;
      if (!list || !list.chapters.some((c) => c.seen)) return;
      chrome.runtime.sendMessage({ type: 'rc-video', action: 'courseListSave', list }, () => { void chrome.runtime.lastError; });
    } catch (e) { /* nur Beiwerk — „Kurs holen" läuft weiter */ }
  }

  // Eine getList-Antwort: Kapitel mit oder ohne Video. Nur eine echte Kapitelliste zählt — eine Fehlerantwort heißt nicht
  // „kein Video".
  function noteList(bid, lid, body) {
    const V = self.RepCheckVideoSources;
    if (!V || lid == null) return Promise.resolve();
    let wert;
    try {
      const o = typeof body === 'string' ? JSON.parse(body) : body;
      const l = o && (o.list || o.List);
      if (!l || !Array.isArray(l.data || l.Data)) return Promise.resolve();
      const v = V.chessableListVideo(o);
      wert = v ? String(v.vimeoId) : 0;
    } catch (e) { return Promise.resolve(); }
    return aendern(bid, (e) => {
      if (e.seen[lid] === wert) return false;
      e.seen[lid] = wert;
      return true;
    });
  }

  // Gesamtzahl der Videos oder null, solange nicht jedes Kapitel gesehen wurde. Verschiedene Videos zählen — RookHub legt
  // dasselbe Video zweier Kapitel nur einmal ab.
  function totalOf(e) {
    if (!e || !Array.isArray(e.all) || !e.all.length || !e.seen) return null;
    if (!e.all.every((l) => l in e.seen)) return null;
    return new Set(e.all.map((l) => e.seen[l]).filter(Boolean)).size;
  }

  // Was an der Kachel steht: null = nichts, sonst { saved, total|null }.
  function anzeige(saved, total) {
    if (typeof saved !== 'number') return null;                      // RookHub kennt die Angabe nicht
    if (total != null && saved > total) total = null;                // Kurs hat sich geändert: nichts Falsches behaupten
    if (total == null) return saved > 0 ? { saved, total: null } : null;
    return total > 0 ? { saved, total } : null;
  }

  async function fetchCounts() {
    const cfg = await readConfig();
    if (!cfg || !cfg.url || !cfg.token) return null;
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({
          type: 'rookhub-fetch',
          url: String(cfg.url).replace(/\/$/, '') + '/api/extension/videos/courses?source=chessable',
          method: 'GET',
          headers: { 'Authorization': 'Bearer ' + cfg.token, 'Accept': 'application/json' },
          expect: 'json',
        }, (resp) => {
          if (chrome.runtime.lastError || !resp || !resp.ok || !resp.body || !Array.isArray(resp.body.items)) return resolve(null);
          resolve(new Map(resp.body.items.filter((i) => i && i.courseId != null).map((i) => [String(i.courseId), { count: Number(i.count) || 0, total: Number.isInteger(i.total) ? i.total : null }])));
        });
      } catch (e) { resolve(null); }
    });
  }

  // Zahlen des laufenden Startseiten-Besuchs. load() holt sie einmal; reset() (Startseite verlassen) lässt den nächsten Besuch
  // neu holen — nach dem Sichern eines Videos stimmt der Stand so beim nächsten Laden.
  let geladen = false, counts = null, totals = {};
  async function load() {
    if (geladen) return false;
    geladen = true;
    const c = await fetchCounts();
    totals = c ? await storageGet() : {};
    counts = c;
    return !!c;
  }
  function reset() { geladen = false; }
  function forCourse(bid) {
    if (!counts) return null;
    const c = counts.get(String(bid)) || { count: 0, total: null };
    return anzeige(c.count, c.total != null && c.total >= c.count ? c.total : totalOf(totals[bid]));
  }

  // ─── Export ──────────────────────────────────────────────────────────
  (self.RepCheckActivity = self.RepCheckActivity || {}).videoCount = {
    init(deps) { ({ readConfig, now } = deps); },
    noteCourse, noteCourseText, noteList, saveList, totalOf, anzeige, load, reset, forCourse,
  };
})();
