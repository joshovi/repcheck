// Reine Helfer für „Videos sichern" (v1.87.0): Vimeo-Player-Config lesen, HLS-Master und
// Media-Playlists parsen, Variante ≤ 1080p samt passender Audio-Spur wählen, Untertitel ordnen, Bytes in Stücke ≤ 8 MiB
// schneiden und beim Fortsetzen den Einstieg (Segment + zu überspringende Bytes) aus den empfangenen Bytes bestimmen.
// Keine Seiteneffekte; geladen im Hintergrund (importScripts bzw. background.scripts) und in den Node-Tests.
(function (root) {
  'use strict';

  const MAX_CHUNK = 8 * 1024 * 1024;
  const MAX_HEIGHT = 1080;

  // ---- Pausier-Schutz (v1.88.6): unerwartete Antworten der Anbieter-Seite (Vimeo) erkennen ----
  // classifyResponse → null (in Ordnung) oder { reason, block, retry }:
  //   block  = sofort die ganze Warteschlange anhalten, KEINE Wiederholung (401/403/429, HTML, Prüfseite, Login-Umleitung);
  //   retry  = höchstens eine Wiederholung nach kurzer Pause (nur 5xx; Netzfehler entscheidet der Aufrufer);
  //   sonst  = dieses Video scheitert ohne Wiederholung (404/410, leer, ungültig, falscher Content-Type).
  // kind: 'json' (Player-Config), 'm3u8' (Playlists), 'text' (Untertitel), 'bytes' (Segmente).
  const CHALLENGE_RE = /cf-chl|challenge-platform|cf-turnstile|captcha|just a moment|attention required|checking your browser/i;
  const LOGIN_RE = /\/(log[-_]?in|sign[-_]?in|auth|session)(\/|\?|$)/i;
  function classifyResponse(r) {
    const status = Number(r && r.status) || 0;
    const ct = String((r && r.contentType) || '').toLowerCase();
    const kind = (r && r.kind) || 'text';
    const text = r && typeof r.text === 'string' ? r.text : '';
    const htmlish = /text\/html|application\/xhtml/.test(ct) || /^\s*(<!doctype html|<html|<head|<body)/i.test(text);
    if (r && r.redirected && LOGIN_RE.test(String(r.finalUrl || ''))) return { reason: 'login', block: true, retry: false };
    if (status === 401 || status === 403 || status === 429) return { reason: htmlish && CHALLENGE_RE.test(text) ? 'challenge' : 'http', block: true, retry: false };
    if (status >= 500) return { reason: 'http', block: false, retry: true };
    if (status < 200 || status >= 300) return { reason: 'http', block: false, retry: false };
    if (htmlish) return { reason: CHALLENGE_RE.test(text) ? 'challenge' : 'html', block: true, retry: false };
    if (kind === 'bytes') {
      if (/^text\/|json/.test(ct)) return { reason: 'content_type', block: false, retry: false };
      if (!(Number(r.byteLength) > 0)) return { reason: 'empty', block: false, retry: false };
      return null;
    }
    if (kind === 'json') {
      if (!text.trim()) return { reason: 'empty', block: false, retry: false };
      try { JSON.parse(text); } catch (e) { return { reason: 'json', block: false, retry: false }; }
      return null;
    }
    if (kind === 'm3u8') {
      if (!text.trim()) return { reason: 'empty', block: false, retry: false };
      if (!/^\s*#EXTM3U/.test(text)) return { reason: 'format', block: false, retry: false };   // \s deckt auch ein BOM ab
    }
    return null;
  }

  /** Adresse ohne Query und ohne Signatur-Teile im Pfad (exp=…~acl=…~hmac=…). */
  function cleanUrl(u) {
    return String(u || '').replace(/[?#].*$/, '').replace(/\b(exp|acl|hmac|token|signature|sig|policy|key-pair-id)=[^/~\s]*/gi, '$1=…').slice(0, 300);
  }
  /** Antwortanfang für die Meldung an RookHub: ≤ 2000 Zeichen, ohne E-Mail-/IP-Adressen, Query-Strings, Signaturen, Cookies/Token. */
  function cleanSnippet(s) {
    return String(s || '').slice(0, 6000)
      .replace(/(https?:\/\/[^\s"'<>?]+)\?[^\s"'<>]*/gi, '$1?…')
      .replace(/\b(exp|acl|hmac|token|access_token|signature|sig|policy|key-pair-id|session|cookie|set-cookie|authorization)(["']?\s*[=:]\s*["']?)[^\s"'&;,<>~]+/gi, '$1$2…')
      .replace(/Bearer\s+[A-Za-z0-9._~+\/=-]+/gi, 'Bearer …')
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<email>')
      .replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, '<ip>')
      .replace(/\s+/g, ' ').trim().slice(0, 2000);
  }
  /** Retry-After (Sekunden oder HTTP-Datum) → Sekunden; fehlt/unlesbar → null. */
  function retryAfterSec(v, nowMs) {
    if (v == null || v === '') return null;
    const n = Number(v);
    if (Number.isFinite(n) && n >= 0) return Math.ceil(n);
    const d = Date.parse(String(v));
    return Number.isFinite(d) ? Math.max(0, Math.ceil((d - (nowMs || Date.now())) / 1000)) : null;
  }

  function resolveUrl(ref, base) {
    try { return new URL(String(ref).trim(), base).href; } catch (e) { return null; }
  }

  // Attributliste einer #EXT-X-…-Zeile: KEY=VALUE, Werte in Anführungszeichen dürfen Kommas enthalten.
  function parseAttrs(s) {
    const out = {};
    const re = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;
    let m;
    while ((m = re.exec(String(s || '')))) {
      let v = m[2];
      if (v.length >= 2 && v[0] === '"' && v[v.length - 1] === '"') v = v.slice(1, -1);
      out[m[1]] = v;
    }
    return out;
  }

  // "<länge>[@<start>]" → { length, offset|null }
  function parseByteRange(s) {
    const m = /^\s*(\d+)(?:@(\d+))?\s*$/.exec(String(s || ''));
    if (!m) return null;
    return { length: Number(m[1]), offset: m[2] != null ? Number(m[2]) : null };
  }

  /** Master-Playlist → { variants: [{ url, width, height, bandwidth, audio }], audio: { group: [{ url, name, lang, isDefault }] } } */
  function parseMaster(text, baseUrl) {
    const lines = String(text || '').replace(/\r/g, '').split('\n');
    const variants = [];
    const audio = {};
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i].trim();
      if (ln.startsWith('#EXT-X-MEDIA:')) {
        const a = parseAttrs(ln.slice(13));
        if (a.TYPE === 'AUDIO' && a.URI) {
          const g = a['GROUP-ID'] || '';
          (audio[g] = audio[g] || []).push({ url: resolveUrl(a.URI, baseUrl), name: a.NAME || '', lang: a.LANGUAGE || '', isDefault: a.DEFAULT === 'YES' });
        }
      } else if (ln.startsWith('#EXT-X-STREAM-INF:')) {
        const a = parseAttrs(ln.slice(18));
        let uri = '';
        for (let j = i + 1; j < lines.length; j++) {
          const n = lines[j].trim();
          if (!n || n.startsWith('#')) continue;
          uri = n; i = j; break;
        }
        if (!uri) continue;
        const res = /^(\d+)x(\d+)$/.exec(a.RESOLUTION || '');
        variants.push({
          url: resolveUrl(uri, baseUrl), width: res ? Number(res[1]) : 0, height: res ? Number(res[2]) : 0,
          bandwidth: Number(a.BANDWIDTH) || 0, audio: a.AUDIO || null, codecs: a.CODECS || '',
        });
      }
    }
    return { variants, audio };
  }

  /** Beste Variante mit Höhe ≤ maxHeight (höchste Auflösung, dann Bitrate); gibt es keine, die kleinste. */
  function pickVariant(variants, maxHeight) {
    const lim = maxHeight || MAX_HEIGHT;
    const list = (variants || []).filter((v) => v && v.url);
    if (!list.length) return null;
    const ok = list.filter((v) => v.height && v.height <= lim);
    if (ok.length) return ok.slice().sort((a, b) => (b.height - a.height) || (b.bandwidth - a.bandwidth))[0];
    return list.slice().sort((a, b) => (a.height - b.height) || (a.bandwidth - b.bandwidth))[0];
  }

  /** Audio-Spur zur Variante (Gruppe der Variante; DEFAULT bevorzugt) oder null, wenn der Ton im Video steckt. */
  function pickAudio(master, variant) {
    if (!master || !variant || !variant.audio) return null;
    const g = master.audio[variant.audio] || [];
    return (g.find((a) => a.isDefault) || g[0] || null);
  }

  /**
   * Media-Playlist → { init: { url, offset, length }|null, segments: [{ url, offset, length, duration }], duration }.
   * offset/length null = ganze Datei. #EXT-X-BYTERANGE ohne Start setzt am Ende des vorigen Bereichs derselben URL fort.
   */
  function parseMedia(text, baseUrl) {
    const lines = String(text || '').replace(/\r/g, '').split('\n');
    let init = null;
    const segments = [];
    let dur = 0, pendingDur = null, pendingRange = null;
    const nextOffset = {};
    let encrypted = false;
    for (const raw of lines) {
      const ln = raw.trim();
      if (!ln) continue;
      if (ln.startsWith('#EXT-X-MAP:')) {
        const a = parseAttrs(ln.slice(11));
        const url = resolveUrl(a.URI, baseUrl);
        const br = a.BYTERANGE ? parseByteRange(a.BYTERANGE) : null;
        init = { url, offset: br ? (br.offset != null ? br.offset : 0) : null, length: br ? br.length : null };
      } else if (ln.startsWith('#EXTINF:')) {
        pendingDur = parseFloat(ln.slice(8)) || 0;
      } else if (ln.startsWith('#EXT-X-BYTERANGE:')) {
        pendingRange = parseByteRange(ln.slice(17));
      } else if (ln.startsWith('#EXT-X-KEY:')) {
        const a = parseAttrs(ln.slice(11));
        if (a.METHOD && a.METHOD !== 'NONE') encrypted = true;
      } else if (!ln.startsWith('#')) {
        const url = resolveUrl(ln, baseUrl);
        let offset = null, length = null;
        if (pendingRange) {
          length = pendingRange.length;
          offset = pendingRange.offset != null ? pendingRange.offset : (nextOffset[url] || 0);
          nextOffset[url] = offset + length;
        }
        segments.push({ url, offset, length, duration: pendingDur || 0 });
        dur += pendingDur || 0;
        pendingDur = null; pendingRange = null;
      }
    }
    return { init, segments, duration: dur, encrypted };
  }

  /** Alle Teile einer Spur in Ladereihenfolge: Init-Segment (falls vorhanden), dann die Segmente. */
  function trackParts(media) {
    if (!media) return [];
    return (media.init ? [Object.assign({ init: true }, media.init)] : []).concat(media.segments || []);
  }

  /** Range-Header für einen Teil oder null. */
  function rangeHeader(part) {
    if (!part || part.offset == null || part.length == null) return null;
    return 'bytes=' + part.offset + '-' + (part.offset + part.length - 1);
  }

  /**
   * Kennung einer Spur, um beim Fortsetzen sicherzugehen, dass es dieselben Bytes sind: die letzten vier Pfadteile der
   * Media-Playlist ohne Host und Query (Vimeo: <hash>/avf/<rendition>/media.m3u8 — davor stehen CDN-Name und die bei jedem
   * Config-Abruf neue Signatur) plus Teilezahl.
   */
  function streamKey(mediaUrl, partCount) {
    let p = String(mediaUrl || '');
    try { p = new URL(p).pathname; } catch (e) { p = p.split('?')[0]; }
    return p.split('/').filter(Boolean).slice(-4).join('/') + '#' + (partCount || 0);
  }

  /**
   * Fortsetzen: aus den Bytegrößen der schon geladenen Teile (partSizes, in Reihenfolge) und den beim Server
   * angekommenen Bytes (received) → { index, skip }: ab Teil index laden, davon die ersten skip Bytes verwerfen.
   * null, wenn received nicht durch die bekannten Größen abgedeckt ist (dann: von vorn laden und received überspringen).
   */
  function resumePoint(partSizes, received) {
    const r = Number(received) || 0;
    if (r <= 0) return { index: 0, skip: 0 };
    let sum = 0;
    const sizes = partSizes || [];
    for (let i = 0; i < sizes.length; i++) {
      const s = Number(sizes[i]);
      if (!(s >= 0)) return null;
      if (sum + s > r) return { index: i, skip: r - sum };
      sum += s;
    }
    if (sum === r) return { index: sizes.length, skip: 0 };
    return null;
  }

  /**
   * Puffer, der Bytes sammelt und Stücke von genau maxChunk Bytes (das letzte kleiner) abgibt. skip(n) verwirft die
   * nächsten n hereinkommenden Bytes (Fortsetzen mitten in einem Segment).
   */
  function createChunker(maxChunk) {
    const max = maxChunk || MAX_CHUNK;
    let parts = [], size = 0, toSkip = 0;
    function push(bytes) {
      let b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      if (toSkip > 0) {
        const n = Math.min(toSkip, b.length);
        b = b.subarray(n); toSkip -= n;
      }
      if (b.length) { parts.push(b); size += b.length; }
    }
    function take(n) {
      const out = new Uint8Array(n);
      let pos = 0;
      while (pos < n) {
        const p = parts[0];
        const k = Math.min(p.length, n - pos);
        out.set(p.subarray(0, k), pos);
        pos += k;
        if (k === p.length) parts.shift(); else parts[0] = p.subarray(k);
      }
      size -= n;
      return out;
    }
    return {
      push,
      skip(n) { toSkip += Math.max(0, Number(n) || 0); },
      get size() { return size; },
      get skipping() { return toSkip; },
      /** volle Stücke (je max Bytes); final=true gibt auch den Rest ab. */
      drain(final) {
        const out = [];
        while (size >= max) out.push(take(max));
        if (final && size > 0) out.push(take(size));
        return out;
      },
    };
  }

  /** Vimeo-Player-Config → { masterUrl, title, durationSec, height, textTracks } (wirft bei fehlendem HLS). */
  function readConfig(cfg) {
    const c = typeof cfg === 'string' ? JSON.parse(cfg) : cfg;
    const req = c && c.request;
    const hls = req && req.files && req.files.hls;
    if (!hls || !hls.cdns) {
      const err = new Error(req && req.files && req.files.dash ? 'no hls' : 'no stream in config');
      err.code = 'no_stream';
      throw err;
    }
    const cdnName = hls.default_cdn && hls.cdns[hls.default_cdn] ? hls.default_cdn : Object.keys(hls.cdns)[0];
    const cdn = hls.cdns[cdnName] || {};
    const masterUrl = cdn.avc_url || cdn.url;
    if (!masterUrl) { const err = new Error('no hls url'); err.code = 'no_stream'; throw err; }
    const v = c.video || {};
    return {
      masterUrl,
      title: typeof v.title === 'string' ? v.title : '',
      durationSec: Number(v.duration) || null,
      height: Number(v.height) || null,
      textTracks: Array.isArray(req.text_tracks) ? req.text_tracks : [],
    };
  }

  /** Untertitel: menschliche vor automatisch erzeugten, captions vor subtitles, höchstens max (Standard 5). */
  function pickTextTracks(tracks, max) {
    const list = (tracks || []).filter((t) => t && t.url);
    const auto = (t) => /autogen/i.test(String(t.lang || '')) || /ai_generated|auto/i.test(String(t.provenance || '')) ? 1 : 0;
    const seen = new Set();
    return list
      .map((t, i) => ({ t, i }))
      .sort((a, b) => (auto(a.t) - auto(b.t)) || ((a.t.kind === 'captions' ? 0 : 1) - (b.t.kind === 'captions' ? 0 : 1)) || (a.i - b.i))
      .map((x) => x.t)
      .filter((t) => { const l = String(t.lang || 'und'); if (seen.has(l)) return false; seen.add(l); return true; })
      .slice(0, max || 5)
      .map((t) => ({ lang: String(t.lang || 'und'), url: resolveUrl(t.url, 'https://player.vimeo.com/'), label: t.label || '' }));
  }

  /** Dauer aus Zahl (Sekunden) oder "h:mm:ss" / "mm:ss" → Sekunden; sonst null. */
  function parseTimeSec(v) {
    if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : null;
    const s = String(v == null ? '' : v).trim();
    if (!s) return null;
    if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
    const m = /^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(s);
    if (!m) return null;
    return (Number(m[1] || 0) * 3600) + Number(m[2]) * 60 + Number(m[3]);
  }

  /** Dauer passt (± max(3 s, 2 %)) — wie der Server prüft. */
  function durationOk(actual, expected) {
    if (!expected) return true;
    if (!actual) return false;
    return Math.abs(actual - expected) <= Math.max(3, 0.02 * expected);
  }

  /** Upload-Metadaten laut Vertrag zuschneiden (Längen, Typen, nur bekannte Felder). */
  function uploadBody(item, extra) {
    const s = (v, n) => (v == null || v === '' ? undefined : String(v).slice(0, n || 300));
    const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? undefined : Number(v));
    const b = {
      source: item.source,
      vimeoId: String(item.vimeoId || '').replace(/\D/g, ''),
      title: s(item.title || item.lessonTitle || item.chapterTitle || ('Vimeo ' + item.vimeoId), 300),
      courseId: s(item.courseId, 100), courseTitle: s(item.courseTitle),
      chapterId: s(item.chapterId, 100), chapterTitle: s(item.chapterTitle), chapterNo: num(item.chapterNo),
      lessonId: s(item.lessonId, 100), lessonTitle: s(item.lessonTitle), lessonNo: num(item.lessonNo),
      durationSec: num(extra && extra.durationSec != null ? extra.durationSec : item.durationSec),
      height: num(extra && extra.height),
      tracks: extra && extra.tracks ? extra.tracks : ['video', 'audio'],
    };
    if (Array.isArray(item.markers) && item.markers.length) {
      b.markers = item.markers.slice(0, 2000).map((m) => ({
        id: m.id != null ? String(m.id).slice(0, 100) : undefined,
        title: m.title ? String(m.title).slice(0, 300) : undefined,
        // null = Abschnitt ohne Zeitmarke → Feld weglassen (RookHub ≥ 1.18x: ohne Zeit; älteres RookHub: 0 wie bisher)
        startSec: m.startSec == null ? undefined : (Number(m.startSec) || 0),
        endSec: m.endSec != null && Number.isFinite(Number(m.endSec)) ? Number(m.endSec) : undefined,
      }));
    }
    for (const k of Object.keys(b)) if (b[k] === undefined) delete b[k];
    return b;
  }

  const api = {
    MAX_CHUNK, MAX_HEIGHT, resolveUrl, parseAttrs, parseByteRange, parseMaster, pickVariant, pickAudio, parseMedia,
    trackParts, rangeHeader, streamKey, resumePoint, createChunker, readConfig, pickTextTracks, parseTimeSec, durationOk,
    uploadBody, classifyResponse, cleanSnippet, cleanUrl, retryAfterSec,
  };
  root.RepCheckVimeoHls = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
