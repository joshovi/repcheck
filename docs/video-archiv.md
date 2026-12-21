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
  Netzfehler 2 min). Sonst gibt es weder Leiste noch Popup-Abschnitt. Ausnahme: weder Token noch Gast
  (`reason: not_connected`) → das Popup zeigt den Abschnitt auf Kursseiten; der Klick ruft `ensureImportAccess` (dieselbe
  Einmal-Zustimmung wie „Kurs holen"), fragt die Fähigkeit mit `force` neu und schickt erst dann `saveOne`/`saveAll` an die Seite.
- Auf einer Kursseite erscheint unten rechts die Leiste **🎬 Videos sichern**:
  - **Video sichern** (chessly: die geöffnete Lektion/Study) bzw. **Kapitelvideo sichern** (chessable: das Kapitel aus der
    Adresse `/course/<bid>/<lid>`),
  - **Alle Videos des Kurses sichern**.
- Dieselben Knöpfe und der Fortschritt stehen im Popup (Abschnitt „Videos sichern"): laufendes Video mit Prozent, gesendeten
  MB, Auflösung und Restzeit, Warteschlange mit geschätzter Gesamtzeit, Fehler, **Video abbrechen**, **Alle abbrechen**,
  **Fehlgeschlagene erneut**, **Liste leeren**, **Fortsetzen**.
- **Nur im Popup** (seit v1.88.5): die schwebende Leiste unten rechts auf den Kursseiten ist entfallen; Knöpfe „Dieses
  Kapitel“/„Diese Lektion“ und „Ganzer Kurs“, Fortschrittskarte mit Pause/Abbrechen und Warteschlange stehen im Popup.
- **Kein automatisches Sichern** (seit v1.88.4, Wunsch des Users 20.12.2026): der Schalter „Videos beim Anschauen automatisch
  sichern" (`rcVideoAuto`, v1.87.0–1.88.3) ist entfernt, die Leiste hört nicht mehr auf den Vimeo-Player. Grund: die beim
  Anschauen geladenen Teile lassen sich nicht wiederverwenden — die Erweiterung lädt das Video ohnehin selbst noch einmal.
  Ein alter gespeicherter Wert wird ignoriert.
- Vor dem Einreihen fragt die Erweiterung RookHub, welche Videos schon fertig da sind (`videos/known`) — die werden übersprungen.
  Seit v1.88.3 schickt ein Klick von Hand für solche Videos die aktuellen Metadaten (Titel, Abschnitte) per `POST videos/claim`
  ohne Nachweis; RookHub aktualisiert damit das eigene Video (so lassen sich falsche Abschnitte reparieren).
- Chessable-Kursübersicht (seit v1.88.4): Kapitel, deren Video schon in RookHub liegt, tragen „🎬 ✓“ neben Chessables
  Fortschritt (`GET videos/course`, eine Anfrage je Kurs und Minute; auch mit Gastprofil).
- Chessable-Startseite (seit v1.90.0): die Kurskacheln zeigen hinter dem Linien-Stand die gesicherten Videos, z. B.
  „✓ 60/60 · 🎬 1/5“ (`GET videos/courses`, eine Anfrage je Besuch für alle Kurse, RookHub ≥ 1.188.0; auch mit Gastprofil).
  Die Gesamtzahl steht nur in den Kapitellisten; RepCheck merkt sie sich, sobald jedes Kapitel des Kurses einmal gelesen wurde
  („Kurs holen“, „Ganzer Kurs“ oder beim Blättern) und fragt Chessable dafür nie eigens. Bis dahin steht nur „🎬 1“.
- Chessable-Abschnitte (Varianten des Kapitels, `videoStart`/`videoEnd`): sind alle Startzeiten gleich (Chessable liefert dann
  0), gibt es keine echten Zeitmarken — die Abschnitte gehen ohne `startSec` hinaus.

## Pausier-Schutz (seit v1.88.6)

Unerwartete Antworten der **Anbieter-Seite** (Vimeo-Config, Playlists, Segmente, Untertitel; beim Einlesen die Kursdaten von
chessly/chessable) führen nicht zu weiteren Versuchen, sondern halten sehr schnell an — eine Sperre soll nicht provoziert werden.
Antworten von RookHub (eigener Server) sind davon getrennt und behalten ihre Wiederholungslogik.

- Erkennung: `lib/vimeo-hls.js` `classifyResponse` (Status, Content-Type, Umleitung, Inhalt je Art json/m3u8/text/bytes).
  - **hart** (sofort anhalten, keine Wiederholung): HTTP 401/403/429, HTML statt Daten, Cloudflare-/Captcha-Seite, Umleitung auf
    eine Anmeldung (`/login`, `/log_in`, `/signin`, `/auth`, `/session`).
  - **Wiederholung**: genau EINE nach 4 s, nur bei Netzfehler oder 5xx.
  - **sonst** (404, 410, leer, kein JSON, keine Playlist, falscher Content-Type): dieses Video scheitert ohne Wiederholung.
    410 auf ein Segment = abgelaufene signierte Adresse → Config/Playlists einmal frisch holen (wie bisher).
- Hart → ganze Warteschlange angehalten: `running=false`, `stopReason='provider_blocked'`, `block = { host, status, reason, at,
  resumeAfter }`; das laufende Video bleibt samt Upload-Stand `current`, „Fortsetzen" macht dort weiter. Bei 429 setzt ein
  `Retry-After` `resumeAfter`; vorher lehnt `resume` ab (`resumeRefused`), das Popup sperrt den Knopf. Kein automatisches
  Wiederaufnehmen (auch `wake` und neues Einreihen starten nichts).
- Über mehrere Videos: nach **2 gescheiterten Videos hintereinander** `stopReason='provider_streak'` (`failStreak`).
- Popup: roter Kasten „Pausiert: Vimeo hat unerwartet geantwortet (403). Zum Schutz deines Kontos wurde angehalten …".
- Einlesen auf der Kursseite (`video-archiv-page.js`): dieselbe Erkennung für chessly (Chessable über `chessableGetChecked`,
  dessen eigene Drosselung bleibt); jede unerwartete Antwort beendet das Einlesen und schickt `{action:'providerBlocked'}` an den
  Hintergrund (Warteschlange anhalten, melden).
- **Meldung an RookHub fürs Log**: `POST /api/extension/videos/unexpected-response` mit `source, vimeoId, courseId, endpoint
  (vimeo|course), host, url (ohne Query/Signatur), status, reason, contentType, blocked, snippet (≤ 2000 Zeichen, ohne E-Mail-/IP-
  Adressen, Query-Strings, Signaturen, Cookies/Token), extensionVersion, browser`; auch mit Gastprofil. Gedrosselt: je Video bzw.
  Kurs, Abrufart, Grund und Status nur EINE Meldung (`chrome.storage.local` `rcVideoReported`, letzte 200), ein Versuch, Fehler
  (auch 404 einer älteren RookHub) geschluckt.

## Warteschlange: Zustandsänderungen serialisiert (seit v1.88.6)

Alle Änderungen an `rcVideoArchiv` laufen über `mutate` (eine Promise-Kette: frisch laden → ändern → schreiben). Der Lauf
schreibt nur noch `current` (Fortschritt) bzw. hängt an `done`/`errors` an. Bis 1.88.5 schrieb er sein beim Schleifenanfang
geladenes `st` ganz zurück und überschrieb eine währenddessen eingereihte Warteschlange („28 eingereiht", gleich danach
„Warteschlange: 0").

„Ganzer Kurs" reiht seit v1.88.6 **beim Einlesen** ein: nach jedem gelesenen Kapitel (Chessable) bzw. jeder Lektion (chessly)
ein `enqueue` — das erste Video lädt schon, während der Rest gelesen wird. Popup: „Kurs wird gelesen … 5/40 Kapitel · 12
eingereiht", am Ende „Letzter Klick: …" mit der Summe. „Abbrechen"/„Alle abbrechen" im Popup stoppen auch das Einlesen
(`{type:'rc-video-page', action:'stop'}`).

## Warteschlange im Popup (seit v1.88.8)

- Zeile „▸ Warteschlange: 26 · ca. 5 h 40 min + 3 ohne Angabe · gesichert: 1" klappt auf (Zustand `rcVdQueueOpen`): die
  eingereihten Videos in Reihenfolge (Kurs · Kapitel · Lektion, Quelle, Dauer), je Zeile **✕** (`{action:'remove', key}`) und
  **↑** als Nächstes (`moveFirst`); darunter Fehlgeschlagene mit **erneut** (`retryOne`). Eigene Scrollbox (max. 160 px).
  Das laufende Video wird dort nie angefasst (eigenes Abbrechen).
- „Warteschlange leeren" (`clearQueue`) leert nur die wartenden Videos, „Erledigte-Liste leeren" (`clearList`) Erledigte und
  Fehlgeschlagene.
- Gesamtzeit = Restzeit des laufenden Videos + Summe der bekannten Dauern. **Dauern liefern die Kursdaten von chessly**
  (2.0: `videoDurationSec`/`durationSec` der Lektion bzw. Study; old.chessly: `VideoDurationSec`). **Chessables `getList`
  liefert bisher keine Dauer** (`videoInformation` nur providerId/providerName/id; ein künftiges Feld `duration`/
  `durationSec`/`length` würde übernommen). Ohne Dauer zählt ein Video als „ohne Angabe", bis es an der Reihe ist (die
  Vimeo-Config, die ohnehin geladen wird, liefert sie dann). Kein zusätzlicher Vimeo-Abruf nur für die Dauer.

## Tempo (seit v1.93.0)

- Auswahl im Popup: 0,5x, 0,75x, 1x (Vorgabe), 1,25x, 1,5x, 2x. **2x ist die feste Obergrenze** (`MAX_SPEED` in
  `lib/video-pacing.js`, einzige Stelle). `normalizeSpeed` läuft bei jedem Lesen, auch im Hintergrund: darüber → 2x; fehlend,
  ungültig oder keine Stufe → 1x.
- Gespeichert als `speed` in `rcVideoArchiv` (Aktion `setSpeed`), gilt für die ganze Warteschlange. Der Lauf liest es vor jedem
  Teil: ein Wechsel wirkt ab dem nächsten Teil, die Uhr setzt dabei neu auf, höchstens bei der geladenen Position (kein Schub).
- Restzeit und Gesamtzeit im Popup sind durch das Tempo geteilt; die Dauer je Zeile bleibt die Länge des Videos.
- Drosselung (429, beim Video oder beim Einlesen des Kurses): Tempo zurück auf 1x, `speedReset` → Hinweis im Popup bis zur nächsten
  Wahl. Ein langsameres Tempo bleibt. Retry-After, Pausier-Schutz und „ein Video gleichzeitig“ sind vom Tempo unabhängig.

## Wie es arbeitet

- **Liegt schon auf RookHub?** Vor dem Download (nach der Vimeo-Config, die ohnehin den Zugriff zeigt)
  `GET /api/extension/videos/lookup?source=&vimeoId=` → `{ available, mine, durationSec?, needsProof }`. `mine` → fertig
  (übersprungen). `available` → nur den ERSTEN Teil der gewählten Video-Spur laden (mit `#EXT-X-MAP` das Init-Segment =
  die ersten Bytes des Video-Stroms), SHA-256 bilden und `POST /api/extension/videos/claim` mit den Upload-Metadaten plus
  `proof: { firstSegmentSha256, firstSegmentBytes, durationSec }`. Erfolg → Eintrag „sofort übernommen" (`done[].claimed`,
  Popup-Zeile `video.claimed`). 403 (falscher Nachweis), 404, fehlender Endpunkt (älteres RookHub), Netz → normaler Weg.

- **Immer nur ein Video gleichzeitig.** Bild- und Tonsegmente werden in Spielzeit-Reihenfolge geladen und **nach Spielzeit
  gebremst** (im gewählten Tempo, s. u.): das Ende eines geladenen Segments darf der Wanduhr seit Start höchstens 15 s (Vorlauf wie bei einem Player)
  voraus sein; nach Fortsetzen misst die Uhr ab der Fortsetzungsposition neu (`lib/video-pacing.js`). Ein 10-Minuten-Video
  braucht bei 1x also ≈ 10 Minuten. Der Upload zu RookHub läuft ungebremst nebenher: je Spur Stücke von höchstens 8 MiB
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
- **RookHub-Token ungültig (401) oder nicht verbunden** (v1.89.0): die Warteschlange hält an (`stopReason: 'auth'` bzw.
  `'not_connected'`), das laufende Video bleibt samt Upload-Stand `current` (wie Pause). Nach „Erneuern" im Popup macht
  „Fortsetzen" dort weiter; der Token wird je Anfrage frisch gelesen. Bis v1.88.8 landete das Video bei den Fehlgeschlagenen.
- Abrufe bei Chessly (nur GET, mit dem Cookie der Seite, ~1 s Pause): chessly 2.0 `/legacy/courses/…` bzw.
  `/openings/courses/<kurs>/tree` + `/openings/courses/studies/<id>/video` (→ `{vimeoId, durationSec}`); old.chessly.com die
  Kurs-Next-Data (`VimeoVideoID` je Lektion). Chessable: `getCourse` + `getList` je Kapitel über den vorhandenen gedrosselten
  Abrufweg der Erweiterung (Pause wie „Kurs holen"); `list.videoInformation.providerId` = Vimeo-Id, `list.data[].videoStart/videoEnd`
  → Marken (als Sekunden bzw. „m:ss" gelesen — Einheit nicht an echten Daten geprüft).
- Rückfall „Video sichern": liefert die API nichts, nimmt die Leiste das eingebettete `player.vimeo.com/video/<id>`-Video
  (dann nur mit Seitentitel als Metadaten).

## Video-Liste je Kurs (v1.92.0, RookHub ≥ 1.190.0)

RookHub speichert je Konto bzw. Gast und Kurs, welche Videos es gibt (`GET`/`PUT /api/extension/videos/course-list`, Vertrag in RookHubs
`docs/api/video-archiv.md`). Alles läuft über den Hintergrund (`courseListGet`, `courseListSave`), Fehler und ältere RookHub-Versionen
bedeuten still „keine Liste“.

| Anbieter | Woher die Nummer kommt | „Kurs holen“ liefert | „Ganzer Kurs“ danach |
|---|---|---|---|
| Chessable | `getCourse`: `videoProviderId` je Kapitel, `vTotal` = Dauer (auf Minuten aufgerundet); `getList`: `videoInformation` + Abschnitte | vollständige Liste | 0 Abrufe |
| old.chessly.com | `VimeoVideoID` in den Next-Daten des Kurses | vollständige Liste | 0 Abrufe |
| chessly.com | nur je Video (`studies/<id>/video` bzw. `legacy/courses/lessons/<id>`) | Lektionen mit Video, ohne Nummer | 1 Abruf je Video, einmalig; keine Strukturabrufe |

- Unvollständige Chessable-Liste: 1 × `getCourse`, dann `getList` nur für Kapitel mit Video, deren Nummer nicht schon mit der Liste
  übereinstimmt. Ohne Video-Felder in `getCourse` wie bisher jedes nicht gelesene Kapitel. Gespeichert wird alle zehn Kapitel und am Ende.
- Teilbestand aus dem piratechess-Cache (`fill=true`, nur Chessable) gilt nie als vollständig.
- Abschnitte, die mehr als 90 s über die Videodauer hinausreichen, deuten auf Kurzfassungen hin (Kurs 19145): trotz vollständiger Liste
  1 × `getCourse` zum Nachsehen.
- „Kurs neu einlesen“ im Popup liest alles neu und ersetzt die Liste.
- Kennt Vimeo eine Nummer nicht mehr (404/410), steht das als eigener Hinweis bei den Fehlgeschlagenen (`video_gone`), ohne Neuversuch.
- Die Gesamtzahl „🎬 1/5“ der Startseite kommt aus `total` von `videos/courses`, sonst aus dem lokalen `courseVideos`.
- Test: `test/video-liste.test.js`.

## Dateien

- `extension/video-archiv.js` — Hintergrund: Warteschlange, Vimeo, Upload, Referer-Regel (Chrome: `importScripts` in
  `background.js`; Firefox: `background.scripts`).
- `extension/video-archiv-page.js` — Leiste und automatische Sicherung auf den Kursseiten (eigener `content_scripts`-Eintrag).
- `extension/popup-video.js` + Abschnitt `#video-box` in `popup.html`.
- `extension/lib/vimeo-hls.js`, `lib/video-pacing.js`, `lib/video-queue.js`, `lib/video-sources.js`, `lib/video-status.js` — reine Helfer.
- Tests: `test/video-archiv.test.js` (Helfer + ganzer Lauf gegen nachgebautes Vimeo/RookHub inkl. Bremse, Fortsetzen,
  Abbrechen, Duplikate), `test/video-archiv-page.test.js` (Leiste auf einer chessly-Lektion/Kursseite, Auto-Sicherung).
