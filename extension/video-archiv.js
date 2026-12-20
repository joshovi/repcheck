// „Videos sichern" (v1.87.0, braucht RookHub ≥ 1.178.0): lädt Vimeo-Videos von chessly.com und
// chessable.com über den Browser und schickt die Bytes an RookHub (VIDEO-ARCHIV-API-VERTRAG: /api/extension/videos/…).
//
// Ablauf je Video (immer nur EINES gleichzeitig, Warteschlange in chrome.storage.local „rcVideoArchiv"):
//   1. Referer-Regel setzen (declarativeNetRequest, Session-Regel nur für Anfragen ohne Tab = die der Erweiterung, nur
//      vimeo.com/vimeocdn.com/akamaized.net) — Vimeo liefert die Player-Config sonst nicht (Domain-Sperre der Kurs-Anbieter).
//   2. player.vimeo.com/video/<id>/config → HLS-Master → beste Variante ≤ 1080p + Audio-Spur → Media-Playlists.
//   3. POST uploads (Metadaten); fertig vorhanden → überspringen; offener Upload → fortsetzen (s. u.).
//   4. Untertitel (menschliche vor automatischen) als VTT.
//   5. Segmente beider Spuren nach Spielzeit geordnet laden, gebremst 1:1 zur Spielzeit (lib/video-pacing.js, Vorlauf
//      15 s), je Spur in Stücken ≤ 8 MiB per PUT …/tracks/<spur>?offset= hochladen (Upload läuft ungebremst nebenher).
//   6. POST complete, Status pollen bis done/failed.
// Fortsetzen (Neustart des Browsers/Workers): der Stand (uploadId, Spur-Kennung, Bytegröße jedes geladenen Teils, gesendete
// Bytes) liegt in „rcVideoArchiv". POST uploads liefert die beim Server angekommenen Bytes je Spur; daraus bestimmt
// resumePoint das Segment und die zu überspringenden Bytes. Passt die Spur-Kennung nicht (andere Rendition) oder fehlt der
// lokale Stand, wird der Upload verworfen und das Video neu begonnen — lieber neu als ein Strom mit falschen Bytes.
(function (root) {
  'use strict';

  const STATE_KEY = 'rcVideoArchiv';
  const RULE_ID = 9417;
  const KEEP = 30;                    // so viele erledigte/fehlgeschlagene Einträge bleiben in der Liste
  const MAX_UPLOAD_BACKLOG = 3;       // höchstens so viele 8-MiB-Stücke je Spur warten auf den Upload
  const POLL_MS = 3000;
  const POLL_MAX_MS = 30 * 60 * 1000;
  const VIMEO_DOMAINS = ['vimeo.com', 'vimeocdn.com', 'akamaized.net'];
  const DEFAULT_URL = 'https://rookhub.oberschmid.homes';   // Standard-Instanz wie lib/rookhub-client.js (test/rookhub-client.test.js)
  // Fähigkeits-Abfrage (v1.87.0): hat die verbundene RookHub-Instanz die Video-Endpunkte (ab 1.178.0) und einen Speicherort?
  // Ergebnis je Instanz+Token gemerkt, damit nicht jeder Seitenaufruf fragt.
  const AVAIL_KEY = 'rcVideoAvailable';
  const AVAIL_YES_MS = 6 * 60 * 60 * 1000;   // vorhanden: 6 h merken
  const AVAIL_NO_MS = 30 * 60 * 1000;        // fehlt (404/405/503 videos_not_configured/401): 30 min
  const AVAIL_ERR_MS = 2 * 60 * 1000;        // Netz/sonstiger Status: bald erneut

  function emptyState() { return { running: false, queue: [], current: null, done: [], errors: [] }; }
  const keyOf = (it) => String(it.source) + ':' + String(it.vimeoId);
  const uploadPath = (id) => '/api/extension/videos/uploads/' + encodeURIComponent(id);

  function createVideoArchiv(env) {
    const Hls = env.Hls, Pacing = env.Pacing;
    const sleep = env.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    const now = env.now || (() => Date.now());
    let busy = false;
    let again = false;           // run() kam, während ein Lauf noch endete → danach erneut prüfen (v1.88.3)
    let cancel = null;           // 'current' | 'all' | 'pause' | null
    let lastSave = 0;

    async function load() {
      const st = await env.storeGet(STATE_KEY);
      return Object.assign(emptyState(), st || {});
    }
    async function save(st) { lastSave = now(); await env.storeSet({ [STATE_KEY]: JSON.parse(JSON.stringify(st)) }); }
    async function saveSoon(st) { if (now() - lastSave >= 1000) await save(st); }

    // ---- RookHub ----
    async function rookhub(method, path, opts) {
      const cfg = await env.rookhubConfig();
      if (!cfg || !cfg.url || !cfg.token) throw Object.assign(new Error('not connected to RookHub'), { code: 'not_connected' });
      const base = String(cfg.url).replace(/\/+$/, '');
      if (!/^https:\/\//i.test(base) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(base)) throw new Error('rookhub url must be https');
      const o = opts || {};
      const headers = { Authorization: 'Bearer ' + cfg.token, Accept: 'application/json' };
      let body;
      if (o.bytes) { headers['Content-Type'] = 'application/octet-stream'; body = o.bytes; }
      else if (o.text != null) { headers['Content-Type'] = o.contentType || 'text/plain'; body = o.text; }
      else if (o.json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(o.json); }
      let attempt = 0;
      for (;;) {
        attempt++;
        let res;
        try {
          res = await env.fetch(base + path, { method, headers, body, credentials: 'omit' });
        } catch (e) {
          if (attempt >= 5) throw e;
          await sleep(Math.min(30000, 5000 * attempt));
          continue;
        }
        const text = await res.text();
        let data = null;
        try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
        if (res.status === 429 && attempt < 8) {
          const ra = Number(res.headers && res.headers.get && res.headers.get('Retry-After'));
          await sleep((Number.isFinite(ra) && ra > 0 ? ra : 10) * 1000);
          continue;
        }
        if ([502, 503, 504].includes(res.status) && attempt < 6) { await sleep(Math.min(30000, 5000 * attempt)); continue; }
        if (res.status === 401) throw Object.assign(new Error('RookHub: token invalid (401)'), { code: 'auth' });
        if (!res.ok) {
          const err = new Error('RookHub ' + method + ' ' + path.split('?')[0] + ': ' + ((data && data.message) || ('HTTP ' + res.status)));
          err.status = res.status; err.code = data && data.code; err.data = data;
          throw err;
        }
        return data;
      }
    }

    // ---- Vimeo ----
    async function vimeo(url, opts) {
      const o = opts || {};
      let attempt = 0;
      for (;;) {
        attempt++;
        let res;
        try {
          const headers = {};
          if (o.range) headers.Range = o.range;
          res = await env.fetch(url, { method: 'GET', headers, credentials: 'omit', cache: 'no-store' });
        } catch (e) {
          if (attempt >= 4) throw e;
          await sleep(3000 * attempt);
          continue;
        }
        if (res.ok) return o.bytes ? new Uint8Array(await res.arrayBuffer()) : res.text();
        if ([429, 500, 502, 503, 504].includes(res.status) && attempt < 5) { await sleep(Math.min(30000, 4000 * attempt)); continue; }
        const err = new Error('Vimeo HTTP ' + res.status);
        err.status = res.status;
        if (res.status === 403 || res.status === 410) err.code = 'forbidden';
        throw err;
      }
    }

    // ---- Schon auf RookHub (von jemand anderem geladen)? Dann ohne Download übernehmen (v1.87.0) ----
    // GET lookup → { available, mine, durationSec?, needsProof }. mine → nichts tun. available → Nachweis, dass dieser Nutzer
    // selbst Zugriff hat: SHA-256 des ERSTEN Teils der gewählten Video-Spur (mit #EXT-X-MAP das Init-Segment = die ersten Bytes
    // des hochgeladenen Video-Stroms; firstSegmentBytes nennt die Länge) + Dauer → POST claim. Jeder Fehler (403 falscher
    // Nachweis, 404, Endpunkt fehlt bei älterem RookHub, Netz) → null = normal laden und hochladen.
    async function sha256Hex(bytes) {
      if (env.sha256) return env.sha256(bytes);
      const subtle = (root.crypto && root.crypto.subtle) || (globalThis.crypto && globalThis.crypto.subtle);
      if (!subtle) throw new Error('no crypto.subtle');
      const h = new Uint8Array(await subtle.digest('SHA-256', bytes));
      return Array.from(h, (b) => (b < 16 ? '0' : '') + b.toString(16)).join('');
    }

    // Liegt das Video schon im eigenen Konto, schickt ein erneutes Sichern nur die Metadaten (Titel, Abschnitte) über claim —
    // RookHub aktualisiert damit das eigene Video (v1.88.3; ältere Instanzen antworten „schon vorhanden" ohne Änderung).
    async function refreshMeta(item) {
      try { await rookhub('POST', '/api/extension/videos/claim', { json: Hls.uploadBody(item) }); return true; } catch (e) { return false; }
    }

    async function tryClaim(st, item, streams, body, totalSec) {
      let lk;
      try {
        lk = await rookhub('GET', '/api/extension/videos/lookup?source=' + encodeURIComponent(item.source) + '&vimeoId=' + encodeURIComponent(body.vimeoId));
      } catch (e) { return null; }
      if (!lk) return null;
      if (lk.mine) { await refreshMeta(item); return { videoId: lk.videoId || null, skipped: true }; }
      if (!lk.available) return null;
      const cur = st.current;
      cur.phase = 'claim';
      await save(st);
      try {
        const first = streams.tracks.video.parts[0];
        let bytes = await vimeo(first.url, { bytes: true, range: Hls.rangeHeader(first) });
        if (first.length != null && bytes.length > first.length && !first.offset) bytes = bytes.subarray(0, first.length);
        const proof = { firstSegmentSha256: await sha256Hex(bytes), firstSegmentBytes: bytes.length, durationSec: totalSec || lk.durationSec || undefined };
        const r = await rookhub('POST', '/api/extension/videos/claim', { json: Object.assign({}, body, { proof }) });
        return { videoId: (r && r.videoId) || null, claimed: true };
      } catch (e) {
        if (e && e.code === 'cancelled') throw e;
        return null;
      }
    }

    async function resolveStreams(vimeoId) {
      const conf = Hls.readConfig(await vimeo('https://player.vimeo.com/video/' + encodeURIComponent(vimeoId) + '/config'));
      const master = Hls.parseMaster(await vimeo(conf.masterUrl), conf.masterUrl);
      const v = Hls.pickVariant(master.variants);
      if (!v) throw new Error('no video variant');
      const a = Hls.pickAudio(master, v);
      const tracks = {};
      for (const [name, url] of [['video', v.url], ['audio', a && a.url]]) {
        if (!url) continue;
        const media = Hls.parseMedia(await vimeo(url), url);
        if (media.encrypted) throw new Error('encrypted stream (DRM) – not supported');
        const parts = Hls.trackParts(media);
        if (!parts.length) throw new Error('empty playlist (' + name + ')');
        tracks[name] = { url, parts, key: Hls.streamKey(url, parts.length), duration: media.duration };
      }
      return { conf, tracks, height: v.height || conf.height || null };
    }

    // ---- ein Video ----
    async function processCurrent(st) {
      const cur = st.current;
      const item = cur.item;
      // Nach einem Fehler erneut versucht: den gemerkten Upload-Stand übernehmen (Fortsetzen statt neu).
      if (!cur.uploadId && item._resume && item._resume.uploadId) { cur.uploadId = item._resume.uploadId; cur.tracks = item._resume.tracks; }
      cur.phase = 'config'; cur.error = null;
      await save(st);
      await env.dnrSet(item.referer || 'https://chessly.com/');

      let streams = await resolveStreams(item.vimeoId);
      const trackNames = Object.keys(streams.tracks);
      const totalSec = item.durationSec || streams.conf.durationSec || streams.tracks.video.duration || 0;
      cur.totalSec = totalSec;
      cur.height = streams.height;
      const body = Hls.uploadBody(item, { durationSec: totalSec || undefined, height: streams.height || undefined, tracks: trackNames });

      const geteilt = await tryClaim(st, item, streams, body, totalSec);
      if (geteilt) return geteilt;
      cur.phase = 'config';

      let up = await rookhub('POST', '/api/extension/videos/uploads', { json: body });
      if (up && (up.alreadyExists || up.state === 'done')) return { videoId: up.videoId || null, skipped: true };
      if (up && up.state === 'failed') {
        await rookhub('DELETE', uploadPath(up.uploadId)).catch(() => null);
        up = await rookhub('POST', '/api/extension/videos/uploads', { json: body });
      }
      if (up && up.state === 'processing') return pollDone(st, up.uploadId);

      // Fortsetzen oder neu?
      const received = Object.assign({}, (up && up.received) || {});
      const sameUpload = !!cur.uploadId && cur.uploadId === up.uploadId;
      let neu = false;
      for (const t of trackNames) {
        const rec = Number(received[t]) || 0;
        const saved = sameUpload && cur.tracks && cur.tracks[t];
        if (rec > 0 && (!saved || saved.key !== streams.tracks[t].key)) neu = true;
      }
      if (neu) {
        await rookhub('DELETE', uploadPath(up.uploadId)).catch(() => null);
        up = await rookhub('POST', '/api/extension/videos/uploads', { json: body });
      }
      const tracksState = {};
      for (const t of trackNames) {
        const rec = neu ? Number(((up && up.received) || {})[t]) || 0 : Number(received[t]) || 0;
        const saved = !neu && sameUpload && cur.tracks && cur.tracks[t];
        const sizes = saved && Array.isArray(saved.sizes) ? saved.sizes.slice() : [];
        let rp = Hls.resumePoint(sizes, rec);
        if (!rp) rp = { index: 0, skip: rec };      // Größen fehlen: von vorn laden, die schon angekommenen Bytes verwerfen
        tracksState[t] = { key: streams.tracks[t].key, sizes, sent: rec, from: rp.index, skip: rp.skip, parts: streams.tracks[t].parts.length };
      }
      cur.uploadId = up.uploadId;
      cur.tracks = tracksState;
      cur.resumed = !neu && trackNames.some((t) => tracksState[t].sent > 0);
      cur.bytesSent = trackNames.reduce((s, x) => s + (tracksState[x].sent || 0), 0);
      cur.phase = 'subtitles';
      await save(st);

      // Untertitel
      const have = new Set((up && up.subtitles) || []);
      for (const tt of Hls.pickTextTracks(streams.conf.textTracks, 5)) {
        if (have.has(tt.lang)) continue;
        try {
          const vtt = await vimeo(tt.url);
          const ohneBom = vtt.charCodeAt(0) === 0xFEFF ? vtt.slice(1) : vtt;
          if (!/^WEBVTT/.test(ohneBom) || vtt.length > 2 * 1024 * 1024) continue;
          await rookhub('PUT', uploadPath(cur.uploadId) + '/subtitles?lang=' + encodeURIComponent(tt.lang), { text: vtt, contentType: 'text/vtt' });
        } catch (e) {
          if (e && e.code === 'auth') throw e;
          /* Untertitel sind Kür — das Video geht trotzdem */
        }
      }

      // Bild + Ton laden (gebremst) und hochladen (ungebremst)
      cur.phase = 'download';
      const chunkers = {}, backlog = {};
      const pending = {};
      let uploadError = null;
      for (const t of trackNames) {
        chunkers[t] = Hls.createChunker(Hls.MAX_CHUNK);
        chunkers[t].skip(tracksState[t].skip);
        pending[t] = Promise.resolve();
        backlog[t] = 0;
      }
      const putChunk = (t, bytes) => {
        backlog[t]++;
        pending[t] = pending[t].then(async () => {
          if (uploadError) return;
          try {
            const ts = cur.tracks[t];
            const r = await rookhub('PUT', uploadPath(cur.uploadId) + '/tracks/' + t + '?offset=' + ts.sent, { bytes });
            const rec = Number(r && r.received);
            ts.sent = Number.isFinite(rec) ? rec : ts.sent + bytes.length;
            cur.bytesSent = trackNames.reduce((s, x) => s + (cur.tracks[x].sent || 0), 0);
            await saveSoon(st);
          } catch (e) { uploadError = uploadError || e; }
          finally { backlog[t]--; }
        });
      };

      const order = Pacing.schedule(Object.fromEntries(trackNames.map((t) => [t, streams.tracks[t].parts])),
        Object.fromEntries(trackNames.map((t) => [t, tracksState[t].from])));
      const loadedTo = {};
      for (const t of trackNames) loadedTo[t] = Pacing.startOf(streams.tracks[t].parts, tracksState[t].from);
      const startPos = Math.min(...trackNames.map((t) => loadedTo[t]));
      const pacer = Pacing.createPacer({ leadSec: Pacing.DEFAULT_LEAD_SEC, now });
      pacer.start(startPos);   // Uhr ab Fortsetzung neu messen
      cur.loadedSec = startPos;
      cur.partsTotal = trackNames.reduce((s, t) => s + cur.tracks[t].parts, 0);
      const abbruch = () => { if (cancel) throw Object.assign(new Error('cancelled'), { code: 'cancelled' }); };

      for (const step of order) {
        abbruch();
        if (uploadError) throw uploadError;
        // Spielzeit-Bremse: das Ende des Teils darf der Uhr höchstens um den Vorlauf voraus sein; in kurzen Schritten
        // warten, damit Abbrechen sofort greift.
        for (let w = pacer.waitMs(step.endSec); w > 0; w = pacer.waitMs(step.endSec)) {
          await sleep(Math.min(w, 1000));
          abbruch();
        }
        while (backlog[step.track] >= MAX_UPLOAD_BACKLOG && !uploadError) await sleep(200);
        let part = streams.tracks[step.track].parts[step.index];
        let bytes;
        try {
          bytes = await vimeo(part.url, { bytes: true, range: Hls.rangeHeader(part) });
        } catch (e) {
          if (e.code !== 'forbidden') throw e;
          // Signierte Adressen abgelaufen (lange Videos): Config und Playlists neu holen, gleiche Spur verlangen.
          const frisch = await resolveStreams(item.vimeoId);
          for (const t of trackNames) {
            if (!frisch.tracks[t] || frisch.tracks[t].key !== streams.tracks[t].key) throw new Error('stream changed while loading');
          }
          streams = frisch;
          part = streams.tracks[step.track].parts[step.index];
          bytes = await vimeo(part.url, { bytes: true, range: Hls.rangeHeader(part) });
        }
        if (part.length != null && bytes.length !== part.length) {
          // Server ignorierte den Range-Header? Nur beim Bereich ab 0 lässt sich das retten.
          if (bytes.length > part.length && !part.offset) bytes = bytes.subarray(0, part.length);
          else throw new Error('segment size ' + bytes.length + ' != ' + part.length);
        }
        const ts = cur.tracks[step.track];
        ts.sizes[step.index] = bytes.length;
        ts.from = step.index + 1;
        chunkers[step.track].push(bytes);
        for (const c of chunkers[step.track].drain(false)) putChunk(step.track, c);
        loadedTo[step.track] = step.endSec;
        cur.loadedSec = Math.min(...trackNames.map((t) => loadedTo[t]));
        cur.partsDone = trackNames.reduce((s, t) => s + cur.tracks[t].from, 0);
        cur.etaSec = Pacing.remainingSec(totalSec, cur.loadedSec);
        await saveSoon(st);
        await sleep(50 + Math.floor(Math.random() * 150));   // kleine Pause zwischen Segmenten
      }
      for (const t of trackNames) for (const c of chunkers[t].drain(true)) putChunk(t, c);
      await Promise.all(trackNames.map((t) => pending[t]));
      if (uploadError) throw uploadError;
      cur.phase = 'processing'; cur.etaSec = 0;
      await save(st);
      await rookhub('POST', uploadPath(cur.uploadId) + '/complete', { json: {} });
      return pollDone(st, cur.uploadId);
    }

    async function pollDone(st, uploadId) {
      const t0 = now();
      st.current.phase = 'processing';
      await save(st);
      while (now() - t0 < POLL_MAX_MS) {
        await sleep(POLL_MS);
        if (cancel) throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
        const s = await rookhub('GET', uploadPath(uploadId));
        if (s && s.state === 'done') return { videoId: s.videoId || null };
        if (s && s.state === 'failed') throw new Error('RookHub: ' + (s.error || 'processing failed'));
      }
      throw new Error('RookHub: processing takes too long (still running on the server)');
    }

    function trim(list) { while (list.length > KEEP) list.shift(); return list; }
    const titelOf = (item) => item.title || item.lessonTitle || item.chapterTitle || ('Vimeo ' + item.vimeoId);

    async function run() {
      if (busy) { again = true; return; }
      busy = true;
      again = false;
      const stopKeep = env.keepAlive ? env.keepAlive() : null;
      try {
        for (;;) {
          const st = await load();
          if (!st.running) break;
          if (!st.current) {
            if (!st.queue.length) {
              // Frisch lesen: ein gleichzeitiges enqueue darf nicht von einem alten Stand überschrieben werden (v1.88.3).
              const fresh = await load();
              if (fresh.queue.length || fresh.current) continue;
              fresh.running = false; await save(fresh); break;
            }
            st.current = { item: st.queue.shift(), phase: 'start', startedAt: now() };
            await save(st);
          }
          cancel = null;
          const item = st.current.item;
          try {
            const r = await processCurrent(st);
            st.done.push({ title: titelOf(item), vimeoId: item.vimeoId, source: item.source, videoId: r.videoId, skipped: !!r.skipped, claimed: !!r.claimed, at: now() });
            trim(st.done);
          } catch (e) {
            const code = e && e.code;
            if (code === 'cancelled' && cancel === 'pause') {
              // Pause (v1.88.5): laufendes Video samt Upload-Kennung behalten, „Fortsetzen" lädt dort weiter.
              const latest = await load();
              latest.current = st.current; latest.done = st.done; latest.errors = st.errors;
              latest.running = false; latest.stopReason = 'paused';
              await save(latest);
              cancel = null;
              break;
            }
            if (code === 'cancelled') {
              if (st.current.uploadId) await rookhub('DELETE', uploadPath(st.current.uploadId)).catch(() => null);
            } else {
              st.errors.push({ title: titelOf(item), vimeoId: item.vimeoId, source: item.source, error: String((e && e.message) || e).slice(0, 300), at: now(), item,
                resume: st.current.uploadId ? { uploadId: st.current.uploadId, tracks: st.current.tracks } : null });
              trim(st.errors);
              if (code === 'auth' || code === 'not_connected') { st.running = false; st.stopReason = code; }
            }
          }
          // Warteschlange evtl. inzwischen geändert (neue Videos, „Alle abbrechen") — nur current/done/errors von hier übernehmen.
          const latest = await load();
          latest.current = null;
          latest.done = st.done; latest.errors = st.errors;
          if (cancel === 'all') latest.queue = [];
          if (st.running === false) { latest.running = false; latest.stopReason = st.stopReason; }
          await save(latest);
          cancel = null;
          await sleep(1500);
        }
      } finally {
        busy = false;
        try { await env.dnrClear(); } catch (e) { /* egal */ }
        if (stopKeep) stopKeep();
      }
      // Kam währenddessen Neues dazu (enqueue/resume rief run(), als busy noch stand), gleich weiter.
      if (again) { again = false; return run(); }
    }

    async function knownIds(source, ids) {
      const known = new Set();
      for (let i = 0; i < ids.length; i += 500) {
        const r = await rookhub('POST', '/api/extension/videos/known', { json: { source, vimeoIds: ids.slice(i, i + 500) } });
        for (const k of (r && r.known) || []) known.add(String(k));
      }
      return known;
    }

    async function enqueue(items, referer, auto) {
      const plan = env.Queue.planEnqueue(await load(), (items || []).map((it) => Object.assign({}, it, { referer: referer || (it && it.referer) })), { auto: !!auto });
      const fresh = plan.fresh.map((it) => (auto ? Object.assign(it, { auto: true }) : it));
      const known = new Set();
      for (const source of ['chessly', 'chessable']) {
        const ids = fresh.filter((x) => x.source === source).map((x) => x.vimeoId);
        if (ids.length) for (const k of await knownIds(source, ids)) known.add(source + ':' + k);
      }
      const add = fresh.filter((x) => !known.has(keyOf(x)));
      // Von Hand erneut gesichert, liegt aber schon in RookHub → Metadaten auffrischen (z. B. Abschnitte reparieren).
      if (!auto) for (const x of fresh.filter((y) => known.has(keyOf(y)))) await refreshMeta(x);
      const st2 = await load();           // könnte sich während der Abfrage geändert haben
      st2.queue = st2.queue.concat(add);
      st2.errors = st2.errors.filter((e) => !add.some((a) => keyOf(a) === (e.source + ':' + e.vimeoId)));
      if (add.length) { st2.running = true; st2.stopReason = null; }
      await save(st2);
      if (add.length) run();
      return { added: add.length, known: known.size, already: plan.already, total: fresh.length + plan.already + plan.invalid };
    }

    // { available, reason }: reason ok | not_connected | too_old | not_configured | auth | error. Probe = POST videos/known mit
    // leerer Liste (antwortet ohne DB-Abfrage, schreibt nichts), EIN Versuch ohne die Wiederholungen von rookhub().
    async function available(force) {
      const cfg = await env.rookhubConfig();
      if (!cfg || !cfg.url || !cfg.token) return { available: false, reason: 'not_connected' };
      const base = String(cfg.url).replace(/\/+$/, '');
      if (!/^https:\/\//i.test(base) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(base)) return { available: false, reason: 'error' };
      const who = base + '|' + String(cfg.token).slice(-8);
      const c = await env.storeGet(AVAIL_KEY);
      if (!force && c && c.who === who && now() < c.until) return { available: !!c.available, reason: c.reason };
      let reason = 'error';
      try {
        const res = await env.fetch(base + '/api/extension/videos/known', {
          method: 'POST', credentials: 'omit',
          headers: { Authorization: 'Bearer ' + cfg.token, Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({ source: 'chessly', vimeoIds: [] }),
        });
        const text = await res.text().catch(() => '');
        let data = null;
        try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
        if (res.ok) reason = 'ok';
        else if (res.status === 404 || res.status === 405) reason = 'too_old';
        else if (res.status === 503 && data && data.code === 'videos_not_configured') reason = 'not_configured';
        else if (res.status === 401) reason = 'auth';
      } catch (e) { reason = 'error'; }
      const ok = reason === 'ok';
      const ttl = ok ? AVAIL_YES_MS : reason === 'error' ? AVAIL_ERR_MS : AVAIL_NO_MS;
      await env.storeSet({ [AVAIL_KEY]: { who, available: ok, reason, until: now() + ttl } });
      return { available: ok, reason };
    }

    async function handle(msg) {
      const a = msg && msg.action;
      if (a === 'available') return available(!!msg.force);
      if (a === 'enqueue') return enqueue(msg.items, msg.referer, !!msg.auto);
      if (a === 'course') {   // eigene Videos eines Kurses → Markierung der Kursseite (RookHub ≥ 1.185.0; älter → items null)
        try {
          const r = await rookhub('GET', '/api/extension/videos/course?source=' + encodeURIComponent(String(msg.source || '')) + '&courseId=' + encodeURIComponent(String(msg.courseId || '')));
          return { items: r && Array.isArray(r.items) ? r.items : null };
        } catch (e) { return { items: null }; }
      }
      if (a === 'state') { await wake(); return Object.assign(await load(), { busy }); }   // Popup/Leiste wecken einen liegengebliebenen Lauf
      if (a === 'cancel' || a === 'cancelAll') {
        const st = await load();
        if (a === 'cancelAll') { st.queue = []; await save(st); }
        if (busy && st.current) cancel = a === 'cancelAll' ? 'all' : 'current';
        else if (st.current) {   // Worker war weg: Stand ohne Lauf aufräumen
          if (st.current.uploadId) await rookhub('DELETE', uploadPath(st.current.uploadId)).catch(() => null);
          st.current = null; await save(st);
        }
        return load();
      }
      if (a === 'pause') {   // v1.88.5: anhalten, nichts verwerfen (Fortsetzen = resume)
        const st = await load();
        if (st.current || st.queue.length) { st.running = false; st.stopReason = 'paused'; await save(st); }
        if (busy && st.current) cancel = 'pause';
        return load();
      }
      if (a === 'retry') {
        const st = await load();
        const items = st.errors.filter((e) => e.item).map((e) => Object.assign({}, e.item, { _resume: e.resume || null }));
        st.errors = [];
        await save(st);
        if (items.length) return enqueue(items);
        return load();
      }
      if (a === 'clearList') { const st = await load(); st.errors = []; st.done = []; await save(st); return st; }
      if (a === 'resume') {
        const st = await load();
        if (st.queue.length || st.current) { st.running = true; st.stopReason = null; await save(st); run(); }
        return load();
      }
      return null;
    }

    // Nach dem Aufwachen des Workers (Browser-Neustart, Worker beendet): offenen Lauf fortsetzen.
    async function wake() {
      if (busy) return;
      const st = await load();
      if (st.running && (st.current || st.queue.length)) run();
    }

    return { handle, run, wake, enqueue, get busy() { return busy; } };
  }

  // ---- Verdrahtung im Hintergrund der Erweiterung ----
  function install() {
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.onMessage) return null;
    const get = (k) => new Promise((resolve) => { try { chrome.storage.local.get(k, (r) => resolve(r ? r[k] : undefined)); } catch (e) { resolve(undefined); } });
    const dnr = chrome.declarativeNetRequest;
    const archiv = createVideoArchiv({
      Hls: root.RepCheckVimeoHls, Pacing: root.RepCheckVideoPacing, Queue: root.RepCheckVideoQueue,
      fetch: (u, i) => fetch(u, i),
      storeGet: get,
      storeSet: (obj) => new Promise((resolve) => { try { chrome.storage.local.set(obj, resolve); } catch (e) { resolve(); } }),
      // Echter Token, sonst das Gastprofil (v1.87.1) — wie readImportConfig in lib/rookhub-client.js: nur wenn der Gast zur
      // aktuellen Ziel-Instanz gehört (rookhubConfig.url, sonst Standard-Adresse). Angelegt wird ein Gast nur im Popup.
      rookhubConfig: async () => {
        const cfg = await get('rookhubConfig');
        if (cfg && cfg.url && cfg.token) return cfg;
        const guest = await get('rookhubGuest');
        const ziel = (cfg && cfg.url) || DEFAULT_URL;
        const origin = (u) => { try { return new URL(String(u)).origin; } catch (e) { return null; } };
        if (guest && guest.token && guest.url && origin(guest.url) && origin(guest.url) === origin(ziel)) return { url: guest.url, token: guest.token, guest: true };
        return null;
      },
      dnrSet: async (referer) => {
        if (!dnr || !dnr.updateSessionRules) return;
        let origin = null;
        try { origin = new URL(referer).origin; } catch (e) { origin = null; }
        const requestHeaders = [{ header: 'referer', operation: 'set', value: referer }];
        if (origin) requestHeaders.push({ header: 'origin', operation: 'set', value: origin });
        await dnr.updateSessionRules({
          removeRuleIds: [RULE_ID],
          addRules: [{
            id: RULE_ID, priority: 1,
            action: { type: 'modifyHeaders', requestHeaders },
            // Nur Anfragen ohne Tab (= die der Erweiterung selbst), nur die Vimeo-Hosts — normale Seitenaufrufe bleiben unberührt.
            condition: { requestDomains: VIMEO_DOMAINS, tabIds: [-1] },
          }],
        });
      },
      dnrClear: async () => { if (dnr && dnr.updateSessionRules) await dnr.updateSessionRules({ removeRuleIds: [RULE_ID] }); },
      keepAlive: () => {
        const h = setInterval(() => { try { chrome.runtime.getPlatformInfo(() => { void chrome.runtime.lastError; }); } catch (e) { /* egal */ } }, 20000);
        return () => clearInterval(h);
      },
    });
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (!msg || msg.type !== 'rc-video') return false;
      if (!sender || sender.id !== chrome.runtime.id) { sendResponse({ error: 'unauthorized sender' }); return false; }
      archiv.handle(msg).then((r) => sendResponse(r), (e) => sendResponse({ error: String((e && e.message) || e) }));
      return true;
    });
    try { chrome.runtime.onStartup.addListener(() => { archiv.wake(); }); } catch (e) { /* egal */ }
    archiv.wake();
    return archiv;
  }

  root.RepCheckVideoArchiv = { STATE_KEY, AVAIL_KEY, RULE_ID, VIMEO_DOMAINS, createVideoArchiv, install };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.RepCheckVideoArchiv;
  else if (!root.__repcheckVideoArchivInstalled) { root.__repcheckVideoArchivInstalled = true; install(); }
})(typeof self !== 'undefined' ? self : globalThis);
