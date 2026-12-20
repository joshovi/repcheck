// Popup: Sharebar (Zerlegung Z39, bis v1.73.1 in popup.js) — oeffentlicher Nur-Ansehen-Link {RookHub}/l/{token} zur
// gerade auf chess.com/lichess gespielten Zugfolge (POST /api/extension/share-line). Liest die Zuege ueber content.js
// (ensureContentLoaded/getCurrentLine, Tab-Helfer in popup.js).
// Klassisches Skript im globalen Scope des Popups (popup.html laedt es nach popup.js); beim Laden nur Zugriff auf
// Frueheres, die Neubeschriftung beim Sprachwechsel haengt es in repaintHooks (popup.js) ein.

// ─── Sharebar: Link zur aktuellen Line ─────────────────────────────────
// Oben im Popup ein oeffentlicher Nur-Ansehen-Link (/l/{token}) zur gerade auf
// chess.com/lichess gespielten Zugfolge. Beim Oeffnen des Popups wird die
// aktuelle Line aus dem Tab gelesen und serverseitig als Line geteilt (Dedup:
// dieselbe Zugfolge -> derselbe Link). Braucht einen Token oder (seit v1.85.0) ein Gastprofil.
const SHAREBAR = document.getElementById('sharebar');
const SHARE_URL = document.getElementById('share-url');
const COPY_SHARE = document.getElementById('copy-share');
const SHARE_STATE = document.getElementById('share-state');

let sharePaint = null;
function setShareState(key, params) {
  sharePaint = { key, params: params || null };
  paintShareState();
}
function paintShareState() {
  if (sharePaint) SHARE_STATE.textContent = t(sharePaint.key, sharePaint.params);
}
repaintHooks.push(paintShareState);

async function getCurrentLineFromTab(tab) {
  await ensureContentLoaded(tab);
  const [res] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => {
      const api = window.__rdc_loaded;
      return api && typeof api.getCurrentLine === 'function' ? api.getCurrentLine() : { moves: [], title: '' };
    },
  });
  return (res && res.result) || { moves: [], title: '' };
}

// Token ODER Gast (v1.85.0): lib/rookhub-client.js sendAuthed (Gast-401 → einmal neu anlegen, nur mit Zustimmung);
// Fehlertexte über responseError (401 → Token ungültig, 403 guest_account bei RookHub < 1.179.0 → guest.err.account,
// kein Empfänger → err.backgroundUnreachable).
async function postShareLine(cfg, moves, title) {
  const R = self.RepCheckRookhub;
  const resp = await R.sendAuthed(chrome, cfg, '/api/extension/share-line', { body: { moves, title } }, t);
  if (!resp || !resp.ok) throw R.responseError(resp, t);
  return resp.body;
}

async function initShareBar() {
  const cfg = await readRookhubConfigFromStorage();
  if (!cfg) return; // weder Token noch Gast: kein Teilen-Link
  const tab = await getActiveTab();
  if (!tab || !tab.url || !/^https:\/\/(www\.chess\.com|lichess\.org)\//.test(tab.url)) return;
  SHAREBAR.style.display = 'block';
  setShareState('popup.share.loading');
  COPY_SHARE.disabled = true;
  try {
    const line = await getCurrentLineFromTab(tab);
    if (!line.moves || !line.moves.length) {
      SHARE_URL.value = '';
      setShareState('popup.share.noMoves');
      return;
    }
    const res = await postShareLine(cfg, line.moves, line.title);
    const token = res && (res.shareToken || res.ShareToken);
    if (!token) throw new Error(t('err.noToken'));
    SHARE_URL.value = (cfg.url || '').replace(/\/$/, '') + '/l/' + token;
    COPY_SHARE.disabled = false;
    setShareState('popup.share.ready', { count: line.moves.length });
  } catch (e) {
    SHARE_URL.value = '';
    setShareState('popup.share.failed', { error: (e && e.message ? e.message : String(e)) });
  }
}

COPY_SHARE.addEventListener('click', async () => {
  if (!SHARE_URL.value) return;
  try {
    await navigator.clipboard.writeText(SHARE_URL.value);
  } catch {
    SHARE_URL.select();
    document.execCommand('copy');
  }
  setShareState('popup.copied');
});

initShareBar();
