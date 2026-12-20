// Popup: „Videos sichern" (v1.87.0, nur sichtbar, wenn die verbundene RookHub-Instanz die Video-Endpunkte hat). Zeigt den Stand des Hintergrunds (laufendes Video mit
// Prozent/MB/Restzeit, Warteschlange, Fehler) aus chrome.storage.local „rcVideoArchiv" und steuert ihn ({type:'rc-video'}:
// cancel/cancelAll/retry/clearList/resume). Die beiden Knöpfe „Video sichern"/„Alle Videos des Kurses sichern" gehen an die
// Leiste im Kurs-Tab (video-archiv-page.js, {type:'rc-video-page'}). Klassisches Skript im globalen Scope des Popups.

const VD_BOX = document.getElementById('video-box');
const VD_HINT = document.getElementById('vd-hint');
const VD_ONE = document.getElementById('vd-one');
const VD_ALL = document.getElementById('vd-all');
const VD_STATUS = document.getElementById('vd-status');
const VD_CANCEL = document.getElementById('vd-cancel');
const VD_CANCELALL = document.getElementById('vd-cancelall');
const VD_RETRY = document.getElementById('vd-retry');
const VD_CLEAR = document.getElementById('vd-clear');
const VD_RESUME = document.getElementById('vd-resume');
const VD_AUTO = document.getElementById('vd-auto');
const VD_KEY = 'rcVideoArchiv';
const VD_AUTO_KEY = 'rcVideoAuto';   // wie RepCheckVideoQueue.AUTO_KEY: Standard an, nur ein gespeichertes false = aus
let vdAvailable = false;              // verbundene RookHub-Instanz (Konto oder Gast) hat die Video-Endpunkte (Hintergrund: action 'available')
let vdNeedsGuest = false;             // weder Token noch Gast: Box auf Kursseiten trotzdem zeigen, Klick legt nach Zustimmung einen Gast an (v1.87.1)
let vdTabId = null, vdPage = null, vdState = null, vdBoxFuerTab = false;

function vdWorker(action, extra) {
  return new Promise((resolve) => {
    try { chrome.runtime.sendMessage(Object.assign({ type: 'rc-video', action }, extra || {}), (r) => { void chrome.runtime.lastError; resolve(r || null); }); }
    catch (e) { resolve(null); }
  });
}

function vdToPage(action) {
  return new Promise((resolve) => {
    if (vdTabId == null) { resolve(null); return; }
    try { chrome.tabs.sendMessage(vdTabId, { type: 'rc-video-page', action }, (r) => { void chrome.runtime.lastError; resolve(r || null); }); }
    catch (e) { resolve(null); }
  });
}

function vdRender() {
  const st = vdState;
  const aktiv = !!(st && (st.current || (st.queue && st.queue.length) || (st.errors && st.errors.length) || (st.done && st.done.length)));
  if (!(vdAvailable || (vdNeedsGuest && vdBoxFuerTab)) || (!vdPage && !aktiv && !vdBoxFuerTab)) { VD_BOX.style.display = 'none'; return; }
  VD_BOX.style.display = 'block';
  VD_ONE.textContent = t(vdPage && vdPage.site === 'chessable' ? 'video.saveChapter' : 'video.saveOne');
  VD_ALL.textContent = t('video.saveAll');
  VD_ONE.disabled = !vdPage || !vdPage.onCourse || !vdPage.single || !!vdPage.busy;
  VD_ALL.disabled = !vdPage || !vdPage.onCourse || !!vdPage.busy;
  VD_HINT.textContent = vdPage ? (vdPage.onCourse ? (vdPage.message || '') : t('video.popup.notOnCourse'))
    : (vdBoxFuerTab ? t('video.popup.reload') : t('video.popup.notOnCourse'));
  if (!vdAvailable && vdNeedsGuest && vdPage && vdPage.onCourse && !vdPage.message) VD_HINT.textContent = t('video.popup.guest');
  VD_STATUS.textContent = self.RepCheckVideoText ? self.RepCheckVideoText(st, t) : '';
  VD_CANCEL.textContent = t('video.cancel');
  VD_CANCELALL.textContent = t('video.cancelAll');
  VD_RETRY.textContent = t('video.retry');
  VD_CLEAR.textContent = t('video.clearList');
  VD_RESUME.textContent = t('video.resume');
  VD_CANCEL.disabled = !(st && st.current);
  VD_CANCELALL.disabled = !(st && (st.current || (st.queue && st.queue.length)));
  VD_RETRY.disabled = !(st && st.errors && st.errors.length);
  VD_CLEAR.disabled = !(st && ((st.errors && st.errors.length) || (st.done && st.done.length)));
  VD_RESUME.style.display = st && !st.running && (st.current || (st.queue && st.queue.length)) ? 'inline-block' : 'none';
}
repaintHooks.push(() => vdRender());

async function vdInit() {
  const av = await vdWorker('available');
  vdAvailable = !!(av && av.available);
  vdNeedsGuest = !vdAvailable && !!av && av.reason === 'not_connected';
  if (!vdAvailable && !vdNeedsGuest) { vdRender(); return; }
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs && tabs[0];
    if (tab && /^https:\/\/(www\.|old\.)?(chessly|chessable)\.com\//.test(tab.url || '')) {
      vdTabId = tab.id;
      vdBoxFuerTab = true;
      vdPage = await vdToPage('info');
    }
  } catch (e) { /* ohne Tab */ }
  vdState = await vdWorker('state');
  vdRender();
}

// Ohne Konto und ohne Gast: dieselbe Einmal-Zustimmung wie bei „Kurs holen" (ensureImportAccess, popup-guest.js), dann
// die Fähigkeit neu abfragen; erst wenn die Instanz die Video-Endpunkte hat, geht der Klick an die Seite.
async function vdKlick(action) {
  if (!vdAvailable) {
    if (!vdNeedsGuest) return;
    if (!(await ensureImportAccess())) return;
    const av = await vdWorker('available', { force: true });
    vdAvailable = !!(av && av.available);
    vdNeedsGuest = false;
    if (!vdAvailable) { vdRender(); VD_HINT.textContent = t('video.popup.unavailable'); return; }
  }
  await vdToPage(action);
  setTimeout(async () => { vdPage = await vdToPage('info'); vdRender(); }, 800);
}

VD_ONE.addEventListener('click', () => vdKlick('saveOne'));
VD_ALL.addEventListener('click', () => vdKlick('saveAll'));
VD_CANCEL.addEventListener('click', async () => { vdState = await vdWorker('cancel'); vdRender(); });
VD_CANCELALL.addEventListener('click', async () => { vdState = await vdWorker('cancelAll'); vdRender(); });
VD_RETRY.addEventListener('click', async () => { await vdWorker('retry'); vdState = await vdWorker('state'); vdRender(); });
VD_CLEAR.addEventListener('click', async () => { vdState = await vdWorker('clearList'); vdRender(); });
VD_AUTO.addEventListener('change', () => { try { chrome.storage.local.set({ [VD_AUTO_KEY]: !!VD_AUTO.checked }); } catch (e) { /* egal */ } });
try { chrome.storage.local.get(VD_AUTO_KEY, (r) => { VD_AUTO.checked = !(r && r[VD_AUTO_KEY] === false); }); } catch (e) { /* Standard an */ }
VD_RESUME.addEventListener('click', async () => { vdState = await vdWorker('resume'); vdRender(); });
try {
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === 'local' && ch[VD_KEY]) { vdState = ch[VD_KEY].newValue; vdRender(); }
  });
} catch (e) { /* ohne Live-Stand */ }
setInterval(async () => { if ((vdAvailable || vdNeedsGuest) && vdTabId != null) { const p = await vdToPage('info'); if (p) { vdPage = p; vdRender(); } } }, 2000);
vdInit();
