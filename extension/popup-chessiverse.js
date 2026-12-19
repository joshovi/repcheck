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
let cvTabId = null, cvPoll = null, lastCvState = null;
repaintHooks.push(() => { if (cvTabId != null) cvRender(lastCvState); });

function cvSend(action) {
  return new Promise((resolve) => {
    if (cvTabId == null) { resolve(null); return; }
    chrome.tabs.sendMessage(cvTabId, { type: 'rc-chessiverse', action }, (resp) => {
      if (chrome.runtime.lastError) { resolve(null); return; }
      resolve(resp || null);
    });
  });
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
  let st = await cvSend('state');
  if (!st) {
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: manifestScripts('chessiverse-activity.js') });
    } catch (e) { /* ignore */ }
    st = await cvSend('state');
  }
  cvRender(st);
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
