// Reiner Helfer für „Videos sichern" (v1.87.0): Zustand aus chrome.storage.local „rcVideoArchiv" → Anzeigetext
// (laufendes Video mit Prozent, MB und Restzeit, Warteschlange mit geschätzter Gesamtzeit, Fehler). Genutzt von der Leiste
// auf der Seite (video-archiv-page.js) und vom Popup (popup-video.js); t = Übersetzer der jeweiligen Oberfläche.
(function (root) {
  'use strict';

  const PHASEN = { start: 'video.phase.start', config: 'video.phase.config', subtitles: 'video.phase.subtitles', download: 'video.phase.download', claim: 'video.phase.claim', processing: 'video.phase.processing' };
  const STOPP = { auth: 'video.err.auth', not_connected: 'video.err.not_connected' };

  function dauer(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    const zz = (n) => (n < 10 ? '0' : '') + n;
    return h ? h + ':' + zz(m) + ':' + zz(r) : m + ':' + zz(r);
  }

  function prozent(cur) {
    if (!cur || !cur.totalSec) return 0;
    return Math.max(0, Math.min(100, Math.floor(100 * (Number(cur.loadedSec) || 0) / cur.totalSec)));
  }

  /** Geschätzte Restzeit aller Videos (laufendes + Warteschlange), Sekunden. Videos ohne Dauer zählen nicht. */
  function restGesamt(st) {
    if (!st) return 0;
    let s = st.current ? (st.current.etaSec != null ? st.current.etaSec : (st.current.totalSec || (st.current.item && st.current.item.durationSec) || 0)) : 0;
    for (const it of st.queue || []) s += Number(it.durationSec) || 0;
    return s;
  }

  function text(st, t) {
    if (!st) return t('video.idle');
    const zeilen = [];
    const cur = st.current;
    if (cur && cur.item) {
      const titel = cur.item.title || cur.item.lessonTitle || cur.item.chapterTitle || ('Vimeo ' + cur.item.vimeoId);
      zeilen.push('▶ ' + titel);
      if (cur.phase === 'download' && cur.totalSec) {
        zeilen.push(t('video.progress', {
          percent: prozent(cur), mb: Math.round((Number(cur.bytesSent) || 0) / 1048576),
          eta: dauer(cur.etaSec), height: cur.height || '?',
        }));
      } else zeilen.push(t(PHASEN[cur.phase] || PHASEN.start));
    }
    const q = (st.queue || []).length;
    if (q) zeilen.push(t('video.queue', { count: q, time: dauer(restGesamt(st)) }));
    else zeilen.push(t('video.queueEmpty'));   // Live-Stand immer zeigen (v1.88.3), getrennt von der Ergebniszeile des letzten Klicks
    if (!cur && !q) zeilen.push(t('video.idle'));
    if (STOPP[st.stopReason]) zeilen.push(t(STOPP[st.stopReason]));
    const fertig = (st.done || []).length;
    if (fertig) zeilen.push(t('video.doneCount', { count: fertig }));
    // Lag schon auf RookHub (von jemand anderem geladen) → ohne Download übernommen (v1.87.0, Endpunkt claim).
    const geteilt = (st.done || []).filter((d) => d && d.claimed);
    if (geteilt.length) {
      const l = geteilt[geteilt.length - 1];
      zeilen.push(t('video.claimed', { count: geteilt.length, title: l.title || l.vimeoId }));
    }
    const f = st.errors || [];
    if (f.length) {
      const l = f[f.length - 1];
      zeilen.push(t('video.errors', { count: f.length, title: l.title || l.vimeoId, error: l.error }));
    }
    return zeilen.join('\n');
  }

  root.RepCheckVideoText = text;
  const api = { text, dauer, prozent, restGesamt };
  root.RepCheckVideoStatus = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
