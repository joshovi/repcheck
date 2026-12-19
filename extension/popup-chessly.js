// Popup: Chessly-Kurse nach RookHub — old.chessly.com (v1.79.0, gekaufte Kurse) und chessly.com (Chessly 2.0 mit Abo,
// v1.81.0). Kursname, „Kurs holen" mit Bannrisiko-Rückfrage (nennt den Kurs), auf chessly.com zusätzlich „Alle Kurse holen"
// (Rückfrage nennt die Zahl der Kurse), Stopp, „Mitschnitt importieren", Fortschritt, Status und der Hinweis nach einer
// unerwarteten Antwort (rcChesslyCrawlAlert, mit Rückfrage vor dem nächsten Holen). Steuert chessly-activity.js
// ({type:'rc-chessly'}) bzw. chessly2-activity.js ({type:'rc-chessly2'}) per chrome.tabs.sendMessage
// {action:'state'|'crawl'|'crawlAll'|'stop'|'importCaptured'} und pollt den Zustand.
// Klassisches Skript im globalen Scope des Popups (nach popup-chesscom-course.js); Neubeschriftung über repaintHooks.

const CL_BOX = document.getElementById('chessly-import');
const CL_COURSE = document.getElementById('cl-course');
const CL_CRAWL = document.getElementById('cl-crawl');
const CL_IMPORTCAP = document.getElementById('cl-importcap');
const CL_PROGRESS = document.getElementById('cl-progress');
const CL_STATUS = document.getElementById('cl-status');
const CL_ALERT = document.getElementById('cl-alert');
const CL_WARN = document.getElementById('cl-warn');
const CL_CRAWLALL = document.getElementById('cl-crawlall');
const CL_DL_LINES = document.getElementById('cl-dl-lines');
const CL_DL_TREE = document.getElementById('cl-dl-tree');
const CL_ALERT_KEY = 'rcChesslyCrawlAlert';
let clTabId = null, clPoll = null, lastClState = null, clAlert = null;
let clType = 'rc-chessly';   // chessly.com (2.0): 'rc-chessly2'
repaintHooks.push(() => { if (clTabId != null) { clRender(lastClState); clPaintAlert(); } });

// Antwortet das Content-Script nicht (Tab hängt, Erweiterung überlastet), gibt clSend nach CL_SEND_TIMEOUT_MS auf, statt
// eine Antwort für immer offen zu halten (v1.81.1).
const CL_SEND_TIMEOUT_MS = 10000;
function clSend(action, extra) {
  return new Promise((resolve) => {
    if (clTabId == null) { resolve(null); return; }
    let fertig = false;
    const ende = (v) => { if (fertig) return; fertig = true; clearTimeout(uhr); resolve(v); };
    const uhr = setTimeout(() => ende(null), CL_SEND_TIMEOUT_MS);
    try {
      chrome.tabs.sendMessage(clTabId, Object.assign({ type: clType, action }, extra || {}), (resp) => {
        if (chrome.runtime.lastError) { ende(null); return; }
        ende(resp || null);
      });
    } catch (e) { ende(null); }
  });
}

// Stand eines abgebrochenen „Alle Kurse holen" (chessly2-activity.js schreibt ihn nach jedem Kurs, v1.81.1).
function clResumeInfo() {
  return new Promise((resolve) => {
    const L2 = self.RepCheckChessly2;
    if (!L2) { resolve(null); return; }
    try { chrome.storage.local.get(L2.RUN_KEY, (r) => resolve(L2.resumeInfo(r && r[L2.RUN_KEY], Date.now()))); }
    catch (e) { resolve(null); }
  });
}

function clRender(st) {
  lastClState = st;
  if (!st) {
    CL_COURSE.textContent = t('import.notReady');
    CL_CRAWL.disabled = true;
    CL_CRAWLALL.disabled = true;
    CL_IMPORTCAP.style.display = 'none';
    CL_DL_LINES.disabled = CL_DL_TREE.disabled = true;
    return;
  }
  const neu = st.site === 'chessly2';
  if (!st.onCourse) CL_COURSE.textContent = t(neu ? 'clImport2.openCourse' : 'clImport.openCourse');
  else {
    let text = t('clImport.course', { name: st.courseName || st.courseId });
    if (st.lessons != null) text += ' · ' + t(neu ? (st.legacy ? 'clImport2.lessons' : 'clImport2.studies') : 'clImport.lessons', { count: st.lessons, models: st.models || 0 });
    CL_COURSE.textContent = text;
  }
  const gesperrt = st.licensed === false || st.subscribed === false;
  const allesLaeuft = !!st.busy && st.mode === 'all';
  CL_CRAWL.textContent = st.busy && !allesLaeuft ? t('ccImport.stop') : t('clImport.crawl');
  CL_CRAWL.disabled = !st.onCourse || !!st.stopping || gesperrt || allesLaeuft;
  CL_CRAWLALL.style.display = neu ? 'block' : 'none';
  CL_CRAWLALL.textContent = allesLaeuft ? t('ccImport.stop') : t('clImport2.crawlAll');
  CL_CRAWLALL.disabled = !!st.stopping || gesperrt || (!!st.busy && !allesLaeuft);
  CL_DL_LINES.disabled = CL_DL_TREE.disabled = !st.onCourse || !st.courseId;
  CL_IMPORTCAP.style.display = st.onCourse && st.captured > 0 ? 'block' : 'none';
  CL_IMPORTCAP.textContent = t(neu ? 'clImport2.importCaptured' : 'clImport.importCaptured', { count: st.captured || 0 });
  CL_IMPORTCAP.disabled = !!st.busy;
  CL_PROGRESS.textContent = st.progress || '';
  const sperrText = st.subscribed === false ? t('clImport2.err.noSub') : (st.onCourse && st.licensed === false ? t('clImport.err.noLicense') : '');
  CL_STATUS.textContent = st.status || sperrText;
  CL_STATUS.style.color = st.ok === false || (!st.status && sperrText) ? '#b71c1c' : '#2a8c4a';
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

async function clShowWarn(alle) {
  const st = lastClState;
  if (!st || (!alle && !st.onCourse)) return;
  const fort = alle && st.site === 'chessly2' ? await clResumeInfo() : null;
  const neu = st.site === 'chessly2';
  const teile = [];
  const absatz = (text) => { const d = document.createElement('div'); d.textContent = text; teile.push(d); };
  if (clAlert) absatz(t('clImport.alert.rerunConfirm', { detail: clAlert.detail || '' }));
  const titel = document.createElement('b');
  titel.textContent = t('import.warn.title');
  teile.push(titel);
  if (alle) absatz(t('clImport2.warn.all', { count: st.catalogCount != null ? st.catalogCount : '?' }));
  else absatz(t('import.warn.course', { name: st.courseName || st.courseId }));
  absatz(t(neu ? 'clImport2.warn.body' : 'clImport.warn.body'));
  absatz(t('import.warn.own'));
  absatz(t('import.warn.confirm'));
  const zeile = document.createElement('div');
  zeile.className = 'ci-alert-row';
  const knopf = (text, fn) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.addEventListener('click', fn); return b; };
  if (fort) {
    // Abgebrochener Lauf: fortsetzen (fertige Kurse ohne Abruf überspringen) oder neu von vorn.
    let wann = '';
    try { wann = new Date(fort.at).toLocaleString(rcLang); } catch (e) { /* ohne Zeit */ }
    absatz(t('clImport2.resume.offer', { done: fort.done, total: fort.total, when: wann }));
    zeile.append(
      knopf(t('clImport2.resume.continue', { next: fort.next, total: fort.total }), () => clStartCrawl('crawlAll', { resume: true })),
      knopf(t('clImport2.resume.restart'), () => clStartCrawl('crawlAll', { resume: false })),
      knopf(t('import.cancel'), clHideWarn));
  } else {
    zeile.append(knopf(t('import.warn.yes'), () => clStartCrawl(alle ? 'crawlAll' : 'crawl')), knopf(t('import.cancel'), clHideWarn));
  }
  teile.push(zeile);
  CL_WARN.replaceChildren(...teile);
  CL_WARN.style.display = 'block';
}

async function clStartCrawl(action, extra) {
  clHideWarn();
  // Ohne Verbindung: einmal zustimmen, dann Gastprofil (popup-guest.js, v1.80.0).
  if (!(await ensureImportAccess())) return;
  if (clAlert) { try { chrome.storage.local.remove(CL_ALERT_KEY); } catch (e) { /* egal */ } }
  CL_STATUS.textContent = t('import.starting');
  clRender(await clSend(action || 'crawl', extra));
}

// Nie zwei Abfragen gleichzeitig: antwortet der Tab langsam, stauen sich sonst alle 1,5 s neue an (v1.81.1).
let clTickBusy = false;
async function clTick() {
  if (clTickBusy) return;
  clTickBusy = true;
  try { clRender(await clSend('state')); } finally { clTickBusy = false; }
}

async function initChesslyImport() {
  const tab = await getActiveTab();
  if (!tab || !tab.url) return;
  // Chessly 2.0 (chessly.com, Abo) hat eine eigene Welt (chessly2-activity.js), Chessly 1.0 (old.chessly.com) die alte.
  const neu = /^https:\/\/(www\.)?chessly\.com\//.test(tab.url);
  if (!neu && !/^https:\/\/old\.chessly\.com\//.test(tab.url)) return;
  clType = neu ? 'rc-chessly2' : 'rc-chessly';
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
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: neu ? manifestScripts('chessly2-activity.js') : manifestScripts('chessly-activity.js') });
    } catch (e) { /* ignore */ }
    st = await clSend('state');
  }
  clRender(st);
  CL_CRAWL.addEventListener('click', async () => {
    if (lastClState && lastClState.busy) { clRender(await clSend('stop')); return; }
    clShowWarn(false);
  });
  CL_CRAWLALL.addEventListener('click', async () => {
    if (lastClState && lastClState.busy) { clRender(await clSend('stop')); return; }
    clShowWarn(true);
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
