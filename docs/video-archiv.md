# „Videos sichern" (RepCheck ≥ 1.87.0, braucht RookHub ≥ 1.178.0)

Lädt Kursvideos von **chessly.com** (2.0 und old.chessly.com) und **chessable.com** über den Browser (Vimeo) und schickt
sie an die verbundene RookHub-Instanz (Endpunkte `/api/extension/videos/…`, Protokoll in RookHub `docs/api/video-archiv.md`).

**Einschränkung Firefox (ungetestet):** Der Referer für Vimeo wird per `declarativeNetRequest`-Sitzungsregel gesetzt
(`tabIds: [-1]` = nur Anfragen ohne Tab, also die der Erweiterung). Chrome wendet solche Regeln auf die Anfragen des eigenen
Service-Workers an; ob Firefox das bei den Hintergrund-Anfragen der Erweiterung ebenso tut, ist nicht geprüft. Steht in der
Fehlerliste „Vimeo HTTP 403", ist das die Ursache — dann Chrome benutzen.

## Benutzen

- Voraussetzung: mit einem RookHub-Konto verbunden ODER (seit 1.87.1) ein Gastprofil derselben Instanz (`rookhubGuest`,
  wie `readImportConfig`; Umzug ins Konto macht der Server beim Verbinden) und die Instanz hat die
  Video-Endpunkte (RookHub ≥ 1.178.0, Speicherort eingerichtet). Der Hintergrund fragt das über `POST videos/known` mit
  leerer Liste ab (`{type:'rc-video', action:'available'}`) und merkt sich die Antwort in `chrome.storage.local`
  `rcVideoAvailable` (je Instanz+Token; vorhanden 6 h, fehlt — 404/405, 503 `videos_not_configured`, 401 — 30 min,
  Netzfehler 2 min). Sonst gibt es weder Leiste noch Popup-Abschnitt, und die Automatik ruht. Ausnahme: weder Token noch Gast
  (`reason: not_connected`) → das Popup zeigt den Abschnitt auf Kursseiten; der Klick ruft `ensureImportAccess` (dieselbe
  Einmal-Zustimmung wie „Kurs holen"), fragt die Fähigkeit mit `force` neu und schickt erst dann `saveOne`/`saveAll` an die Seite.
- Auf einer Kursseite erscheint unten rechts die Leiste **🎬 Videos sichern**:
  - **Video sichern** (chessly: die geöffnete Lektion/Study) bzw. **Kapitelvideo sichern** (chessable: das Kapitel aus der
    Adresse `/course/<bid>/<lid>`),
  - **Alle Videos des Kurses sichern**.
- Dieselben Knöpfe und der Fortschritt stehen im Popup (Abschnitt „Videos sichern"): laufendes Video mit Prozent, gesendeten
  MB, Auflösung und Restzeit, Warteschlange mit geschätzter Gesamtzeit, Fehler, **Video abbrechen**, **Alle abbrechen**,
  **Fehlgeschlagene erneut**, **Liste leeren**, **Fortsetzen**.
- **Automatisch beim Anschauen** (Schalter im Popup „Videos beim Anschauen automatisch sichern", `rcVideoAuto`, **Standard AN** seit v1.88.2 (Wunsch des Users 20.12.2026) — fehlt der Wert, ist die Automatik an; nur ein gespeichertes `false` schaltet aus):
  sobald der eingebettete Vimeo-Player „play"/„playProgress" an die Seite meldet (die Leiste abonniert diese Ereignisse per
  postMessage), wird die geöffnete Lektion bzw. das Kapitel eingereiht — je Seite einmal. Kommt nie eine Player-Nachricht an,
  reicht als Rückfall: Lektion mit eingebettetem Video 20 s geöffnet. Keine Duplikate (`lib/video-queue.js`): nicht, was schon
  in der Warteschlange oder in Arbeit ist; automatisch auch nicht, was kürzlich gesichert wurde oder fehlgeschlagen ist
  (fehlgeschlagene von Hand über „Fehlgeschlagene erneut"). Der Lauf geht im Hintergrund weiter, auch beim Lektionswechsel.
- Vor dem Einreihen fragt die Erweiterung RookHub, welche Videos schon fertig da sind (`videos/known`) — die werden übersprungen.
  Seit v1.88.3 schickt ein Klick von Hand für solche Videos die aktuellen Metadaten (Titel, Abschnitte) per `POST videos/claim`
  ohne Nachweis; RookHub aktualisiert damit das eigene Video (so lassen sich falsche Abschnitte reparieren).
- Chessable-Abschnitte (Varianten des Kapitels, `videoStart`/`videoEnd`): sind alle Startzeiten gleich (Chessable liefert dann
  0), gibt es keine echten Zeitmarken — die Abschnitte gehen ohne `startSec` hinaus.

## Wie es arbeitet

- **Liegt schon auf RookHub?** Vor dem Download (nach der Vimeo-Config, die ohnehin den Zugriff zeigt)
  `GET /api/extension/videos/lookup?source=&vimeoId=` → `{ available, mine, durationSec?, needsProof }`. `mine` → fertig
  (übersprungen). `available` → nur den ERSTEN Teil der gewählten Video-Spur laden (mit `#EXT-X-MAP` das Init-Segment =
  die ersten Bytes des Video-Stroms), SHA-256 bilden und `POST /api/extension/videos/claim` mit den Upload-Metadaten plus
  `proof: { firstSegmentSha256, firstSegmentBytes, durationSec }`. Erfolg → Eintrag „sofort übernommen" (`done[].claimed`,
  Popup-Zeile `video.claimed`). 403 (falscher Nachweis), 404, fehlender Endpunkt (älteres RookHub), Netz → normaler Weg.

- **Immer nur ein Video gleichzeitig.** Bild- und Tonsegmente werden in Spielzeit-Reihenfolge geladen und **1:1 zur Spielzeit
  gebremst**: das Ende eines geladenen Segments darf der Wanduhr seit Start höchstens 15 s (Vorlauf wie bei einem Player)
  voraus sein; nach Fortsetzen misst die Uhr ab der Fortsetzungsposition neu (`lib/video-pacing.js`). Ein 10-Minuten-Video
  braucht also ≈ 10 Minuten. Der Upload zu RookHub läuft ungebremst nebenher: je Spur Stücke von höchstens 8 MiB
  (`PUT …/tracks/{video|audio}?offset=`).
- Qualität: beste HLS-Variante bis 1080p und die Audio-Spur dieser Variante; Untertitel (menschliche vor automatischen,
  höchstens 5 Sprachen) als VTT. Danach `complete`; RookHub muxt und prüft die Länge, das Popup zeigt „RookHub verarbeitet…"
  bis `done`/`failed`.
- **Referer:** Vimeo liefert die Player-Config nur mit dem Referer der Kursseite. Während eines Laufs gibt es eine
  Sitzungsregel (`declarativeNetRequest.updateSessionRules`, Id 9417), die NUR für Anfragen ohne Tab (die der Erweiterung) an
  `vimeo.com`, `vimeocdn.com`, `akamaized.net` Referer (`https://chessly.com/` bzw. `https://www.chessable.com/`) und den
  passenden Origin setzt; nach dem Lauf wird sie entfernt. Recht dafür: `declarativeNetRequestWithHostAccess` (seit 1.87.0;
  Host-Zugriff ist über das vorhandene `https://*/*` gedeckt).
- **Fortsetzen:** Stand in `chrome.storage.local` `rcVideoArchiv` (Warteschlange, laufendes Video mit uploadId,
  Spur-Kennung = letzte vier Pfadteile der Media-Playlist + Teilezahl, Bytegröße jedes geladenen Teils, gesendete Bytes).
  Nach einem Neustart von Browser/Service-Worker läuft die Warteschlange von selbst weiter; nach einem Fehler setzt
  „Fehlgeschlagene erneut" beim Server-Stand fort. Gewählt: aus den beim Server angekommenen Bytes (`POST uploads` →
  `received` je Spur) und den gemerkten Teilgrößen das Segment bestimmen und die schon angekommenen Bytes am Anfang dieses
  Segments verwerfen. Fehlt der lokale Stand oder passt die Spur-Kennung nicht (andere Rendition), wird der Upload verworfen
  (`DELETE`) und das Video **neu begonnen** — lieber neu als ein Strom mit falschen Bytes. Abgelaufene signierte
  Segment-Adressen (403/410 bei langen Videos) → Config/Playlists neu holen, gleiche Spur-Kennung verlangt.
- Abrufe bei Chessly (nur GET, mit dem Cookie der Seite, ~1 s Pause): chessly 2.0 `/legacy/courses/…` bzw.
  `/openings/courses/<kurs>/tree` + `/openings/courses/studies/<id>/video` (→ `{vimeoId, durationSec}`); old.chessly.com die
  Kurs-Next-Data (`VimeoVideoID` je Lektion). Chessable: `getCourse` + `getList` je Kapitel über den vorhandenen gedrosselten
  Abrufweg der Erweiterung (Pause wie „Kurs holen"); `list.videoInformation.providerId` = Vimeo-Id, `list.data[].videoStart/videoEnd`
  → Marken (als Sekunden bzw. „m:ss" gelesen — Einheit nicht an echten Daten geprüft).
- Rückfall „Video sichern": liefert die API nichts, nimmt die Leiste das eingebettete `player.vimeo.com/video/<id>`-Video
  (dann nur mit Seitentitel als Metadaten).

## Dateien

- `extension/video-archiv.js` — Hintergrund: Warteschlange, Vimeo, Upload, Referer-Regel (Chrome: `importScripts` in
  `background.js`; Firefox: `background.scripts`).
- `extension/video-archiv-page.js` — Leiste und automatische Sicherung auf den Kursseiten (eigener `content_scripts`-Eintrag).
- `extension/popup-video.js` + Abschnitt `#video-box` in `popup.html`.
- `extension/lib/vimeo-hls.js`, `lib/video-pacing.js`, `lib/video-queue.js`, `lib/video-sources.js`, `lib/video-status.js` — reine Helfer.
- Tests: `test/video-archiv.test.js` (Helfer + ganzer Lauf gegen nachgebautes Vimeo/RookHub inkl. Bremse, Fortsetzen,
  Abbrechen, Duplikate), `test/video-archiv-page.test.js` (Leiste auf einer chessly-Lektion/Kursseite, Auto-Sicherung).
