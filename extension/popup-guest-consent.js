// Einmal-Zustimmung zum Gastprofil (v1.80.0, seit v1.88.0 eigene Datei): die Box #guest-consent fragt, bevor RepCheck
// auf dem RookHub-Server ein anonymes Gastprofil anlegt (Host wird genannt). askGuestConsent(host, mode) liefert
// true/false; gemerkt wird die Zustimmung NICHT hier, sondern in lib/rookhub-client.js (ensureImportConfig mit ask →
// rcGuestConsent). Geteilt von Popup (popup.html, vor popup-guest.js) und der Seite repertoires.html — beide geben t()
// und repaintHooks vor und haben ein Element #guest-consent. Klassisches Skript im globalen Scope; beim Laden nur
// Zugriff auf Früheres.

const GUEST_CONSENT_BOX = document.getElementById('guest-consent');

// Offene Zustimmungs-Frage: { host, resolve } — beim Sprachwechsel neu beschriftet.
let guestAsk = null;
function paintGuestConsent() {
  if (!guestAsk) { GUEST_CONSENT_BOX.style.display = 'none'; GUEST_CONSENT_BOX.replaceChildren(); return; }
  // mode 'profile' (v1.85.0): „Gastprofil anlegen" aus dem Leerzustand — gleiche Zustimmung, allgemeiner Text.
  const profil = guestAsk.mode === 'profile';
  const titel = document.createElement('b');
  titel.textContent = t(profil ? 'guest.consentProfile.title' : 'guest.consent.title');
  const text = document.createElement('div');
  text.textContent = t(profil ? 'guest.consentProfile.body' : 'guest.consent.body', { host: guestAsk.host });
  const hinweis = document.createElement('div');
  hinweis.className = 'ci-alert-detail';
  hinweis.textContent = t('guest.consent.hint');
  const zeile = document.createElement('div');
  zeile.className = 'ci-alert-row';
  const nein = document.createElement('button');
  nein.type = 'button';
  nein.textContent = t('guest.consent.deny');
  nein.addEventListener('click', () => answerGuestConsent(false));
  const ja = document.createElement('button');
  ja.type = 'button';
  ja.textContent = t(profil ? 'guest.consentProfile.allow' : 'guest.consent.allow');
  ja.addEventListener('click', () => answerGuestConsent(true));
  zeile.append(nein, ja);
  GUEST_CONSENT_BOX.replaceChildren(titel, text, hinweis, zeile);
  GUEST_CONSENT_BOX.style.display = 'block';
}
repaintHooks.push(paintGuestConsent);

function answerGuestConsent(ok) {
  const offen = guestAsk;
  guestAsk = null;
  paintGuestConsent();
  if (offen) offen.resolve(!!ok);
}

// Fragt im Popup bzw. auf der Seite nach; liefert true/false. Eine zweite Frage, während eine offen ist, beantwortet die erste mit „nein".
function askGuestConsent(host, mode) {
  if (guestAsk) answerGuestConsent(false);
  return new Promise((resolve) => {
    guestAsk = { host, resolve, mode: mode || null };
    paintGuestConsent();
    try { GUEST_CONSENT_BOX.scrollIntoView({ block: 'nearest' }); } catch (e) { /* Kür */ }
  });
}
