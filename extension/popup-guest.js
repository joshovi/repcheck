// Popup: Gastprofil (v1.80.0) — Kurse holen ohne RookHub-Konto. Drei Aufgaben:
//   1. Einmal-Zustimmung vor dem ersten „Kurs holen"/„Mitschnitt importieren" ohne Verbindung: der Kursinhalt geht an
//      den RookHub-Server (Host wird genannt), dafür wird ein anonymes Gastprofil angelegt. ensureImportAccess() ruft
//      das vor jeder Import-Aktion (alle vier Plattformen); die Frage selbst (askGuestConsent, Box #guest-consent) steht
//      seit v1.88.0 in popup-guest-consent.js (geteilt mit der Seite repertoires.html); die eigentliche Logik
//      (Zustimmung merken, POST /api/extension/guest, rookhubGuest) liegt in lib/rookhub-client.js.
//   2. Übernahme ins Konto (tryGuestMerge): nach „Token von Hand speichern", nach der Ein-Klick-Verbindung (falls der
//      Worker es nicht schon geschafft hat) und bei jedem Öffnen, solange ein Gast derselben Instanz übrig ist.
//   3. „Als Linien herunterladen" / „Als Baum herunterladen" (downloadCoursePgn, zwei Knöpfe je Kurs-Box, v1.80.1):
//      GET /api/extension/course-pgn?format=lines|tree über den Worker, gespeichert per Blob + <a download> — ohne
//      Berechtigung `downloads`. Für Gäste UND verbundene Nutzer.
// Meldungen stehen in #import-note (wird vom Zustands-Poll der Import-Boxen nicht überschrieben).
// Klassisches Skript im globalen Scope des Popups (popup.html lädt es nach popup-connection.js); beim Laden nur Zugriff
// auf Früheres, die Neubeschriftung hängt in repaintHooks (popup.js).

const IMPORT_NOTE = document.getElementById('import-note');

let importNotePaint = null;   // { key, params, error } — für den Sprachwechsel gemerkt
function setImportNote(key, params, error) {
  importNotePaint = key ? { key, params: params || null, error: !!error } : null;
  paintImportNote();
}
function paintImportNote() {
  if (!importNotePaint) { IMPORT_NOTE.style.display = 'none'; IMPORT_NOTE.textContent = ''; return; }
  IMPORT_NOTE.textContent = t(importNotePaint.key, importNotePaint.params);
  IMPORT_NOTE.className = importNotePaint.error ? 'status error' : 'status loaded';
  IMPORT_NOTE.style.display = 'block';
}
repaintHooks.push(paintImportNote);

// Vor jeder Import-Aktion: verbunden → sofort true; Gast vorhanden → true; sonst einmal fragen und still einen Gast
// anlegen. false = Abbruch (abgelehnt oder Gast ließ sich nicht anlegen), die Meldung steht dann in #import-note.
async function ensureImportAccess() {
  try {
    const cfg = await self.RepCheckRookhub.ensureImportConfig(chrome, { t, ask: askGuestConsent });
    if (cfg && cfg.guest) { refreshStatus(); refreshConnState(); }
    return true;
  } catch (e) {
    if (e && e.consentDenied) setImportNote('guest.err.denied', null, true);
    else if (e && e.rookhubTooOld) setImportNote('err.rookhubTooOld', null, true);
    else if (e && e.backgroundUnreachable) setImportNote('err.backgroundUnreachable', null, true);
    else setImportNote('guest.err.create', { error: (e && e.message) || String(e) }, true);
    return false;
  }
}

// Gast ins echte Konto übernehmen. `known` = Ergebnis, das der Worker nach der Ein-Klick-Verbindung schon hat.
async function tryGuestMerge(known) {
  let res = known || null;
  if (!res) res = await self.RepCheckRookhub.mergeGuest(chrome, await readRawRookhubConfig(), t);
  if (!res) return null;
  if (res.merged) setImportNote('guest.merged');
  else if (res.rookhubTooOld) setImportNote('err.rookhubTooOld', null, true);
  else if (res.error) setImportNote('guest.mergeFailed', { error: res.error }, true);
  return res;
}

// Download einer Import-Box: Quelle wie beim Import (chessable/chessiverse/chesscom/chessly), courseId wie dort (bei
// Chessable die bid), format 'lines' oder 'tree'.
async function downloadCoursePgn(source, courseId, courseName, button, format) {
  if (!courseId) return;
  if (button) button.disabled = true;
  setImportNote('download.loading');
  try {
    const r = await self.RepCheckRookhub.fetchCoursePgn(chrome, source, courseId, t, format);
    if (r.none) { setImportNote('download.none', null, true); return; }
    const name = self.RepCheckRookhub.pgnFileName(source, courseId, courseName, format);
    self.RepCheckRookhub.saveTextFile({ document, URL, Blob, setTimeout }, r.pgn, name);
    setImportNote('download.saved', { name });
  } catch (e) {
    if (e && e.rookhubTooOld) { setImportNote('err.rookhubTooOld', null, true); return; }
    // Kein Empfänger für runtime.sendMessage (v1.81.2): übersetzter Hinweis statt der rohen Browsermeldung.
    if (e && (e.backgroundUnreachable || self.RepCheckRookhub.isNoReceiver(e))) { setImportNote('err.backgroundUnreachable', null, true); return; }
    setImportNote('download.failed', { error: (e && e.message) || String(e) }, true);
  } finally {
    if (button) button.disabled = false;
  }
}

// Beim Öffnen: ist ein echtes Konto verbunden und liegt noch ein Gast derselben Instanz da (Übernahme scheiterte
// am Netz), jetzt nachholen.
(async () => {
  const cfg = await readRawRookhubConfig();
  if (self.RepCheckRookhub.isConnected(cfg)) tryGuestMerge();
})();
