// Popup: „Videos sichern" (v1.87.0, nur sichtbar, wenn die verbundene RookHub-Instanz die Video-Endpunkte hat). Seit v1.88.5
// (Popup-Umbau) die EINZIGE Oberfläche dafür — die schwebende Leiste auf Chessable/Chessly ist entfallen. Zeigt den Stand des
// Hintergrunds aus chrome.storage.local „rcVideoArchiv" als Karte (Titel, Balken, „11 % · 176 MB · 1080p" / „noch ~1:27 h",
// Pause + Abbrechen), darunter die Live-Zeile „Warteschlange: N · gesichert: M" und „Meine Videos ↗", und steuert ihn
// ({type:'rc-video'}: pause/resume/cancel/cancelAll/retry/clearList). Die Knöpfe „Dieses Kapitel"/„Ganzer Kurs" gehen an das
// Skript im Kurs-Tab (video-archiv-page.js, {type:'rc-video-page'}), das die Videos sucht. Klassisches Skript im Popup-Scope.

const VD_BOX = document.getElementById('video-box');
const VD_HINT = document.getElementById('vd-hint');
const VD_ONE = document.getElementById('vd-one');
const VD_ALL = document.getElementById('vd-all');
const VD_CARD = document.getElementById('vd-card');
const VD_TITLE = document.getElementById('vd-title');
const VD_BAR = document.getElementById('vd-bar-fill');
const VD_PROG = document.getElementById('vd-prog');
const VD_ETA = document.getElementById('vd-eta');
const VD_PAUSE = document.getElementById('vd-pause');
const VD_CANCEL = document.getElementById('vd-cancel');
const VD_LIVE = document.getElementById('vd-live');
const VD_MINE = document.getElementById('vd-mine');
const VD_EXTRA = document.getElementById('vd-extra');
const VD_RESUME = document.getElementById('vd-resume');
const VD_CANCELALL = document.getElementById('vd-cancelall');
const VD_RETRY = document.getElementById('vd-retry');
const VD_CLEAR = document.getElementById('vd-clear');
const VD_KEY = 'rcVideoArchiv';
const VD_PHASEN = { start: 'video.phase.start', config: 'video.phase.config', subtitles: 'video.phase.subtitles', download: 'video.phase.download', claim: 'video.phase.claim', processing: 'video.phase.processing' };
const VD_STOPP = { auth: 'video.err.auth', not_connected: 'video.err.not_connected' };
let vdAvailable = false;              // verbundene RookHub-Instanz (Konto oder Gast) hat die Video-Endpunkte (Hintergrund: action 'available')
let vdNeedsGuest = false;             // weder Token noch Gast: Box auf Kursseiten trotzdem zeigen, Klick legt nach Zustimmung einen Gast an (v1.87.1)
let vdTabId = null, vdPage = null, vdState = null, vdBoxFuerTab = false, vdMineUrl = null;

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

/** Restzeit kurz: „~1:27 h" bzw. „~12 min". */
function vdKurz(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? h + ':' + (m < 10 ? '0' : '') + m + ' h' : Math.max(1, m) + ' min';
}

const vdZeig = (el, an) => { el.style.display = an ? '' : 'none'; };

function vdRender() {
  const st = vdState;
  const S = self.RepCheckVideoStatus;
  const q = (st && st.queue) || [], fertig = (st && st.done) || [], fehler = (st && st.errors) || [];
  const cur = st && st.current && st.current.item ? st.current : null;
  const aktiv = !!(cur || q.length || fehler.length || fertig.length);
  if (!(vdAvailable || (vdNeedsGuest && vdBoxFuerTab)) || (!vdPage && !aktiv && !vdBoxFuerTab)) { VD_BOX.style.display = 'none'; return; }
  VD_BOX.style.display = 'block';
  const chessable = vdPage && vdPage.site === 'chessable';
  VD_ONE.textContent = t(chessable ? 'video.btnChapter' : 'video.btnLesson');
  VD_ONE.title = t(chessable ? 'video.saveChapter' : 'video.saveOne');
  VD_ALL.textContent = t('video.btnCourse');
  VD_ALL.title = t('video.saveAll');
  VD_ONE.disabled = !vdPage || !vdPage.onCourse || !vdPage.single || !!vdPage.busy;
  VD_ALL.disabled = !vdPage || !vdPage.onCourse || !!vdPage.busy;
  let hint = vdPage ? (vdPage.onCourse ? (vdPage.message || '') : t('video.popup.notOnCourse'))
    : (vdBoxFuerTab ? t('video.popup.reload') : t('video.popup.notOnCourse'));
  if (!vdAvailable && vdNeedsGuest && vdPage && vdPage.onCourse && !vdPage.message) hint = t('video.popup.guest');
  VD_HINT.textContent = hint;
  vdZeig(VD_HINT, !!hint);
  VD_HINT.style.color = vdPage && vdPage.message && vdPage.ok === false ? '#b71c1c' : '#7a8a9a';

  // Karte: laufendes (oder angehaltenes) Video
  vdZeig(VD_CARD, !!cur);
  if (cur) {
    const it = cur.item;
    VD_TITLE.textContent = it.title || it.lessonTitle || it.chapterTitle || ('Vimeo ' + it.vimeoId);
    VD_TITLE.title = VD_TITLE.textContent;
    const pct = S ? S.prozent(cur) : 0;
    VD_BAR.style.width = pct + '%';
    let prog = cur.phase === 'download' && cur.totalSec
      ? t('video.cardProgress', { percent: pct, mb: Math.round((Number(cur.bytesSent) || 0) / 1048576), height: cur.height || '?' })
      : t(VD_PHASEN[cur.phase] || VD_PHASEN.start);
    if (!st.running) prog += ' · ' + t('video.paused');
    VD_PROG.textContent = prog;
    VD_ETA.textContent = st.running && cur.phase === 'download' && cur.etaSec != null ? t('video.cardEta', { eta: vdKurz(cur.etaSec) }) : '';
    vdZeig(VD_PAUSE, !!st.running);
  }
  VD_LIVE.textContent = aktiv ? t('video.live', { count: q.length, done: fertig.length }) : t('video.none');
  vdZeig(VD_MINE, !!vdMineUrl);

  const extra = [];
  if (st && VD_STOPP[st.stopReason]) extra.push(t(VD_STOPP[st.stopReason]));
  const geteilt = fertig.filter((d) => d && d.claimed);
  if (geteilt.length) { const l = geteilt[geteilt.length - 1]; extra.push(t('video.claimed', { count: geteilt.length, title: l.title || l.vimeoId })); }
  if (fehler.length) { const l = fehler[fehler.length - 1]; extra.push(t('video.errors', { count: fehler.length, title: l.title || l.vimeoId, error: l.error })); }
  VD_EXTRA.textContent = extra.join('\n');
  vdZeig(VD_EXTRA, extra.length > 0);

  vdZeig(VD_RESUME, !!(st && !st.running && (cur || q.length)));
  vdZeig(VD_CANCELALL, q.length > 0);
  vdZeig(VD_RETRY, fehler.length > 0);
  vdZeig(VD_CLEAR, fehler.length > 0 || fertig.length > 0);
}
repaintHooks.push(() => vdRender());

async function vdInit() {
  const av = await vdWorker('available');
  vdAvailable = !!(av && av.available);
  vdNeedsGuest = !vdAvailable && !!av && av.reason === 'not_connected';
  try {   // „Meine Videos" nur mit echtem Konto (die Seite in RookHub braucht eine Anmeldung)
    const cfg = await readRookhubConfigFromStorage();
    vdMineUrl = cfg && cfg.url && cfg.token && !cfg.guest ? String(cfg.url).replace(/\/+$/, '') + '/my-videos' : null;
  } catch (e) { vdMineUrl = null; }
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
    if (typeof refreshStatus === 'function') refreshStatus();
    if (!vdAvailable) { vdRender(); VD_HINT.textContent = t('video.popup.unavailable'); vdZeig(VD_HINT, true); return; }
  }
  await vdToPage(action);
  setTimeout(async () => { vdPage = await vdToPage('info'); vdRender(); }, 800);
}

VD_ONE.addEventListener('click', () => vdKlick('saveOne'));
VD_ALL.addEventListener('click', () => vdKlick('saveAll'));
VD_PAUSE.addEventListener('click', async () => { vdState = await vdWorker('pause'); vdRender(); });
VD_CANCEL.addEventListener('click', async () => { vdState = await vdWorker('cancel'); vdRender(); });
VD_CANCELALL.addEventListener('click', async () => { vdState = await vdWorker('cancelAll'); vdRender(); });
VD_RETRY.addEventListener('click', async () => { await vdWorker('retry'); vdState = await vdWorker('state'); vdRender(); });
VD_CLEAR.addEventListener('click', async () => { vdState = await vdWorker('clearList'); vdRender(); });
VD_RESUME.addEventListener('click', async () => { vdState = await vdWorker('resume'); vdRender(); });
VD_MINE.addEventListener('click', (e) => { e.preventDefault(); if (vdMineUrl) chrome.tabs.create({ url: vdMineUrl }); });
try {
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === 'local' && ch[VD_KEY]) { vdState = ch[VD_KEY].newValue; vdRender(); }
  });
} catch (e) { /* ohne Live-Stand */ }
setInterval(async () => { if ((vdAvailable || vdNeedsGuest) && vdTabId != null) { const p = await vdToPage('info'); if (p) { vdPage = p; vdRender(); } } }, 2000);
vdInit();
