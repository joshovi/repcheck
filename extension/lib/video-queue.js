// Reine Helfer für „Videos sichern" (v1.87.0): Warteschlangen-Regeln ohne Duplikate und die automatische
// Sicherung beim Anschauen. Genutzt vom Hintergrund (video-archiv.js, Einreihen) und von der Leiste (video-archiv-page.js,
// „läuft gerade → automatisch einreihen"). Keine Seiteneffekte.
(function (root) {
  'use strict';

  const AUTO_KEY = 'rcVideoAuto';     // chrome.storage.local: Standard AN (seit v1.88.2, Wunsch des Users 20.12.); nur ein gespeichertes false schaltet aus

  const keyOf = (it) => String(it && it.source) + ':' + String(it && it.vimeoId);

  function autoEnabled(value) { return value !== false; }

  /**
   * Was von items neu in die Warteschlange gehört: gültig (Quelle chessly/chessable, Vimeo-Id nur Ziffern), nicht schon
   * eingereiht oder gerade in Arbeit, nicht doppelt in items. Bei auto=true außerdem nicht, wenn das Video kürzlich schon
   * gesichert wurde oder fehlgeschlagen ist (kein Endlos-Neuversuch beim bloßen Wiederöffnen; „erneut" geht von Hand).
   * → { fresh: [items], already: Anzahl, invalid: Anzahl }
   */
  function planEnqueue(state, items, opts) {
    const st = state || {};
    const auto = !!(opts && opts.auto);
    const belegt = new Set((st.queue || []).map(keyOf));
    if (st.current && st.current.item) belegt.add(keyOf(st.current.item));
    if (auto) {
      for (const d of st.done || []) belegt.add(keyOf(d));
      for (const e of st.errors || []) belegt.add(keyOf(e));
    }
    const fresh = [];
    let already = 0, invalid = 0;
    for (const it of items || []) {
      if (!it || !/^\d+$/.test(String(it.vimeoId || '')) || (it.source !== 'chessly' && it.source !== 'chessable')) { invalid++; continue; }
      const k = keyOf(it);
      if (belegt.has(k)) { already++; continue; }
      belegt.add(k);
      fresh.push(Object.assign({}, it, { vimeoId: String(it.vimeoId) }));
    }
    return { fresh, already, invalid };
  }

  /**
   * Schranke für die automatische Sicherung auf einer Seite: dieselbe Lektion (Schlüssel = Pfad bzw. source:vimeoId) löst
   * nur einmal aus, solange die Seite offen ist — auch wenn der Player mehrfach „play" meldet oder der Nutzer zurückkommt.
   */
  function createAutoGate() {
    const gesehen = new Set();
    return {
      shouldFire(key) {
        const k = String(key || '');
        if (!k || gesehen.has(k)) return false;
        gesehen.add(k);
        return true;
      },
      forget(key) { gesehen.delete(String(key || '')); },
      get size() { return gesehen.size; },
    };
  }

  /**
   * Nachricht des Vimeo-Players an die Elternseite → Ereignisname ('ready', 'play', 'playProgress', 'timeupdate', …) oder
   * null. Der Player schickt JSON-Text oder ein Objekt; nur Absender player.vimeo.com zählt.
   */
  function vimeoEvent(origin, data) {
    if (origin !== 'https://player.vimeo.com') return null;
    let d = data;
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { return null; } }
    if (!d || typeof d !== 'object') return null;
    const ev = d.event || d.method;
    return typeof ev === 'string' ? ev : null;
  }

  const PLAY_EVENTS = ['play', 'playProgress', 'timeupdate', 'playing'];
  function isPlaying(ev) { return PLAY_EVENTS.indexOf(ev) >= 0; }

  const api = { AUTO_KEY, keyOf, autoEnabled, planEnqueue, createAutoGate, vimeoEvent, isPlaying };
  root.RepCheckVideoQueue = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
