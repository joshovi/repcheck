// Popup: old.chessly.com-Kurse nach RookHub (v1.79.0) — Kursname, „Kurs holen" mit Bannrisiko-Rückfrage (nennt den Kurs),
// Stopp, „Mitschnitt importieren", Fortschritt, Status und der Hinweis nach einer unerwarteten Antwort
// (rcChesslyCrawlAlert, mit Rückfrage vor dem nächsten Holen). Steuert chessly-activity.js per
// chrome.tabs.sendMessage {type:'rc-chessly', action:'state'|'crawl'|'stop'|'importCaptured'} und pollt den Zustand.
// Auf der neuen chessly.com (Chessly 2.0) nur ein Hinweis auf old.chessly.com — dort liefert die API Kursinhalte nur mit Abo.
// Klassisches Skript im globalen Scope des Popups (nach popup-chesscom-course.js); Neubeschriftung über repaintHooks.

const CL_BOX = document.getElementById('chessly-import');
const CL_COURSE = document.getElementById('cl-course');
const CL_CRAWL = document.getElementById('cl-crawl');
const CL_IMPORTCAP = document.getElementById('cl-importcap');
const CL_PROGRESS = document.getElementById('cl-progress');
const CL_STATUS = document.getElementById('cl-status');
const CL_ALERT = document.getElementById('cl-alert');
const CL_WARN = document.getElementById('cl-warn');
const CL_NEWSITE = document.getElementById('cl-newsite');
const CL_DL_LINES = document.getElementById('cl-dl-lines');
const CL_DL_TREE = document.getElementById('cl-dl-tree');
const CL_ALERT_KEY = 'rcChesslyCrawlAlert';
let clTabId = null, clPoll = null, lastClState = null, clAlert = null;
repaintHooks.push(() => { if (clTabId != null) { clRender(lastClState); clPaintAlert(); } });

function clSend(action) {
  return new Promise((resolve) => {
    if (clTabId == null) { resolve(null); return; }
    chrome.tabs.sendMessage(clTabId, { type: 'rc-chessly', action }, (resp) => {
      if (chrome.runtime.lastError) { resolve(null); return; }
      resolve(resp || null);
    });
  });
}

function clRender(st) {
  lastClState = st;
  if (!st) {
    CL_COURSE.textContent = t('import.notReady');
    CL_CRAWL.disabled = true;
    CL_IMPORTCAP.style.display = 'none';
    CL_DL_LINES.disabled = CL_DL_TREE.disabled = true;
    return;
  }
  if (!st.onCourse) CL_COURSE.textContent = t('clImport.openCourse');
  else {
    let text = t('clImport.course', { name: st.courseName || st.courseId });
    if (st.lessons != null) text += ' · ' + t('clImport.lessons', { count: st.lessons, models: st.models || 0 });
    CL_COURSE.textContent = text;
  }
  CL_CRAWL.textContent = st.busy ? t('ccImport.stop') : t('clImport.crawl');
  CL_CRAWL.disabled = !st.onCourse || !!st.stopping || st.licensed === false;
  CL_DL_LINES.disabled = CL_DL_TREE.disabled = !st.onCourse || !st.courseId;
  CL_IMPORTCAP.style.display = st.onCourse && st.captured > 0 ? 'block' : 'none';
  CL_IMPORTCAP.textContent = t('clImport.importCaptured', { count: st.captured || 0 });
  CL_IMPORTCAP.disabled = !!st.busy;
  CL_PROGRESS.textContent = st.progress || '';
  CL_STATUS.textContent = st.status || (st.onCourse && st.licensed === false ? t('clImport.err.noLicense') : '');
  CL_STATUS.style.color = st.ok === false || (!st.status && st.licensed === false) ? '#b71c1c' : '#2a8c4a';
}

// ---- Hinweis nach einer unerwarteten Antwort (bleibt, bis er ausgeblendet oder ein neuer Lauf bestätigt wird) ----
function clPaintAlert() {
  if (!clAlert) { CL_ALERT.style.display = 'none'; CL_ALERT.replaceChildren(); return; }
  const teile = [];
  const titel = document.createElement('b');
  titel.textContent = t('clImport.alert.title');
  teile.push(titel);
  const absatz = (text, cls) => { const d = document.createElement('div'); d.textContent = text; if (cls) d.className = cls; teile.push(d); };
  absatz(t('clImport.alert.body'));
  if (clAlert.banned) absatz(t('clImport.alert.banned') + (clAlert.adminNotified ? ' ' + t('import.unexpected.adminsNotified') : ''));
  if (clAlert.saved) absatz(t('clImport.alert.saved', { count: clAlert.saved }));
  let wann = '';
  try { wann = clAlert.at ? new Date(clAlert.at).toLocaleString(rcLang) : ''; } catch (e) { /* ohne Zeit */ }
  absatz([clAlert.courseName || clAlert.courseId, clAlert.detail, wann].filter(Boolean).join(' · '), 'ci-alert-detail');
  const zeile = document.createElement('div');
  zeile.className = 'ci-alert-row';
  const ausblenden = document.createElement('button');
  ausblenden.type = 'button';
  ausblenden.textContent = t('import.unexpected.dismiss');
  ausblenden.addEventListener('click', () => { try { chrome.storage.local.remove(CL_ALERT_KEY); } catch (e) { /* egal */ } });
  const discord = document.createElement('a');
  discord.href = DISCORD_URL; discord.target = '_blank'; discord.rel = 'noopener';
  discord.textContent = t('import.unexpected.discord');
  zeile.append(ausblenden, discord);
  teile.push(zeile);
  CL_ALERT.replaceChildren(...teile);
  CL_ALERT.style.display = 'block';
}

// ---- Bannrisiko-Rückfrage: jedes Mal, mit dem Kursnamen ----
function clHideWarn() { CL_WARN.style.display = 'none'; CL_WARN.replaceChildren(); }

function clShowWarn() {
  const st = lastClState;
  if (!st || !st.onCourse) return;
  const teile = [];
  const absatz = (text) => { const d = document.createElement('div'); d.textContent = text; teile.push(d); };
  if (clAlert) absatz(t('clImport.alert.rerunConfirm', { detail: clAlert.detail || '' }));
  const titel = document.createElement('b');
  titel.textContent = t('import.warn.title');
  teile.push(titel);
  absatz(t('import.warn.course', { name: st.courseName || st.courseId }));
  absatz(t('clImport.warn.body'));
  absatz(t('import.warn.own'));
  absatz(t('import.warn.confirm'));
  const zeile = document.createElement('div');
  zeile.className = 'ci-alert-row';
  const weiter = document.createElement('button');
  weiter.type = 'button';
  weiter.textContent = t('import.warn.yes');
  weiter.addEventListener('click', clStartCrawl);
  const abbrechen = document.createElement('button');
  abbrechen.type = 'button';
  abbrechen.textContent = t('import.cancel');
  abbrechen.addEventListener('click', clHideWarn);
  zeile.append(weiter, abbrechen);
  teile.push(zeile);
  CL_WARN.replaceChildren(...teile);
  CL_WARN.style.display = 'block';
}

async function clStartCrawl() {
  clHideWarn();
  // Ohne Verbindung: einmal zustimmen, dann Gastprofil (popup-guest.js, v1.80.0).
  if (!(await ensureImportAccess())) return;
  if (clAlert) { try { chrome.storage.local.remove(CL_ALERT_KEY); } catch (e) { /* egal */ } }
  CL_STATUS.textContent = t('import.starting');
  clRender(await clSend('crawl'));
}

async function clTick() { clRender(await clSend('state')); }

async function initChesslyImport() {
  const tab = await getActiveTab();
  if (!tab || !tab.url) return;
  if (/^https:\/\/(www\.)?chessly\.com\//.test(tab.url)) {
    // Chessly 2.0: kein Import (Kursinhalte nur mit Abo, andere API) — nur der Verweis auf die alte Seite.
    CL_BOX.style.display = 'block';
    CL_NEWSITE.style.display = 'block';
    CL_COURSE.textContent = '';
    CL_CRAWL.style.display = 'none';
    CL_DL_LINES.style.display = CL_DL_TREE.style.display = 'none';
    return;
  }
  if (!/^https:\/\/old\.chessly\.com\//.test(tab.url)) return;
  clTabId = tab.id;
  CL_BOX.style.display = 'block';
  try {
    chrome.storage.local.get(CL_ALERT_KEY, (r) => { clAlert = (r && r[CL_ALERT_KEY]) || null; clPaintAlert(); });
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area === 'local' && ch[CL_ALERT_KEY]) { clAlert = ch[CL_ALERT_KEY].newValue || null; clPaintAlert(); }
    });
  } catch (e) { /* ohne storage kein Hinweis */ }
  let st = await clSend('state');
  if (!st) {
    // Tab war vor Installation/Update offen: die isolierte Welt nachladen. Der Mitschnitt (MAIN-World) fehlt bis zum
    // Neuladen — „Kurs holen" geht trotzdem.
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: manifestScripts('chessly-activity.js') });
    } catch (e) { /* ignore */ }
    st = await clSend('state');
  }
  clRender(st);
  CL_CRAWL.addEventListener('click', async () => {
    if (lastClState && lastClState.busy) { clRender(await clSend('stop')); return; }
    clShowWarn();
  });
  CL_IMPORTCAP.addEventListener('click', async () => {
    if (!(await ensureImportAccess())) return;
    CL_IMPORTCAP.disabled = true;
    clRender(await clSend('importCaptured'));
  });
  // Zwei Knöpfe (v1.80.1): eine Partie je Linie bzw. alles als ein Zugbaum.
  for (const [knopf, format] of [[CL_DL_LINES, 'lines'], [CL_DL_TREE, 'tree']]) {
    knopf.addEventListener('click', () => {
      const st = lastClState;
      if (st && st.onCourse) downloadCoursePgn('chessly', st.courseId, st.courseName, knopf, format);
    });
  }
  clPoll = setInterval(clTick, 1500);
  window.addEventListener('unload', () => { if (clPoll) clearInterval(clPoll); });
}
initChesslyImport();
