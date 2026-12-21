// Reiner Helfer für „Videos sichern" (v1.87.0): Download-Bremse nach Spielzeit. Ein Video lädt so schnell,
// wie man es anschauen würde (seit v1.93.0 im gewählten Tempo 0,5x–2x, Vorgabe 1x) — die Spielzeit-Position der geladenen Segmente (Bild und Ton zusammen) darf der Wanduhr
// seit Start nicht weiter vorauslaufen als ein kleiner Vorlauf-Puffer (wie bei einem Player, Standard 15 s). Nach einer
// Pause/einem Neustart wird die Uhr ab der Fortsetzungsposition neu gemessen. Der Upload zu RookHub ist davon nicht betroffen.
(function (root) {
  'use strict';

  const DEFAULT_LEAD_SEC = 15;
  // Abruftempo (v1.93.0): feste Stufen wie bei einem Videoplayer. MAX_SPEED ist DIE Obergrenze (einzige Stelle im Code).
  const MAX_SPEED = 2;
  const DEFAULT_SPEED = 1;
  const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, MAX_SPEED];

  /** Gespeicherter/übergebener Wert → erlaubte Stufe: darüber → MAX_SPEED, fehlend, ungültig oder keine Stufe → 1. */
  function normalizeSpeed(v) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return DEFAULT_SPEED;
    if (v > MAX_SPEED) return MAX_SPEED;
    return SPEEDS.includes(v) ? v : DEFAULT_SPEED;
  }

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
   * vor dem Laden eines Teils mit dieser Startzeit gewartet werden muss (0 = sofort). setSpeed(tempo, geladenBis) wechselt das
   * Tempo ab jetzt: die Uhr setzt neu auf, höchstens bei der geladenen Position — angesparte Zeit verfällt, kein Schub.
   */
  function createPacer(opts) {
    const lead = opts && opts.leadSec != null ? Number(opts.leadSec) : DEFAULT_LEAD_SEC;
    const now = (opts && opts.now) || (() => Date.now());
    let wall0 = null, pos0 = 0, speed = normalizeSpeed(opts && opts.speed);
    const position = () => (wall0 == null ? pos0 : pos0 + ((now() - wall0) / 1000) * speed);
    return {
      get speed() { return speed; },
      setSpeed(v, loadedSec) {
        const neu = normalizeSpeed(v);
        if (neu === speed) return;
        const p = position();
        pos0 = loadedSec != null ? Math.min(p, Math.max(0, Number(loadedSec) || 0)) : p;
        if (wall0 != null) wall0 = now();
        speed = neu;
      },
      start(posSec) { wall0 = now(); pos0 = Math.max(0, Number(posSec) || 0); },
      get started() { return wall0 != null; },
      waitMs(startSec) {
        if (wall0 == null) wall0 = now();
        const erlaubt = position() + lead;
        const ueber = (Number(startSec) || 0) - erlaubt;
        return ueber > 0 ? Math.ceil((ueber / speed) * 1000) : 0;
      },
      /** Spielzeit-Position, die die Uhr gerade erlaubt (ohne Puffer). */
      position,
    };
  }

  /**
   * Restzeit in Sekunden für das laufende Video: bis zur Gesamtdauer fehlt (total − loaded) Spielzeit; da die geladene
   * Position der Uhr um bis zu leadSec vorausläuft, dauert das bis zu leadSec länger. Geteilt durch das Tempo. Nie negativ.
   */
  function remainingSec(totalSec, loadedSec, leadSec, speed) {
    const total = Number(totalSec) || 0;
    const loaded = Math.min(total, Math.max(0, Number(loadedSec) || 0));
    const lead = leadSec != null ? Number(leadSec) : DEFAULT_LEAD_SEC;
    return Math.max(0, Math.round((total - loaded + Math.min(lead, loaded)) / normalizeSpeed(speed)));
  }

  const api = { DEFAULT_LEAD_SEC, MAX_SPEED, DEFAULT_SPEED, SPEEDS, normalizeSpeed, schedule, startOf, createPacer, remainingSec };
  root.RepCheckVideoPacing = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
