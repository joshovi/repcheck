'use strict';

// Seite repertoires.html (v1.88.0): Gastgeber für den Leerzustand der Prüfung außerhalb des Popups. Die Karte „Noch kein
// Repertoire für die Prüfung" auf chess.com/lichess öffnet diese Seite über den Worker (rc-open-repertoires, background.js:
// offener Tab wird wiederverwendet). Firefox und ältere Chrome können das Popup nicht ohne Klick aufs Symbol öffnen, und
// Schalter im DOM von chess.com/lichess könnten Seiten-Skripte bedienen — deshalb eine eigene Seite im Extension-Origin.
//
// Die Logik steckt NICHT hier, sondern in den geteilten Popup-Dateien:
//   popup-guest-consent.js — Einmal-Zustimmung zum Gastprofil (askGuestConsent, Box #guest-consent),
//   popup-repertoires.js   — Wege zu einem Repertoire, Liste aller Repertoires (GET ?all=true) mit Schalter
//                             (PUT use-for-extension), „Gastprofil anlegen" (nur mit Zustimmung), Einstellung
//                             rcAutoUseForExtension.
// Diese Datei liefert nur, was dort vorausgesetzt wird (t, repaintHooks, repEmptyState/repStateHooks, refreshStatus,
// refreshConnState, readRookhubConfigFromStorage, openRepConnect), dazu Sprache und Statuszeile. Anders als im Popup
// steht der Leerzustand hier IMMER (auch wenn schon etwas markiert ist): die Seite ist zum Umschalten da.
// Klassisches Skript; lädt nach lib/i18n.js und lib/rookhub-client.js, vor den geteilten Dateien.

const I18N = self.RepCheckI18n;
let rcLang = I18N.resolveLang(null, navigator.languages);
let rcLangStored = '';
function t(key, params) { return I18N.translate(rcLang, key, params); }

const LANG_NAMES = { en: 'English', de: 'Deutsch', hr: 'Hrvatski' };
const LANG_SELECT = document.getElementById('lang-select');
const PAGE_STATE = document.getElementById('rep-page-state');

// Neubeschriftung der geteilten Dateien (wie im Popup).
const repaintHooks = [];
// Leerzustand: { cfg } (cfg null = weder Token noch Gast); popup-repertoires.js hängt sich in repStateHooks ein.
let repEmptyState = null;
const repStateHooks = [];
function setRepEmpty(state) {
  repEmptyState = state;
  for (const h of repStateHooks) h();
}

function hostOf(url) {
  try { return new URL(url).host; } catch (e) { return String(url || ''); }
}

// Token ODER Gast derselben Instanz — dieselbe Regel wie überall (lib/rookhub-client.js readImportConfig).
// (Als const statt function-Deklaration: der Name steht schon in popup.js, und die Anker-Tests suchen ihn eindeutig.)
const readRookhubConfigFromStorage = () => {
  const R = self.RepCheckRookhub;
  if (!R || !chrome.storage || !chrome.storage.local) return Promise.resolve(null);
  return R.readImportConfig(chrome).then((c) => c || null, () => null);
};

let statePaint = null;   // { key, params } — für den Sprachwechsel gemerkt
function paintState() {
  PAGE_STATE.textContent = statePaint ? t(statePaint.key, statePaint.params) : '';
}

async function refreshStatus() {
  const cfg = await readRookhubConfigFromStorage();
  if (!cfg) statePaint = { key: 'popup.conn.notConnected' };
  else if (cfg.guest) statePaint = { key: 'popup.guest.status' };
  else statePaint = { key: 'welcome.connect.connectedTo', params: { host: hostOf(cfg.url) } };
  paintState();
  setRepEmpty({ cfg });
}
// Die Verbindung zeigt hier die Statuszeile (refreshStatus); nichts Eigenes nachzuführen.
function refreshConnState() {}

// „Mit RookHub-Konto verbinden": die Ein-Klick-Verbindung lebt auf der Willkommensseite (#connect klappt sie auf).
function openRepConnect() {
  try { chrome.tabs.create({ url: chrome.runtime.getURL('welcome.html') + '#connect' }); } catch (e) { /* Kür */ }
}

function applyI18n() {
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.getAttribute('data-i18n')); });
  document.documentElement.lang = rcLang;
  document.title = t('repPage.title');
  if (LANG_SELECT) {
    const auto = I18N.resolveLang(null, navigator.languages);
    const autoOpt = LANG_SELECT.querySelector('option[value=""]');
    if (autoOpt) autoOpt.textContent = t('lang.auto', { lang: LANG_NAMES[auto] || auto });
    LANG_SELECT.value = rcLangStored;
  }
}
function repaintAll() {
  applyI18n();
  paintState();
  for (const neu of repaintHooks) neu();
}

applyI18n();

if (chrome.storage && chrome.storage.local) {
  chrome.storage.local.get(['rcLang'], (r) => {
    rcLangStored = (r && r.rcLang) || '';
    rcLang = I18N.resolveLang(rcLangStored, navigator.languages);
    repaintAll();
  });
}
if (chrome.storage && chrome.storage.onChanged) {
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== 'local' || !ch) return;
    if (ch.rcLang) {
      rcLangStored = ch.rcLang.newValue || '';
      rcLang = I18N.resolveLang(rcLangStored, navigator.languages);
      repaintAll();
    }
    // Verbunden/getrennt (Willkommensseite, Popup) oder Gast angelegt: neu laden.
    if (ch.rookhubConfig || ch.rookhubGuest) refreshStatus();
  });
}

if (LANG_SELECT) {
  LANG_SELECT.addEventListener('change', () => {
    const v = LANG_SELECT.value;
    rcLangStored = v;
    rcLang = I18N.resolveLang(v, navigator.languages);
    try {
      if (v) chrome.storage.local.set({ rcLang: v });
      else chrome.storage.local.remove('rcLang');
    } catch (e) { /* Kür */ }
    repaintAll();
  });
}

// Holt der Worker den Tab wieder nach vorn (Karte erneut geklickt), Liste frisch laden — sie kann sich in RookHub oder im
// Popup geändert haben. reloadRepList kommt aus popup-repertoires.js (lädt nach dieser Datei).
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  refreshStatus().then(() => { if (typeof reloadRepList === 'function') reloadRepList(); });
});

refreshStatus();
