// Reine Helfer für „Videos sichern" (v1.87.0): woher kommt die Vimeo-Id eines Videos auf chessly.com (2.0 und
// old.chessly.com) und chessable.com, und welche Metadaten gehören dazu (Kurs, Kapitel, Lektion, Nummern, Varianten-Marken).
// Keine Abrufe, keine Seiteneffekte — die Antworten holt video-archiv-page.js, hier wird nur gelesen. IIFE: auf den
// Kursseiten teilen sich die Content-Scripts der Erweiterung EINE Welt, Top-Level-Namen würden kollidieren.
(function (root) {
  'use strict';

  const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
  const CHESSLY_API = 'https://cag.chessly.com/beta';
  const lower = (s) => String(s || '').toLowerCase();
  const name = (v) => (typeof v === 'string' ? v.trim() : '');
  const digits = (v) => { const s = String(v == null ? '' : v).trim(); return /^\d{3,}$/.test(s) ? s : null; };

  function json(input) {
    if (input == null) return null;
    if (typeof input !== 'string') return input;
    try { return JSON.parse(input); } catch (e) { return null; }
  }

  // ---- chessly.com (2.0) ----

  /** Pfad → { kind: 'openings'|'legacy', courseId, chapterId?, lessonId? } | null */
  function chesslyRef(pathname) {
    const p = String(pathname || '');
    let m = new RegExp('^/courses/(' + UUID + ')(?:/chapters/(' + UUID + ')(?:/studies/(' + UUID + '))?)?(?:/|$)').exec(p);
    if (m) return { kind: 'openings', courseId: lower(m[1]), chapterId: m[2] ? lower(m[2]) : null, lessonId: m[3] ? lower(m[3]) : null };
    m = new RegExp('^/non-opening-courses/(' + UUID + ')(?:/chapters/(' + UUID + ')(?:/lessons/(' + UUID + '))?)?(?:/|$)').exec(p);
    if (m) return { kind: 'legacy', courseId: lower(m[1]), chapterId: m[2] ? lower(m[2]) : null, lessonId: m[3] ? lower(m[3]) : null };
    return null;
  }

  const chesslyUrls = {
    openingCourse: (c) => CHESSLY_API + '/openings/courses/' + c,
    openingTree: (c) => CHESSLY_API + '/openings/courses/' + c + '/tree',
    openingVideo: (s) => CHESSLY_API + '/openings/courses/studies/' + s + '/video',
    legacyCourse: (c) => CHESSLY_API + '/legacy/courses/' + c,
    legacyChapters: (c) => CHESSLY_API + '/legacy/courses/' + c + '/chapters',
    legacyLessons: (ch) => CHESSLY_API + '/legacy/courses/chapters/' + ch + '/lessons',
    legacyLesson: (l) => CHESSLY_API + '/legacy/courses/lessons/' + l,
  };

  function courseTitle(input) {
    const j = json(input);
    return j && typeof j === 'object' ? name(j.name || j.title) || null : null;
  }

  /** /tree → Studies mit Video-Kachel: [{ chapterId, chapterTitle, chapterNo, lessonId, lessonTitle, lessonNo }] */
  function openingVideoStudies(treeInput) {
    const j = json(treeInput);
    const chs = j && (Array.isArray(j.chapters) ? j.chapters : Array.isArray(j) ? j : null);
    if (!chs) return [];
    const byIndex = (a, b) => (Number(a.index) || 0) - (Number(b.index) || 0);
    const out = [];
    chs.filter((c) => c && c.id).slice().sort(byIndex).forEach((ch, ci) => {
      (Array.isArray(ch.studies) ? ch.studies : []).filter((s) => s && s.id).slice().sort(byIndex).forEach((s, si) => {
        const tiles = Array.isArray(s.tiles) ? s.tiles : [];
        if (!tiles.some((t) => t && lower(t.kind) === 'video')) return;
        out.push({ chapterId: lower(ch.id), chapterTitle: name(ch.name), chapterNo: ci + 1, lessonId: lower(s.id), lessonTitle: name(s.name), lessonNo: si + 1 });
      });
    });
    return out;
  }

  /** studies/<id>/video bzw. legacy/courses/lessons/<id> → { vimeoId, durationSec } | null */
  function chesslyVideo(input) {
    const j = json(input);
    if (!j || typeof j !== 'object') return null;
    const id = digits(j.vimeoId) || digits(j.videoVimeoId) || digits(j.vimeoVideoId) || digits(j.VimeoVideoID)
      || (j.video && typeof j.video === 'object' ? digits(j.video.vimeoId) : null);
    if (!id) return null;
    const d = Number(j.durationSec != null ? j.durationSec : j.videoDurationSec);
    return { vimeoId: id, durationSec: Number.isFinite(d) && d > 0 ? d : null };
  }

  /** legacy: Kapitel + Lektionslisten → VIDEO-Lektionen [{ chapterId, chapterTitle, chapterNo, lessonId, lessonTitle, lessonNo }] */
  function legacyVideoLessons(chaptersInput, lessonsByChapter) {
    const chs = json(chaptersInput);
    if (!Array.isArray(chs)) return [];
    const out = [];
    chs.filter((c) => c && c.id).forEach((ch, ci) => {
      const raw = lessonsByChapter && (lessonsByChapter.get ? lessonsByChapter.get(lower(ch.id)) : lessonsByChapter[lower(ch.id)]);
      const ls = json(raw);
      if (!Array.isArray(ls)) return;
      ls.filter((l) => l && l.id).forEach((l, li) => {
        if (String(l.type || '').toUpperCase() !== 'VIDEO') return;
        out.push({ chapterId: lower(ch.id), chapterTitle: name(ch.name), chapterNo: ci + 1, lessonId: lower(l.id), lessonTitle: name(l.name), lessonNo: li + 1 });
      });
    });
    return out;
  }

  // ---- old.chessly.com ----

  /** Kurs-Objekt (pageProps.course oder direkt) → { courseId, courseTitle, items } mit VIDEO-Lektionen samt Vimeo-Id. */
  function oldChesslyVideos(input) {
    let j = json(input);
    if (j && j.props && j.props.pageProps) j = j.props.pageProps;
    if (j && j.pageProps) j = j.pageProps;
    const c = j && j.course ? j.course : j;
    if (!c || !c.ID || !Array.isArray(c.Modules)) return null;
    const ord = (x, i) => (Number.isFinite(Number(x.OrderIdx)) ? Number(x.OrderIdx) : i);
    const mods = c.Modules.filter((m) => m && m.ID).map((m, i) => ({ m, o: ord(m, i) })).sort((a, b) => a.o - b.o).map((x) => x.m);
    const items = [];
    mods.forEach((m, mi) => {
      const ls = (Array.isArray(m.Lessons) ? m.Lessons : []).filter((l) => l && l.ID).map((l, i) => ({ l, o: ord(l, i) })).sort((a, b) => a.o - b.o).map((x) => x.l);
      ls.forEach((l, li) => {
        if (l.IsPublished === false) return;
        const vid = digits(l.VimeoVideoID) || digits(l.VimeoVideoId) || digits(l.vimeoVideoId);
        if (!vid) return;
        items.push({
          source: 'chessly', vimeoId: vid, courseId: lower(c.ID), courseTitle: name(c.Name),
          chapterId: lower(m.ID), chapterTitle: name(m.Name), chapterNo: mi + 1,
          lessonId: lower(l.ID), lessonTitle: name(l.Name), lessonNo: li + 1, title: name(l.Name),
          durationSec: Number(l.VideoDurationSec || l.DurationSec) || null,
        });
      });
    });
    return { courseId: lower(c.ID), courseTitle: name(c.Name), items };
  }

  // ---- chessable.com ----

  /** Pfad → { bid, lid|null } | null (/course/<bid>[/<lid>]) */
  function chessableRef(pathname) {
    const m = /^\/course\/(\d+)(?:\/(\d+))?(?:\/|$)/.exec(String(pathname || ''));
    return m ? { bid: m[1], lid: m[2] || null } : null;
  }

  /** getCourse → { title, chapters: [{ lid, title, no }] } */
  function chessableCourse(input) {
    const j = json(input);
    const c = j && (j.course || j.Course);
    const data = c && (c.data || c.Data);
    if (!Array.isArray(data)) return null;
    const chapters = data.filter((x) => x && (x.id != null || x.Id != null)).map((x, i) => ({
      lid: String(x.id != null ? x.id : x.Id), title: name(x.title || x.name || x.Title || x.Name), no: i + 1,
    }));
    return { title: name(c.name || c.title || c.bookName) || null, chapters };
  }

  /**
   * getList (ein Kapitel) → { vimeoId, chapterTitle, courseTitle, markers } | null.
   * Video steht in list.videoInformation { providerId, providerName } bzw. list.video (Id als Text); die Varianten
   * (list.data[]) tragen videoStart/videoEnd — Zeitpunkte im Kapitelvideo (als Sekunden gelesen, „m:ss" ebenso).
   */
  function chessableListVideo(input) {
    const j = json(input);
    const l = j && (j.list || j.List);
    if (!l || typeof l !== 'object') return null;
    const vi = l.videoInformation && typeof l.videoInformation === 'object' ? l.videoInformation : null;
    let vimeoId = null;
    if (vi && (!vi.providerName || lower(vi.providerName) === 'vimeo')) vimeoId = digits(vi.providerId);
    if (!vimeoId && typeof l.video === 'string' && (!vi || lower(vi.providerName) === 'vimeo')) {
      const m = /(?:vimeo\.com\/(?:video\/)?)?(\d{6,})/.exec(l.video);
      vimeoId = m ? m[1] : null;
    }
    if (!vimeoId) return null;
    const markers = [];
    const parse = root.RepCheckVimeoHls ? root.RepCheckVimeoHls.parseTimeSec : (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
    for (const v of (Array.isArray(l.data) ? l.data : [])) {
      if (!v) continue;
      const start = parse(v.videoStart);
      if (start == null) continue;
      const end = parse(v.videoEnd);
      markers.push({ id: v.id != null ? String(v.id) : undefined, title: name(v.name) || undefined, startSec: start, endSec: end != null && end > start ? end : undefined });
    }
    // Ohne echte Zeitmarken (gemeldet 20.12.2026: Kurs 207313, alle Varianten videoStart 0) → Abschnitte OHNE Zeit, in
    // Kursreihenfolge; startSec fehlt dann im Upload, RookHub zeigt sie nicht bei 0:00 (v1.88.3).
    if (markers.length > 1 && markers.every((m) => m.startSec === markers[0].startSec)) {
      for (const m of markers) { m.startSec = null; m.endSec = undefined; }
    } else {
      markers.sort((a, b) => a.startSec - b.startSec);
      // Ende fehlt → Start des nächsten Abschnitts (der letzte endet mit dem Video).
      for (let i = 0; i < markers.length - 1; i++) {
        if (markers[i].endSec == null && markers[i + 1].startSec > markers[i].startSec) markers[i].endSec = markers[i + 1].startSec;
      }
    }
    // Dauer (v1.88.8): Chessables getList hat in den bisher gesehenen Antworten KEINE Videodauer (videoInformation nur
    // providerId/providerName/id); falls ein Feld auftaucht, wird es genommen, sonst zählt die Dauer erst, wenn das Video an
    // der Reihe ist (Vimeo-Config). Kein zusätzlicher Abruf nur für die Dauer.
    const dur = [vi && vi.duration, vi && vi.durationSec, vi && vi.length, l.videoDuration, l.videoDurationSec].map(Number).find((d) => Number.isFinite(d) && d > 0);
    const out = { vimeoId, chapterTitle: name(l.title) || null, courseTitle: name(l.name) || null, markers };
    if (dur) out.durationSec = dur;
    return out;
  }

  // ---- Seite: eingebettetes Vimeo-Video (Rückfall, wenn die API nichts liefert) ----
  function vimeoIdFromSrc(src) {
    const m = /player\.vimeo\.com\/video\/(\d{6,})/.exec(String(src || ''));
    return m ? m[1] : null;
  }

  const api = {
    CHESSLY_API, chesslyRef, chesslyUrls, courseTitle, openingVideoStudies, chesslyVideo, legacyVideoLessons,
    oldChesslyVideos, chessableRef, chessableCourse, chessableListVideo, vimeoIdFromSrc,
  };
  root.RepCheckVideoSources = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
