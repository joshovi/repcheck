// Laeuft als Content-Script (isolierte Welt) auf chessable.com. Liest den im
// localStorage abgelegten API-Token (`chessable.web.production.JWT`) und legt
// ihn in chrome.storage.local ab, damit das Popup einen Copy-Button anbieten
// kann (Weitergabe an piratechess). Content-Scripts teilen sich die
// localStorage des Page-Origins, daher reicht ein direkter Lesezugriff — kein
// Eingriff in fetch/XHR noetig. Der Token verlaesst den Browser nicht.
//
// Die Ablage ist bewusst Klartext: chrome.storage.local ist extension-privat,
// aber einen echten Schluesselbund gibt es im Extension-Kontext nicht — jede
// "Verschluesselung" muesste den Schluessel daneben legen. Das Risiko wird
// stattdessen ueber die LEBENSDAUER begrenzt: verschwindet der JWT aus dem
// localStorage (Logout/Session-Ende), loescht syncToken() die Kopie hier;
// antwortet die Chessable-API mit 401 (Bearer serverseitig tot), loescht sie
// chessable-activity/course-context.js (clearStoredChessableToken).
//
// Fuer die eigenen Abrufe der Erweiterung liest readToken() den JWT bei Bedarf
// live (self.RepCheckChessableToken, genutzt von course-context.js; diese Datei
// steht im Manifest deshalb VOR chessable-activity/*.js) — ein Login im selben
// Tab ohne Neuladen loest weder focus noch storage-Event aus.
(function () {
  const LS_KEY = 'chessable.web.production.JWT';
  let lastStored = null;
  let kopieBestaetigt = false; // die Ablage von lastStored ist durch — erst dann sagt eine fehlende Kopie etwas aus
  let geraeumt = false; // Logout schon verarbeitet — remove nicht bei jedem Fokus wiederholen

  // Der Wert kann roh ("eyJ…"), als JSON-String ("\"eyJ…\"") oder als JSON-
  // Objekt ({token:"eyJ…"}) vorliegen — alle Faelle abdecken.
  function extractJwt(raw) {
    if (typeof raw !== 'string') return null;
    let v = raw.trim();
    if (!v) return null;
    if (v[0] === '"' || v[0] === '{') {
      try {
        const parsed = JSON.parse(v);
        if (typeof parsed === 'string') v = parsed;
        else if (parsed && typeof parsed === 'object') {
          v = parsed.token || parsed.jwt || parsed.accessToken || parsed.access_token || '';
        }
      } catch (e) { /* kein JSON — Rohwert behalten */ }
    }
    v = String(v).trim();
    return v || null;
  }

  // Gleicht die Kopie mit dem localStorage ab. Liefert den aktuellen Token, null = ausgeloggt, undefined =
  // localStorage nicht lesbar (Zustand unbekannt).
  function syncToken() {
    let raw;
    try {
      raw = window.localStorage.getItem(LS_KEY);
    } catch (e) {
      return undefined; // localStorage evtl. blockiert — Zustand unbekannt, nichts raeumen
    }
    const token = extractJwt(raw);
    if (!token) {
      // Ausgeloggter Zustand (Key weg/leer): die gespeicherte Kopie mitloeschen,
      // sonst ueberlebt der Bearer den Chessable-Logout im Extension-Storage.
      // Greift auch beim frischen Page-Load nach einer Logout-Navigation.
      if (!geraeumt) {
        geraeumt = true;
        lastStored = null;
        try { chrome.storage.local.remove('chessableToken'); } catch (e) { /* storage nicht verfuegbar — ignorieren */ }
      }
      return null;
    }
    geraeumt = false;
    if (token === lastStored) return token;
    lastStored = token;
    kopieBestaetigt = false;
    try {
      chrome.storage.local.set({
        chessableToken: {
          token,
          capturedAt: Date.now(),
          origin: location.origin,
        },
      }, () => { if (lastStored === token) kopieBestaetigt = true; });
    } catch (e) { kopieBestaetigt = true; /* storage nicht verfuegbar: readToken() liefert dann wie bisher nichts */ }
    return token;
  }

  function readCopy() {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get('chessableToken', (r) =>
          resolve((r && r.chessableToken && r.chessableToken.token) || null));
      } catch (e) { resolve(null); }
    });
  }

  // Token fuer einen Chessable-Abruf, null = keiner. Es gilt der Stand im localStorage; die Kopie ersetzt ihn nur,
  // wenn er nicht lesbar ist. Fehlt die Kopie, obwohl dieser Tab genau diesen Token schon abgelegt hatte, dann hat
  // ihn ein 401 (hier oder in einem anderen Tab) entwertet: nicht weiter damit bei Chessable anfragen, bis ein neuer
  // Token da ist oder die Seite neu laedt.
  async function readToken() {
    const token = syncToken();
    if (token === undefined) return readCopy();
    if (!token || !kopieBestaetigt) return token;
    return (await readCopy()) ? token : null;
  }
  self.RepCheckChessableToken = { readToken };

  // Initial + bei Tab-Fokus/Sichtbarkeit erneut pruefen (Token erscheint erst
  // nach Login bzw. kann rotieren).
  syncToken();
  window.addEventListener('focus', syncToken);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') syncToken();
  });
  // Reagiert auf Login/Logout in anderen Tabs desselben Origins.
  window.addEventListener('storage', (ev) => {
    if (!ev || ev.key === null || ev.key === LS_KEY) syncToken();
  });
})();
