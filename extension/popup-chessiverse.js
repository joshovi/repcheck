// Popup: „Kurs holen" auf chessiverse.com (v1.76.0) — Kursname, Knopf, Status. Steuert chessiverse-activity.js per
// chrome.tabs.sendMessage {type:'rc-chessiverse', action:'state'|'fetch'} und pollt den Zustand, solange das Popup offen ist.
// Klassisches Skript im globalen Scope des Popups (popup.html lädt es nach popup-import.js); beim Laden nur Zugriff auf
// Früheres, die Neubeschriftung beim Sprachwechsel hängt in repaintHooks (popup.js).

const CV_BOX = document.getElementById('chessiverse-import');
const CV_COURSE = document.getElementById('cv-course');
const CV_FETCH = document.getElementById('cv-fetch');
const CV_STATUS = document.getElementById('cv-status');
const CV_DL_LINES = document.getElementById('cv-dl-lines');
const CV_DL_TREE = document.getElementById('cv-dl-tree');
let cvTabId = null, cvPoll = null, lastCvState = null, cvNachgeladen = false;
repaintHooks.push(() => { if (cvTabId != null) cvRender(lastCvState); });

function cvSendOnce(action) {
  return new Promise((resolve) => {
    if (cvTabId == null) { resolve({ resp: null }); return; }
    chrome.tabs.sendMessage(cvTabId, { type: 'rc-chessiverse', action }, (resp) => {
      if (chrome.runtime.lastError) { resolve({ resp: null, error: chrome.runtime.lastError.message || 'runtime error' }); return; }
      resolve({ resp: resp || null });
    });
  });
}

// Kein Empfänger im Tab („Receiving end does not exist": Tab war vor Installation/Update offen, oder die alte Welt ist
// abgehängt) → die Welt EINMAL je Popup nachladen und die Nachricht wiederholen (v1.81.2). Der Guard
// __repcheckChessiverse verhindert ein doppeltes Einrichten.
async function cvSend(action) {
  let r = await cvSendOnce(action);
  if (!r.resp && r.error && !cvNachgeladen && cvTabId != null) {
    cvNachgeladen = true;
    try {
      await chrome.scripting.executeScript({ target: { tabId: cvTabId }, files: manifestScripts('chessiverse-activity.js') });
    } catch (e) { /* ignore */ }
    r = await cvSendOnce(action);
  }
  return r.resp;
}

function cvRender(st) {
  lastCvState = st;
  if (!st) {
    CV_COURSE.textContent = t('import.notReady');
    CV_FETCH.disabled = true;
    CV_DL_LINES.disabled = CV_DL_TREE.disabled = true;
    return;
  }
  CV_COURSE.textContent = st.onCourse
    ? t('cvImport.course', { name: st.courseName || st.courseId })
    : t('cvImport.openCourse');
  CV_FETCH.disabled = !st.onCourse || !!st.busy;
  CV_DL_LINES.disabled = CV_DL_TREE.disabled = !st.onCourse;
  CV_STATUS.textContent = st.status || '';
  CV_STATUS.style.color = st.ok === false ? '#b71c1c' : '#2a8c4a';
}

async function cvTick() { cvRender(await cvSend('state')); }

async function initChessiverseImport() {
  const tab = await getActiveTab();
  if (!tab || !tab.url || !/^https:\/\/(www\.)?chessiverse\.com\//.test(tab.url)) return;
  cvTabId = tab.id;
  CV_BOX.style.display = 'block';
  cvRender(await cvSend('state'));   // lädt die Welt in alte Tabs selbst nach (cvSend)
  CV_FETCH.addEventListener('click', async () => {
    // Ohne Verbindung: einmal zustimmen, dann Gastprofil (popup-guest.js, v1.80.0).
    if (!(await ensureImportAccess())) return;
    CV_FETCH.disabled = true;
    CV_STATUS.textContent = t('cvImport.reading');
    cvRender(await cvSend('fetch'));
  });
  // Zwei Knöpfe (v1.80.1): eine Partie je Linie bzw. alles als ein Zugbaum.
  for (const [knopf, format] of [[CV_DL_LINES, 'lines'], [CV_DL_TREE, 'tree']]) {
    knopf.addEventListener('click', () => {
      const st = lastCvState;
      if (st && st.onCourse) downloadCoursePgn('chessiverse', st.courseId, st.courseName, knopf, format);
    });
  }
  cvPoll = setInterval(cvTick, 1500);
  window.addEventListener('unload', () => { if (cvPoll) clearInterval(cvPoll); });
}
initChessiverseImport();
