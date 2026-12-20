// Leerzustand der Repertoire-Prüfung + Einstellung „Neue Repertoires automatisch für die Prüfung verwenden"
// (v1.85.0, braucht RookHub ≥ 1.179.0; ältere Server: Liste nur der markierten, PUT 404 → „RookHub zu alt").
// GETEILT (v1.88.0): dieselbe Datei läuft im Popup (popup.html) UND auf der Seite repertoires.html, die die Karte auf
// chess.com/lichess über den Worker öffnet (Firefox und ältere Chrome können das Popup nicht ohne Klick aufs Symbol
// öffnen). Der Gastgeber gibt vor (klassische Skripte, EIN globaler Scope, vor dieser Datei geladen):
//   t(key, params), repaintHooks, repEmptyState + repStateHooks (setRepEmpty), refreshStatus(), refreshConnState(),
//   readRookhubConfigFromStorage(), askGuestConsent(host, mode) (popup-guest-consent.js), optional openRepConnect()
//   („Mit RookHub-Konto verbinden"), und die Elemente #rep-empty, #auto-use-ext.
// Popup: refreshStatus setzt den Leerzustand nur, solange nichts markiert ist (danach verschwindet die Box). Seite:
// refreshStatus setzt ihn immer — die Liste bleibt stehen, der Titel sagt dann, dass die Prüfung läuft.
//   1. #rep-empty: hat das Konto bzw. der Gast kein für die Prüfung markiertes Eröffnungs-Repertoire (refreshStatus in
//      popup.js → setRepEmpty), steht hier „Noch kein Repertoire für die Prüfung" mit den Wegen: Kurs holen (Chessable,
//      chess.com-Kurse, chessiverse, Chessly), PGN in RookHub hochladen (nur mit Konto) oder lokal (Ordner/PGN), und die
//      vorhandenen Eröffnungs-Repertoires (GET repertoires?all=true) je mit Schalter „für Prüfung verwenden" (PUT
//      use-for-extension). Ohne Token und ohne Gast: „Gastprofil anlegen" — NUR über die Einmal-Zustimmung
//      (ensureImportConfig mit ask, Box #guest-consent aus popup-guest.js).
//   2. #auto-use-ext: chrome.storage.local `rcAutoUseForExtension` (fehlt = true); die Import-Wege lesen ihn beim Senden
//      (lib/rookhub-client.js withUseForExtension).
//   3. (v1.86.0) beim Öffnen mit Token/Gast einmal POST /api/extension/install (anonyme Installations-Kennung).
// Klassisches Skript im globalen Scope des Popups (popup.html lädt es nach popup-guest.js); beim Laden nur Zugriff auf
// Früheres, Neubeschriftung über repaintHooks, Zustandswechsel über repStateHooks (popup.js).

const REP_EMPTY = document.getElementById('rep-empty');
const AUTO_USE_BOX = document.getElementById('auto-use-ext');

// Wege zu einem Repertoire: Kursseiten (Markennamen bleiben unübersetzt).
const REP_COURSE_SITES = [
  ['Chessable', 'https://www.chessable.com/'],
  ['chess.com', 'https://www.chess.com/courses'],
  ['chessiverse', 'https://chessiverse.com/'],
  ['Chessly', 'https://chessly.com/'],
];

let repAll = null;          // Eröffnungs-Repertoires aus GET ?all=true (null = noch nicht geladen / nicht verfügbar)
let repAllFor = null;       // für welchen Token geladen
let repNote = null;         // { key, params } — Fehler beim Umschalten/Anlegen
let repBusy = false;

function repLink(text, href) {
  const a = document.createElement('a');
  a.href = href;
  a.textContent = text;
  a.addEventListener('click', (e) => {
    e.preventDefault();
    try { chrome.tabs.create({ url: href }); } catch (err) { /* Kür */ }
  });
  return a;
}

function paintRepEmpty() {
  const st = repEmptyState;
  if (!st) { REP_EMPTY.style.display = 'none'; REP_EMPTY.replaceChildren(); return; }
  const cfg = st.cfg;
  const teile = [];
  // Seite repertoires.html: ist schon ein Repertoire markiert, sagt der Kopf das (die Karte verschwindet beim nächsten
  // Prüfen); die Wege bleiben darunter stehen.
  const aktiv = !!(cfg && repAll && repAll.some((r) => r.useForExtension));
  const titel = document.createElement('b');
  titel.textContent = t(aktiv ? 'emptyRep.titleActive' : 'emptyRep.title');
  teile.push(titel);
  const text = document.createElement('div');
  text.textContent = t(aktiv ? 'emptyRep.bodyActive' : 'emptyRep.body');
  teile.push(text);

  const ul = document.createElement('ul');
  const kurs = document.createElement('li');
  kurs.textContent = t('emptyRep.course') + ' ';
  const links = document.createElement('span');
  links.className = 'rep-links';
  for (const [name, href] of REP_COURSE_SITES) links.appendChild(repLink(name, href));
  kurs.appendChild(links);
  ul.appendChild(kurs);
  const pgn = document.createElement('li');
  if (cfg && !cfg.guest) pgn.appendChild(repLink(t('emptyRep.pgn'), String(cfg.url || '').replace(/\/$/, '') + '/repertoire'));
  else pgn.textContent = t('emptyRep.pgnAccount');
  ul.appendChild(pgn);
  const lokal = document.createElement('li');
  lokal.textContent = t('emptyRep.local');
  ul.appendChild(lokal);
  teile.push(ul);

  if (!cfg) {
    const hinweis = document.createElement('div');
    hinweis.textContent = t('emptyRep.noProfile');
    const knopf = document.createElement('button');
    knopf.type = 'button';
    knopf.id = 'rep-guest-create';
    knopf.className = 'primary conn-wide';
    knopf.style.marginTop = '6px';
    knopf.textContent = t('emptyRep.guestCreate');
    knopf.disabled = repBusy;
    knopf.addEventListener('click', createGuestFromEmpty);
    teile.push(hinweis, knopf);
    // „Verbinden": der Gastgeber entscheidet wie (Popup: Einstellungen aufklappen, Seite: Willkommensseite #connect).
    if (typeof openRepConnect === 'function') {
      const verbinden = document.createElement('a');
      verbinden.href = '#';
      verbinden.id = 'rep-connect';
      verbinden.className = 'conn-hint';
      verbinden.textContent = t('emptyRep.connect');
      verbinden.addEventListener('click', (e) => { if (e && e.preventDefault) e.preventDefault(); openRepConnect(); });
      teile.push(verbinden);
    }
  } else if (repAll && repAll.length) {
    const eigene = document.createElement('div');
    eigene.className = 'rep-own';
    const kopf = document.createElement('div');
    kopf.className = 'heading';
    kopf.textContent = t('emptyRep.existing');
    eigene.appendChild(kopf);
    for (const r of repAll) {
      const zeile = document.createElement('label');
      const name = document.createElement('span');
      name.textContent = r.name || t('popup.rep.unnamed');
      const wahl = document.createElement('span');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = !!r.useForExtension;
      box.disabled = repBusy;
      box.addEventListener('change', () => toggleUseForExtension(r, box.checked));
      const was = document.createElement('span');
      was.textContent = ' ' + t('emptyRep.use');
      wahl.append(box, was);
      zeile.append(name, wahl);
      eigene.appendChild(zeile);
    }
    teile.push(eigene);
  }
  if (repNote) {
    const note = document.createElement('div');
    note.className = 'rep-note';
    note.textContent = t(repNote.key, repNote.params);
    teile.push(note);
  }
  REP_EMPTY.replaceChildren(...teile);
  REP_EMPTY.style.display = 'block';
}

// Neuer Leerzustand: für einen Token/Gast die vorhandenen Repertoires einmal holen (je Token gemerkt).
// Liste beim nächsten Zustand neu holen (Seite: nach Verbinden/Gast/Rückkehr in den Tab).
function reloadRepList() {
  repAllFor = null;
  onRepState();
}

async function onRepState() {
  const st = repEmptyState;
  if (!st || !st.cfg) { repAll = null; repAllFor = null; paintRepEmpty(); return; }
  paintRepEmpty();
  if (repAllFor === st.cfg.token) return;
  repAllFor = st.cfg.token;
  try {
    const liste = await self.RepCheckRookhub.fetchRepertoires(chrome, st.cfg, { all: true }, t);
    repAll = liste.filter((r) => r && r.id != null);
  } catch (e) {
    repAll = null;
  }
  paintRepEmpty();
}

async function toggleUseForExtension(rep, on) {
  const st = repEmptyState;
  if (!st || !st.cfg || repBusy) return;
  repBusy = true;
  repNote = null;
  paintRepEmpty();
  try {
    const res = await self.RepCheckRookhub.setUseForExtension(chrome, st.cfg, rep.id, on, t);
    rep.useForExtension = res.useForExtension;
  } catch (e) {
    repNote = e && e.rookhubTooOld ? { key: 'err.rookhubTooOld' } : { key: 'emptyRep.toggleFailed', params: { error: (e && e.message) || String(e) } };
  }
  repBusy = false;
  paintRepEmpty();
  // Umgeschaltet: Status neu laden (Popup: Liste statt Leerzustand, Seite: Kopf „Prüfung aktiv"). Einen Cache im Client
  // gibt es dafür nicht: der Server verwirft seinen Positions-Cache beim PUT, und die Seite auf chess.com/lichess fragt
  // nach einem Leerzustand bei der nächsten Prüfung neu (content.js setzt lastGameMovesKey zurück).
  if (!repNote) { repAllFor = null; refreshStatus(); }
}

// Weder Token noch Gast: Gast NUR nach der Einmal-Zustimmung anlegen (dieselbe wie vor „Kurs holen").
async function createGuestFromEmpty() {
  if (repBusy) return;
  repBusy = true;
  repNote = null;
  paintRepEmpty();
  try {
    await self.RepCheckRookhub.ensureImportConfig(chrome, { t, ask: (host) => askGuestConsent(host, 'profile') });
    repBusy = false;
    refreshStatus();
    refreshConnState();
    return;
  } catch (e) {
    if (e && e.consentDenied) repNote = { key: 'emptyRep.denied' };
    else if (e && e.rookhubTooOld) repNote = { key: 'err.rookhubTooOld' };
    else if (e && e.backgroundUnreachable) repNote = { key: 'err.backgroundUnreachable' };
    else repNote = { key: 'guest.err.create', params: { error: (e && e.message) || String(e) } };
  }
  repBusy = false;
  paintRepEmpty();
}

repStateHooks.push(onRepState);
repaintHooks.push(paintRepEmpty);
onRepState();

// ─── Einstellung: neue Repertoires automatisch für die Prüfung verwenden ───
if (chrome.storage && chrome.storage.local) {
  chrome.storage.local.get([self.RepCheckRookhub.AUTO_USE_KEY], (r) => {
    AUTO_USE_BOX.checked = !(r && r[self.RepCheckRookhub.AUTO_USE_KEY] === false);
  });
}
AUTO_USE_BOX.addEventListener('change', () => {
  try { chrome.storage.local.set({ [self.RepCheckRookhub.AUTO_USE_KEY]: !!AUTO_USE_BOX.checked }); } catch (e) { /* Kür */ }
});

// ─── Anonyme Installations-Kennung (v1.86.0) ───
// Beim Öffnen mit Token oder Gast: POST /api/extension/install { installId, version, browser } — best effort, je Token und
// Version nur EINMAL (lib/rookhub-client.js reportInstallOnce; 404 einer älteren RookHub wird still gemerkt).
(async () => {
  const cfg = await readRookhubConfigFromStorage();
  if (cfg) self.RepCheckRookhub.reportInstallOnce(chrome, cfg, t);
})();
