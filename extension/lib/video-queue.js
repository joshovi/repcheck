// Reine Helfer für „Videos sichern" (v1.87.0): Warteschlangen-Regeln ohne Duplikate. Genutzt vom Hintergrund
// (video-archiv.js, Einreihen). Die automatische Sicherung beim Anschauen (Schranke, Vimeo-Player-Ereignisse, Einstellung
// rcVideoAuto) ist seit v1.88.4 entfallen; die Option auto von planEnqueue bleibt für ältere Nachrichten.
// Keine Seiteneffekte.
(function (root) {
  'use strict';

  const keyOf = (it) => String(it && it.source) + ':' + String(it && it.vimeoId);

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

  const api = { keyOf, planEnqueue };
  root.RepCheckVideoQueue = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
