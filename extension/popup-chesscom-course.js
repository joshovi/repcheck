// Popup: chess.com-Kurse nach RookHub (v1.77.0) — Kursname, „Kurs holen" mit Bannrisiko-Rückfrage (nennt den Kurs),
// Stopp, „Mitschnitt importieren", Fortschritt, Status und der Hinweis nach einer unerwarteten Antwort
// (rcChesscomCrawlAlert, mit Rückfrage vor dem nächsten Holen). Steuert chesscom-course-activity.js per
// chrome.tabs.sendMessage {type:'rc-chesscom-course', action:'state'|'crawl'|'stop'|'importCaptured'} und pollt den Zustand.
// Klassisches Skript im globalen Scope des Popups (nach popup-chessiverse.js); Neubeschriftung über repaintHooks.

const CC_BOX = document.getElementById('chesscom-course-import');
const CC_COURSE = document.getElementById('cc-course');
const CC_CRAWL = document.getElementById('cc-crawl');
const CC_IMPORTCAP = document.getElementById('cc-importcap');
const CC_PROGRESS = document.getElementById('cc-progress');
const CC_STATUS = document.getElementById('cc-status');
const CC_ALERT = document.getElementById('cc-alert');
const CC_WARN = document.getElementById('cc-warn');
const CC_DL_LINES = document.getElementById('cc-dl-lines');
const CC_DL_TREE = document.getElementById('cc-dl-tree');
const CC_ALERT_KEY = 'rcChesscomCrawlAlert';
let ccTabId = null, ccPoll = null, lastCcState = null, ccAlert = null;
repaintHooks.push(() => { if (ccTabId != null) { ccRender(lastCcState); ccPaintAlert(); } });

function ccSend(action) {
  return new Promise((resolve) => {
    if (ccTabId == null) { resolve(null); return; }
    chrome.tabs.sendMessage(ccTabId, { type: 'rc-chesscom-course', action }, (resp) => {
      if (chrome.runtime.lastError) { resolve(null); return; }
      resolve(resp || null);
    });
  });
}

function ccRender(st) {
  lastCcState = st;
  if (!st) {
    CC_COURSE.textContent = t('import.notReady');
    CC_CRAWL.disabled = true;
    CC_IMPORTCAP.style.display = 'none';
    CC_DL_LINES.disabled = CC_DL_TREE.disabled = true;
    return;
  }
  if (!st.onCourse) CC_COURSE.textContent = t('ccImport.openCourse');
  else {
    let text = t('ccImport.course', { name: st.courseName || st.courseId });
    if (st.variations != null) text += ' · ' + t('ccImport.variations', { count: st.variations, fetchable: st.fetchable });
    CC_COURSE.textContent = text;
  }
  CC_CRAWL.textContent = st.busy ? t('ccImport.stop') : t('ccImport.crawl');
  CC_CRAWL.disabled = !st.onCourse || !!st.stopping;
  CC_DL_LINES.disabled = CC_DL_TREE.disabled = !st.onCourse || !st.courseId;
  CC_IMPORTCAP.style.display = st.onCourse && st.captured > 0 ? 'block' : 'none';
  CC_IMPORTCAP.textContent = t('ccImport.importCaptured', { count: st.captured || 0 });
  CC_IMPORTCAP.disabled = !!st.busy;
  CC_PROGRESS.textContent = st.progress || '';
  CC_STATUS.textContent = st.status || (st.onCourse && st.loggedIn === false ? t('ccImport.err.login') : '');
  CC_STATUS.style.color = st.ok === false || (!st.status && st.loggedIn === false) ? '#b71c1c' : '#2a8c4a';
}

// ---- Hinweis nach einer unerwarteten Antwort (bleibt, bis er ausgeblendet oder ein neuer Lauf bestätigt wird) ----
function ccPaintAlert() {
  if (!ccAlert) { CC_ALERT.style.display = 'none'; CC_ALERT.replaceChildren(); return; }
  const teile = [];
  const titel = document.createElement('b');
  titel.textContent = t('ccImport.alert.title');
  teile.push(titel);
  const absatz = (text, cls) => { const d = document.createElement('div'); d.textContent = text; if (cls) d.className = cls; teile.push(d); };
  absatz(t('ccImport.alert.body'));
  if (ccAlert.banned) absatz(t('ccImport.alert.banned') + (ccAlert.adminNotified ? ' ' + t('import.unexpected.adminsNotified') : ''));
  if (ccAlert.saved) absatz(t('ccImport.alert.saved', { count: ccAlert.saved }));
  let wann = '';
  try { wann = ccAlert.at ? new Date(ccAlert.at).toLocaleString(rcLang) : ''; } catch (e) { /* ohne Zeit */ }
  absatz([ccAlert.courseName || ccAlert.courseId, ccAlert.detail, wann].filter(Boolean).join(' · '), 'ci-alert-detail');
  const zeile = document.createElement('div');
  zeile.className = 'ci-alert-row';
  const ausblenden = document.createElement('button');
  ausblenden.type = 'button';
  ausblenden.textContent = t('import.unexpected.dismiss');
  ausblenden.addEventListener('click', () => { try { chrome.storage.local.remove(CC_ALERT_KEY); } catch (e) { /* egal */ } });
  const discord = document.createElement('a');
  discord.href = DISCORD_URL; discord.target = '_blank'; discord.rel = 'noopener';
  discord.textContent = t('import.unexpected.discord');
  zeile.append(ausblenden, discord);
  teile.push(zeile);
  CC_ALERT.replaceChildren(...teile);
  CC_ALERT.style.display = 'block';
}

// ---- Bannrisiko-Rückfrage: jedes Mal, mit dem Kursnamen (kein „nicht mehr anzeigen" — ein Kurs wird selten geholt) ----
function ccHideWarn() { CC_WARN.style.display = 'none'; CC_WARN.replaceChildren(); }

function ccShowWarn() {
  const st = lastCcState;
  if (!st || !st.onCourse) return;
  const teile = [];
  const absatz = (text) => { const d = document.createElement('div'); d.textContent = text; teile.push(d); };
  if (ccAlert) absatz(t('ccImport.alert.rerunConfirm', { detail: ccAlert.detail || '' }));
  const titel = document.createElement('b');
  titel.textContent = t('import.warn.title');
  teile.push(titel);
  absatz(t('import.warn.course', { name: st.courseName || st.courseId }));
  absatz(t('ccImport.warn.body'));
  absatz(t('import.warn.own'));
  absatz(t('import.warn.confirm'));
  const zeile = document.createElement('div');
  zeile.className = 'ci-alert-row';
  const weiter = document.createElement('button');
  weiter.type = 'button';
  weiter.textContent = t('import.warn.yes');
  weiter.addEventListener('click', ccStartCrawl);
  const abbrechen = document.createElement('button');
  abbrechen.type = 'button';
  abbrechen.textContent = t('import.cancel');
  abbrechen.addEventListener('click', ccHideWarn);
  zeile.append(weiter, abbrechen);
  teile.push(zeile);
  CC_WARN.replaceChildren(...teile);
  CC_WARN.style.display = 'block';
}

async function ccStartCrawl() {
  ccHideWarn();
  // Ohne Verbindung: einmal zustimmen, dann Gastprofil (popup-guest.js, v1.80.0).
  if (!(await ensureImportAccess())) return;
  if (ccAlert) { try { chrome.storage.local.remove(CC_ALERT_KEY); } catch (e) { /* egal */ } }
  CC_STATUS.textContent = t('import.starting');
  ccRender(await ccSend('crawl'));
}

async function ccTick() { ccRender(await ccSend('state')); }

async function initChesscomCourseImport() {
  const tab = await getActiveTab();
  if (!tab || !tab.url || !/^https:\/\/www\.chess\.com\/courses\//.test(tab.url)) return;
  ccTabId = tab.id;
  CC_BOX.style.display = 'block';
  try {
    chrome.storage.local.get(CC_ALERT_KEY, (r) => { ccAlert = (r && r[CC_ALERT_KEY]) || null; ccPaintAlert(); });
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area === 'local' && ch[CC_ALERT_KEY]) { ccAlert = ch[CC_ALERT_KEY].newValue || null; ccPaintAlert(); }
    });
  } catch (e) { /* ohne storage kein Hinweis */ }
  let st = await ccSend('state');
  if (!st) {
    // Tab war vor Installation/Update offen: erst chess.js + Sprachtabelle (gehören zum www.chess.com-Eintrag; i18n darf
    // nicht doppelt laufen), dann die Kurs-Welt. Der Mitschnitt (MAIN-World) fehlt bis zum Neuladen — „Kurs holen" geht trotzdem.
    try {
      const [probe] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => !!self.RepCheckI18n && typeof Chess !== 'undefined' });
      if (!probe || !probe.result) {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: manifestScripts('content.js').filter((f) => f === 'chess.min.js' || f === 'lib/i18n.js') });
      }
    } catch (e) { /* ignore */ }
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: manifestScripts('chesscom-course-activity.js') });
    } catch (e) { /* ignore */ }
    st = await ccSend('state');
  }
  ccRender(st);
  CC_CRAWL.addEventListener('click', async () => {
    if (lastCcState && lastCcState.busy) { ccRender(await ccSend('stop')); return; }
    ccShowWarn();
  });
  CC_IMPORTCAP.addEventListener('click', async () => {
    if (!(await ensureImportAccess())) return;
    CC_IMPORTCAP.disabled = true;
    ccRender(await ccSend('importCaptured'));
  });
  // Zwei Knöpfe (v1.80.1): eine Partie je Linie bzw. alles als ein Zugbaum.
  for (const [knopf, format] of [[CC_DL_LINES, 'lines'], [CC_DL_TREE, 'tree']]) {
    knopf.addEventListener('click', () => {
      const st = lastCcState;
      if (st && st.onCourse) downloadCoursePgn('chesscom', st.courseId, st.courseName, knopf, format);
    });
  }
  ccPoll = setInterval(ccTick, 1500);
  window.addEventListener('unload', () => { if (ccPoll) clearInterval(ccPoll); });
}
initChesscomCourseImport();
