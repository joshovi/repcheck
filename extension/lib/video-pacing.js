// Reiner Helfer für „Videos sichern" (v1.87.0): Download-Bremse 1:1 zur Spielzeit. Ein Video lädt so schnell,
// wie man es anschauen würde — die Spielzeit-Position der geladenen Segmente (Bild und Ton zusammen) darf der Wanduhr
// seit Start nicht weiter vorauslaufen als ein kleiner Vorlauf-Puffer (wie bei einem Player, Standard 15 s). Nach einer
// Pause/einem Neustart wird die Uhr ab der Fortsetzungsposition neu gemessen. Der Upload zu RookHub ist davon nicht betroffen.
(function (root) {
  'use strict';

  const DEFAULT_LEAD_SEC = 15;

  /**
   * Ladereihenfolge über beide Spuren nach Spielzeit: tracks = { video: parts, audio: parts } (parts mit duration; Init-Teile
   * haben keine). Liefert [{ track, index, startSec, endSec, init }] — Init-Teile zuerst, sonst nach Startzeit, bei
   * Gleichstand Bild vor Ton. from = { video: i, audio: j } überspringt schon geladene Teile.
   */
  function schedule(tracks, from) {
    const out = [];
    for (const track of Object.keys(tracks || {})) {
      let t = 0;
      const parts = tracks[track] || [];
      const start = (from && from[track]) || 0;
      parts.forEach((p, index) => {
        const d = p && !p.init ? Number(p.duration) || 0 : 0;
        if (index >= start) out.push({ track, index, startSec: t, endSec: t + d, init: !!(p && p.init) });
        t += d;
      });
    }
    const rank = (x) => (x.track === 'video' ? 0 : 1);
    return out.sort((a, b) => (b.init - a.init) || (a.startSec - b.startSec) || (rank(a) - rank(b)) || (a.index - b.index));
  }

  /** Spielzeit, bei der Teil index einer Spur beginnt (Summe der Dauern davor). */
  function startOf(parts, index) {
    let t = 0;
    for (let i = 0; i < Math.min(index, (parts || []).length); i++) t += parts[i] && !parts[i].init ? Number(parts[i].duration) || 0 : 0;
    return t;
  }

  /**
   * Uhr: createPacer({ leadSec, now }). start(posSec) setzt die Uhr (Fortsetzung bei posSec). waitMs(startSec) = wie lange
   * vor dem Laden eines Teils mit dieser Startzeit gewartet werden muss (0 = sofort).
   */
  function createPacer(opts) {
    const lead = opts && opts.leadSec != null ? Number(opts.leadSec) : DEFAULT_LEAD_SEC;
    const now = (opts && opts.now) || (() => Date.now());
    let wall0 = null, pos0 = 0;
    return {
      start(posSec) { wall0 = now(); pos0 = Math.max(0, Number(posSec) || 0); },
      get started() { return wall0 != null; },
      waitMs(startSec) {
        if (wall0 == null) wall0 = now();
        const erlaubt = pos0 + (now() - wall0) / 1000 + lead;
        const ueber = (Number(startSec) || 0) - erlaubt;
        return ueber > 0 ? Math.ceil(ueber * 1000) : 0;
      },
      /** Spielzeit-Position, die die Uhr gerade erlaubt (ohne Puffer). */
      position() { return wall0 == null ? pos0 : pos0 + (now() - wall0) / 1000; },
    };
  }

  /**
   * Restzeit in Sekunden für das laufende Video: bis zur Gesamtdauer fehlt (total − loaded) Spielzeit; da die geladene
   * Position der Uhr um bis zu leadSec vorausläuft, dauert das bis zu leadSec länger. Nie negativ.
   */
  function remainingSec(totalSec, loadedSec, leadSec) {
    const total = Number(totalSec) || 0;
    const loaded = Math.min(total, Math.max(0, Number(loadedSec) || 0));
    const lead = leadSec != null ? Number(leadSec) : DEFAULT_LEAD_SEC;
    return Math.max(0, Math.round(total - loaded + Math.min(lead, loaded)));
  }

  const api = { DEFAULT_LEAD_SEC, schedule, startOf, createPacer, remainingSec };
  root.RepCheckVideoPacing = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
