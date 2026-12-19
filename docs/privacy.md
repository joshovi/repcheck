---
layout: default
title: Privacy Policy
---

# Privacy Policy — RepCheck — Opening Repertoire Deviation Checker

**Stand**: 2026-12-19 · **Geprüft gegen Version der Erweiterung**: 1.82.0

## Kurz gesagt
- Die Erweiterung läuft auf chess.com, lichess.org, chessable.com, chessiverse.com, chessly.com und old.chessly.com. **Ohne RookHub-Verbindung** vergleicht sie auf chess.com/lichess rein lokal (Repertoire aus einem PGN-Ordner oder eingefügtem Text) und sendet nichts an RookHub. Ausnahmen gibt es nur nach deiner ausdrücklichen Zustimmung: trainierte Chessable-Linien (Abschnitt „Ohne Verbindung: trainierte Chessable-Linien") und — seit Version 1.80.0 — „Kurs holen" ohne Konto über ein anonymes Gastprofil (Abschnitt „Ohne Verbindung: Gastprofil").
- **Mit RookHub-Verbindung** schickt sie Daten an die verbundene Instanz: auf chess.com/lichess die Züge der geprüften Partie und die Ids der Partien in einer Partienliste, auf chessable.com die Kursinhalte, die du trainierst oder holst, dazu Trainingszeit und Trainingsergebnisse, auf chessiverse.com, in den Kursen von chess.com, auf chessly.com und auf old.chessly.com nach deinem Klick den Inhalt des geöffneten Kurses (auf chessly.com auf Wunsch aller Kurse deines Abos). Die Liste steht unten.
- **Die voreingestellte Instanz `https://rookhub.oberschmid.homes` betreibt der Autor der Erweiterung.** Die Ein-Klick-Verbindung ist mit dieser Adresse vorbelegt. Verbindest du dich dort, sieht der Autor als Betreiber alle Daten, die die Erweiterung dorthin schickt. Trägst du eine eigene Instanz ein, gehen die Daten nur dorthin.
- Keine Telemetrie, kein Analytics, kein Crash-Reporting, keine Werbung, keine Tracker.

## Ohne Verbindung: trainierte Chessable-Linien (opt-in)
Damit sich deine Chessable-Kurse auch ohne Einrichtung auf RookHub aufbauen, kann die Erweiterung die auf chessable.com **trainierten Linien** auch ohne RookHub-Token senden. Wichtig:
- Betroffen ist **ausschließlich** das rohe getReview-JSON der gerade trainierten Linie (Zugfolge, Alternativen, Kommentare, Pfeile) — kein anderer Datentyp, keine chess.com/lichess-Daten.
- Der Versand startet **erst nach ausdrücklicher Zustimmung** über einen einmaligen Hinweis („Senden" / „Nicht senden"). Ohne Zustimmung wird **nichts** gesendet; „Nicht senden" schaltet es dauerhaft ab.
- Ziel ist die eingetragene RookHub-URL, sonst die Standard-Instanz `rookhub.oberschmid.homes` (Endpunkt `/api/extension/chessable/review-lines/anon`).
- Identifiziert werden die Linien token-los über deine **Chessable-User-ID (uid)** (lokal aus dem Chessable-JWT abgeleitet, keine Signatur, kein Passwort). Verknüpfst du später deinen Chessable-Bearer mit einer RookHub-Instanz, werden die so gesammelten Linien deinem Konto zugeordnet; sonst werden sie nach 90 Tagen serverseitig gelöscht.

## Ohne Verbindung: Gastprofil (Kurs holen ohne Konto, seit 1.80.0)
Die Anmeldung bei RookHub ist für „Kurs holen" nicht mehr Voraussetzung. Klickst du ohne Verbindung zum ersten Mal auf „⚡ Kurs holen" oder „Mitschnitt importieren" (Chessable, chess.com-Kurse, chessiverse, chessly.com, old.chessly.com), fragt das Popup **einmal** nach:
- Der Hinweis nennt den Server (die eingetragene RookHub-URL, sonst die Standard-Instanz `rookhub.oberschmid.homes` des Autors) und sagt, dass dafür ein anonymes Gastprofil angelegt wird. **Ohne Zustimmung wird nichts gesendet** und kein Profil angelegt; beim nächsten Versuch wird wieder gefragt. Die Zustimmung wird gemerkt (`rcGuestConsent`).
- Nach der Zustimmung legt die Erweiterung über `POST /api/extension/guest` (ohne Anmeldung) ein **anonymes Gastkonto** samt Extension-Token an. Mitgeschickt wird nur die Browserfamilie (Chrome/Firefox/Edge) als Name des Tokens — kein Name, keine E-Mail, kein Passwort, keine Chessable-/chess.com-Kennung. Der Server vergibt einen zufälligen Namen (`gast-…`).
- Der Gast-Token liegt extension-privat in `chrome.storage.local` (`rookhubGuest`: Adresse, Token, Token-Id, Gastname, Anlegezeit), **getrennt** von einer echten Verbindung. Er wird **nur** für die Kurs-Import-Wege und den PGN-Download benutzt (dieselben Endpunkte und Daten wie in den Tabellen unten für „Kurs holen", „Mitschnitt importieren", den Fortschritt ✓/○ und die Abbruch-Meldungen). Trainingszeit, Partien speichern, Teilen und die Repertoire-Prüfung auf chess.com/lichess laufen weiter nur mit einer echten Verbindung.
- **Kein automatisches Löschen, keine Kontingente**: Das Gastprofil und die damit geholten Kurse bleiben auf dem Server, bis der Betreiber sie löscht oder du sie in ein Konto übernimmst. Wird der Gast-Token ungültig (abgelaufen, widerrufen), verwirft die Erweiterung ihn und legt beim nächsten Import ein neues Gastprofil an (die Zustimmung liegt dann schon vor).
- **Übernahme ins Konto**: Verbindest du die Erweiterung später mit deinem RookHub-Konto (Ein-Klick-Verbindung oder Token von Hand) und gehört das Gastprofil zu derselben Instanz, schickt sie den Gast-Token einmal mit deinem neuen Token an `POST /api/extension/guest/merge`. RookHub verschiebt alle Importe, Repertoires und Kurse des Gasts in dein Konto und widerruft danach den Gast-Token; die Erweiterung löscht `rookhubGuest`. Scheitert das am Netz, versucht das Popup es beim nächsten Öffnen erneut. „Trennen" löscht kein Gastprofil.

## Mit Verbindung: was geht wann an die RookHub-Instanz?
Alle Aufrufe tragen deinen Extension-Token (`Authorization: Bearer rkh_…`, Scope `extension`) und gehen nur an die eine verbundene Instanz. Ohne Verbindung tragen die Kurs-Import-Wege stattdessen den Gast-Token (Abschnitt oben).

**Alle Kurs-Seiten (Popup)**

| Wann | Was | Endpunkt |
|------|-----|----------|
| Klick im Popup auf „⬇ Als Linien herunterladen" oder „⬇ Als Baum herunterladen" (Chessable-Kurs, chess.com-Kurs, chessiverse, chessly.com, old.chessly.com) | Quelle und Kennung des geöffneten Kurses (bei Chessable die Kurs-Id) und das gewünschte Format (Linien oder Baum); RookHub antwortet mit dem dort gespeicherten PGN, das die Erweiterung als Datei speichert (Blob-Link im Popup, ohne Berechtigung `downloads`) | `GET /api/extension/course-pgn` |
| Nach dem Verbinden, falls ein Gastprofil derselben Instanz existiert | Der Gast-Token (Übernahme ins Konto, s. o.) | `POST /api/extension/guest/merge` |

**chess.com / lichess.org**

| Wann | Was | Endpunkt |
|------|-----|----------|
| Klick auf „Prüfen" (Repertoire-Check mit RookHub) oder „Aktualisieren" im Seiten-Panel | SAN-Zugliste der angezeigten Partie | `POST /api/extension/analyze-game` |
| Klick auf „Partie speichern" (💾) oder in einer Partienliste auf „an RookHub schicken" (↗) | Züge, Spieler, Wertungen, Ergebnis, Datum, Bedenkzeit, Partie-Id (nur bei echten Partie-Adressen, nicht auf dem lichess-Analysebrett, in Übertragungen oder Studien) und -Adresse | `POST /api/extension/games` |
| Klick auf 📈 in einer Partienliste | Startet die Analyse einer dort schon gespeicherten Partie | `POST /api/extension/games/{id}/analyze` |
| **Automatisch ohne Klick**, sobald eine Partienliste offen ist (Archiv oder Profilseite — auch die eines anderen Spielers) | Plattform und die öffentlichen Ids der sichtbaren Partien (keine Züge, keine Namen) — um anzuzeigen, welche schon bei RookHub liegen. Nachgeladene Zeilen werden im 2,5-s-Takt nachgefragt, laufende Analysen alle 30 s; scheitert eine Abfrage, fragt sie frühestens nach 5 s erneut, bei weiteren Fehlschlägen seltener (höchstens alle 2 min) | `POST /api/extension/games/known` |
| Popup: Teilen-Link | Zugfolge und Titel der aktuellen Stellung | `POST /api/extension/share-line` |
| Popup öffnen, Verbindung von Hand prüfen | Liest die Liste deiner Eröffnungsrepertoires | `GET /api/extension/repertoires` |

**chessable.com**

| Wann | Was | Endpunkt |
|------|-----|----------|
| Automatisch beim Training | Aktive Trainingszeit (Sekunden, Zahl trainierter Züge und Linien, Kurs-Id, -Name, -Art) | `POST /api/extension/training-activity` |
| Automatisch beim Training | „Linie trainiert" (Kurs-Id + Linien-Id) | `POST /api/extension/chessable/line-trained` |
| Automatisch beim Training | Das rohe getReview-JSON der trainierten Linie (Zugfolge, Alternativen, Kommentare, Pfeile) | `POST /api/extension/chessable/review-lines` |
| Automatisch beim Training | „Schwierige Züge" aus den ohnehin geladenen Chessable-Antworten: Schwierigkeitszähler `nHard`, deine Fehlzüge je Halbzug, Datum der letzten Wiederholung | `POST /api/extension/chessable/problem-moves` |
| Automatisch beim Training | Sitzungsergebnis je Zug aus dem REQUEST von Chessables eigenem Fortschritts-Report (falsch gespielte Züge, Overstudy-/Alternative-Markierung, Level, Punkte). Die ANTWORT dieses Reports enthält Konto-Daten und wird nicht angefasst | `POST /api/extension/chessable/session-moves` |
| Automatisch beim Durchklicken eines Kurses | Kapitel- und Linieninhalte, die die Seite ohnehin von Chessable lädt (Züge, Kommentare, Varianten); sie werden laufend an deinen Kurs auf RookHub angehängt | `POST /api/extension/chessable/ingest/live` |
| Automatisch auf Kursseiten und auf der Chessable-Startseite | Die Kurs-Ids (auf der Startseite: aller angezeigten Kurse), um zu zeigen, welche Linien schon bei RookHub liegen; auf Kursseiten zusätzlich die Liste deiner Repertoires | `GET /api/extension/chessable/progress`, `GET /api/extension/repertoires` |
| Klick im Popup auf „⚡ Kurs holen" oder „Mitschnitt importieren" | Vorab die Linien-Ids des Kurses (welche liegen schon im geteilten Linien-Cache?), dann Kursstruktur und Linieninhalte, in Portionen | `POST /api/extension/chessable/cached-lines`, `POST /api/extension/chessable/ingest`, `POST /api/extension/chessable/ingest/chunk`, `POST /api/extension/chessable/ingest/live` |
| „⚡ Kurs holen" stoppt wegen einer unerwarteten Chessable-Antwort | Kurs-Id und -Name, abgerufener Chessable-Endpunkt samt Kapitel-/Linien-Id, HTTP-Status, Chessables Fehlermeldung, die ersten 1000 Zeichen der Antwort (E-Mail- und IP-Adressen werden vorher entfernt), Version der Erweiterung | `POST /api/extension/chessable/unexpected-response` |
| „⚡ Kurs holen" bricht mit einem anderen Fehler ab (etwa in der Erweiterung oder beim Senden) | Kurs-Id und -Name, Ziel (Repertoire/Buch), Phase des Laufs, Fehlertext, Zahl geholter und gesendeter Linien, Version der Erweiterung, Browser mit Hauptversion (kein vollständiger User-Agent) | `POST /api/extension/chessable/crawl-error` |
| Klick auf „Remember line" | Aktuelle Stellung (FEN), Kurs-Id, Kursname, Seitenadresse | `POST /api/extension/remember-line` |

**chessiverse.com**

| Wann | Was | Endpunkt |
|------|-----|----------|
| Klick im Popup auf „⚡ Kurs nach RookHub holen" | Kennung (aus der Adresse) und Name des geöffneten Kurses und sein Inhalt als PGN (Züge, Varianten und — wenn die Seite den Kurs schon im Browser abgelegt hat — die Kommentare des Kursautors). RookHub legt daraus ein Eröffnungsrepertoire an bzw. ersetzt es beim erneuten Holen | `POST /api/extension/course-import` |

**chess.com-Kurse** (`www.chess.com/courses/…`)

| Wann | Was | Endpunkt |
|------|-----|----------|
| Klick im Popup auf „⚡ Kurs nach RookHub holen" oder „Mitgeschnittene Varianten importieren" | Vorher: Kennung des Kurses (aus der Adresse) — RookHub antwortet mit dem dort schon gespeicherten Stand, damit nur fehlende Varianten geholt werden. Danach: Kennung und Name des Kurses und die Varianten als PGN (Züge und Kommentare des Kursautors, Kapitel- und Variantenname, chess.com-Kennungen der Variante und des Kapitels). RookHub legt daraus ein Eröffnungsrepertoire an bzw. ergänzt es | `GET /api/extension/course-import`, `POST /api/extension/course-import` |
| „Kurs holen" bricht wegen einer unerwarteten chess.com-Antwort ab (Fehlerstatus nach den Wiederholungen, kein JSON, Fehlermeldung, falsche Form oder eine Cloudflare-Prüfseite) | Kurs-Kennung und -Name, welcher Abruf (Methodenname, Kennung der Variante), HTTP-Status, Grund, Fehlermeldung und ein Ausschnitt der Antwort (höchstens 1000 Zeichen, E-Mail- und IP-Adressen entfernt), Version der Erweiterung | `POST /api/extension/course-import/unexpected-response` |

**old.chessly.com** (Chessly 1.0, gekaufte Kurse)

| Wann | Was | Endpunkt |
|------|-----|----------|
| Klick im Popup auf „⚡ Kurs nach RookHub holen" oder „Mitgeschnittene Lektionen importieren" | Vorher: Kennung des Kurses (aus der Adresse) — RookHub antwortet mit dem dort schon gespeicherten Stand, damit nur fehlende Lektionen geholt werden. Danach: Kennung, Name und Art (Eröffnung/Mittelspiel/Endspiel) des Kurses und die Study-/Drill-Lektionen als PGN (eine Partie je Linie mit Zügen, Kommentaren, Hinweisen, Pfeilen und Markierungen des Kursautors, Kapitel- und Lektionsname, Chessly-Kennung der Lektion; Musterpartien als eigenes Kapitel). RookHub legt daraus ein Repertoire an bzw. ergänzt es | `GET /api/extension/course-import`, `POST /api/extension/course-import` |
| „Kurs holen" bricht wegen einer unerwarteten Chessly-Antwort ab (Fehlerstatus nach den Wiederholungen, kein JSON, Fehlermeldung, falsche Form oder eine Prüfseite) | Kurs-Kennung und -Name, welcher Abruf (Lizenzen, Kursstruktur oder Lektion samt Kennung), HTTP-Status, Grund, Fehlermeldung und ein Ausschnitt der Antwort (höchstens 1000 Zeichen, E-Mail- und IP-Adressen entfernt), Version der Erweiterung | `POST /api/extension/course-import/unexpected-response` |

**chessly.com** (Chessly 2.0, mit Abo, seit 1.81.0)

| Wann | Was | Endpunkt |
|------|-----|----------|
| Klick im Popup auf „⚡ Kurs nach RookHub holen", „⚡ Alle Kurse nach RookHub holen" oder „Mitgeschnittene Studies importieren" | Vorher je Kurs: Kennung des Kurses — RookHub antwortet mit dem dort schon gespeicherten Stand, damit nur fehlende Studies geholt werden (bei „Alle Kurse" für jeden Kurs deines Abos). Danach: Kennung, Name und Art des Kurses und die Studies als PGN (eine Partie je Variante mit Zügen, Kommentaren und Markierungen des Kursautors, Kapitel- und Study-Name, Chessly-Kennungen der Study und der Variante; Musterpartien als eigenes Kapitel). RookHub legt daraus ein Repertoire an bzw. ergänzt es | `GET /api/extension/course-import`, `POST /api/extension/course-import` |
| „Kurs holen" bricht wegen einer unerwarteten Chessly-Antwort ab (wie oben) | Kurs-Kennung und -Name, welcher Abruf (Zugang/Kursliste, Kursstruktur oder Study samt Kennung), HTTP-Status, Grund, Fehlermeldung und ein Ausschnitt der Antwort (höchstens 1000 Zeichen, E-Mail- und IP-Adressen entfernt), Version der Erweiterung | `POST /api/extension/course-import/unexpected-response` |

**Verbindung herstellen („🔗 Mit RookHub verbinden")**

Die Erweiterung öffnet einen Tab der eingetragenen Instanz (vorbelegt: `https://rookhub.oberschmid.homes`). Nach deinem Klick liest sie dort mit dem Recht `scripting` das Anmelde-JWT aus dem `localStorage` der RookHub-Seite (`rookhub_user`) — nur aus einem Tab genau dieser Instanz — und legt damit einmalig einen Extension-Token an (`POST /api/profile/tokens`, Name „RepCheck (Browser)", gültig ein Jahr). Verbindest du denselben Browser erneut, widerruft sie mit demselben JWT den bisherigen Token dieses Browsers (`DELETE /api/profile/tokens/{id}`; bei einer Verbindung von vor Version 1.68.11 sucht sie ihn vorher in deiner Token-Liste, `GET /api/profile/tokens`). Das JWT wird nicht gespeichert und für nichts anderes verwendet; gespeichert werden nur der zurückgegebene `rkh_`-Token und seine Id. Alternativ trägst du URL und Token von Hand ein. „Trennen" widerruft den Token auch in RookHub (`DELETE /api/extension/token/self`); kennt die Instanz das noch nicht, wird er nur in der Erweiterung gelöscht, und das Popup sagt dir, dass du ihn im Profil löschen musst.

## Verbindungen zu chess.com, lichess.org, chessable.com, chessiverse.com und Chessly
- **chess.com / lichess.org** — die Erweiterung liest die Seite (Zugliste, Partienliste). Beim Speichern oder Schicken einer Partie holt sie Kopfdaten und Züge über die Schnittstelle der Plattform selbst (chess.com `/callback/{live|daily}/game/{id}`, lichess `/game/export/{id}`, auf einer lichess-Übertragung oder -Studie das gezeigte Kapitel über `/api/study/{id}/{kapitel}.pgn`), also vom Server, auf dessen Seite du gerade bist. Sie schreibt dort nichts.
- **chessable.com** — die Erweiterung (a) liest den im `localStorage` der Seite abgelegten Chessable-Token, (b) liest für die FEN-Tools die Brettstellung aus der Seite, (c) misst die aktive Trainingszeit, (d) liest die Antworten mit, die die Seite beim Training ohnehin von Chessable lädt (getReview, getList, getGame, den Request des Fortschritts-Reports). Mit deiner bestehenden Chessable-Anmeldung **ruft sie selbst Daten bei Chessable ab**: Kursnamen (`getHomeData`), mit RookHub-Verbindung die Kursstruktur für die Fortschrittszähler (`getCourse`, auf der Startseite höchstens 25 Kurse je Besuch, mit Pause) und nach deinem Klick auf „⚡ Kurs holen" Kursstruktur, Kapitel und Linien (`getCourse`, `getList`, `getGame`, mit Pause). Sie schreibt nichts zu Chessable. „Search FEN" öffnet auf Knopfdruck eine chessable.com-Suchseite.
- **chessiverse.com** — nur nach deinem Klick auf „⚡ Kurs nach RookHub holen": die Erweiterung liest (a) den Kursinhalt (Kapitel und Musterpartien), den die Seite selbst entschlüsselt und in ihrer IndexedDB `chessiverse-course-content` abgelegt hat, und (b) aus der IndexedDB `firebaseLocalStorageDb` der Seite deine Benutzer-Id und dein Anmeldetoken bei chessiverse. Damit ruft sie bei `api.chessiverse.com` höchstens die Liste deiner Kurse (für Name und Kennung) und, falls (a) leer ist, den Zugbaum des Kurses ab (`/users/{id}/courses/explorer-courses`, `/users/{id}/courses/{kurs}/explorer`, nur GET). Sie schreibt nichts zu chessiverse, legt in deren Datenbanken nichts an und schickt das chessiverse-Token nirgendwohin außer an `api.chessiverse.com`.
- **chess.com-Kurse** (`www.chess.com/courses/…`) — ein Skript in der Seite liest die Antworten mit, die die Kursseite selbst lädt (Kursstruktur und die geöffneten Varianten); es gibt nur den Antworttext an die Erweiterung weiter, keine Header und kein Token. Nach deinem Klick auf „⚡ Kurs nach RookHub holen" (mit Rückfrage zum Sperrrisiko, die den Kurs nennt) ruft die Erweiterung bei `www.chess.com` die Kursstruktur und jede in deinem Konto freigeschaltete Variante ab, die noch nicht in RookHub liegt — nacheinander, mit zufälliger Pause (wie bei Chessable einstellbar, nur nach oben) und mit Abbruch bei jeder unerwarteten Antwort. Dafür benutzt sie, was die Seite selbst benutzt: deine chess.com-Cookies und das Kurs-Anmeldetoken aus dem `localStorage` der Seite (`CoursesAuthenticationAccessToken`, dazu der Sitzungsanker `COURSES_SESSION`). Beides geht nur an `www.chess.com`, wird nicht gespeichert und nicht an RookHub geschickt; in den Speicher der Seite schreibt die Erweiterung nichts. Eine Cloudflare-Prüfung wird nie gelöst, der Abruf bricht dann ab. „Mitgeschnittene Varianten importieren" ruft chess.com gar nicht ab.
- **old.chessly.com** — ein Skript in der Seite liest die Antworten mit, die die Seite selbst lädt (deine Kurslizenzen, die Kursstruktur und die geöffneten Lektionen); es gibt nur den Antworttext an die Erweiterung weiter, keine Header und keine Cookies. Nach deinem Klick auf „⚡ Kurs nach RookHub holen" (mit Rückfrage zum Sperrrisiko, die den Kurs nennt) ruft die Erweiterung bei `cag.chessly.com` deine Lizenzen (`/users/current-user/courses-activity/licenses` — geholt werden nur Kurse mit Lizenz), bei `old.chessly.com` notfalls die Kursstruktur (`/_next/data/…/dashboard/courses/{kurs}.json`) und dann jede Study- und Drill-Lektion ab, die noch nicht in RookHub liegt (`/users/current-user/courses/{kurs}/lessons/{lektion}`) — nacheinander, mit zufälliger Pause (wie bei Chessable einstellbar, nur nach oben) und mit Abbruch bei jeder unerwarteten Antwort. Angemeldet ist sie dabei nur über dein Chessly-Cookie, das der Browser selbst mitschickt; die Erweiterung liest es nicht. Nur GET: sie schreibt nichts zu Chessly (keinen Fortschritt, kein Zurücksetzen, keine Kursübernahme) und klickt nichts auf der Seite. „Mitgeschnittene Lektionen importieren" ruft Chessly gar nicht ab.
- **chessly.com** (Chessly 2.0, seit 1.81.0) — ein Skript in der Seite liest die Antworten mit, die die Seite selbst von `cag.chessly.com/beta` lädt (dein Zugang/Abo, die Kursliste, Kursdaten und -struktur, Züge und Kommentare der geöffneten Studies); es gibt nur den Antworttext an die Erweiterung weiter, keine Header und keine Cookies. Nach deinem Klick auf „⚡ Kurs nach RookHub holen" bzw. „⚡ Alle Kurse nach RookHub holen" (jeweils mit Rückfrage zum Sperrrisiko, die den Kurs bzw. die Zahl der Kurse nennt) ruft die Erweiterung bei `cag.chessly.com/beta` deinen Zugang ab (`/users/current/access` — ohne Abo wird kein Kursinhalt geholt), bei „Alle Kurse" die Kursliste (`/openings/courses`), je Kurs die Struktur (`/openings/courses/{kurs}/tree`, notfalls `/openings/courses/{kurs}` für den Namen) und für jede Study, die noch nicht in RookHub liegt, Züge und Kommentare (`/openings/courses/studies/{study}/moves`, `…/comments`) — nacheinander, mit zufälliger Pause vor jedem Abruf (wie bei Chessable einstellbar, nur nach oben) und mit Abbruch bei jeder unerwarteten Antwort. Angemeldet ist sie dabei nur über dein Chessly-Cookie, das der Browser selbst mitschickt; die Erweiterung liest es nicht. Nur GET: sie schreibt nichts zu Chessly (keinen Drill-, Video- oder Review-Fortschritt, keine Tageskachel) und klickt nichts auf der Seite, auch nicht das Cookie-Banner. „Mitgeschnittene Studies importieren" ruft Chessly gar nicht ab.
- **chessly.com, Nicht-Eröffnungskurse** (Taktik, Mittelspiel, Endspiel unter `/non-opening-courses/…`, seit 1.82.0) — dasselbe Skript liest auch die Antworten mit, die die Seite dort von `cag.chessly.com/beta/legacy/…` lädt (Kursliste, Kurs, Kapitel, Lektionslisten, geöffnete Lektionen). Nach deinem Klick ruft die Erweiterung — nach derselben Zugangsprüfung, mit denselben Pausen, Rückfragen und Abbruchregeln — die Kapitel (`/legacy/courses/{kurs}/chapters`), je Kapitel die Lektionsliste (`/legacy/courses/chapters/{kapitel}/lessons`), notfalls den Kurs (`/legacy/courses/{kurs}`, Name und Schlagwörter) und jede Study-, Drill- und Quiz-Lektion ab, die noch nicht in RookHub liegt (`/legacy/courses/lessons/{lektion}`; Videos nie). „Alle Kurse" nimmt die Kursliste `/legacy/courses` dazu. Nur GET, kein Fortschritt, kein Lösen, keine Klicks. Gesendet wird an RookHub derselbe Aufruf `POST /api/extension/course-import` mit dem Kurs als PGN, gekennzeichnet als Kurs (`target: "course"`) — RookHub legt daraus einen Kurs statt eines Repertoires an.
- **Der Chessable-Token** geht nur an chessable.com selbst (als Anmeldung bei den Abrufen oben), nie an RookHub oder sonst wohin. Der Knopf „Chessable-Token kopieren" legt ihn in die Zwischenablage, zur Nutzung in piratechess (https://github.com/kahalm/piratechess).

Weitere Server kontaktiert die Erweiterung nicht. Der Discord-Link im Hinweis nach einer unerwarteten Chessable-Antwort öffnet nur auf Klick eine Seite.

## Was wird lokal gespeichert?

Die Werte in `chrome.storage.local` gehören der Erweiterung; Webseiten können sie nicht lesen. Die beiden IndexedDB-Datenbanken legen Skripte der Erweiterung **im Speicher der jeweiligen Website** an (chess.com bzw. lichess.org, chessable.com) — sie liegen damit bei den Websitedaten dieser Seiten, nicht bei der Erweiterung (siehe „Wie werden Daten gelöscht?").

| Datum | Speicherort | Wofür |
|-------|-------------|-------|
| **Repertoire-Stellungen** (aus deinen PGNs) | IndexedDB `RepertoireCheckerDB` im Websitespeicher von chess.com bzw. lichess.org | Lokaler Repertoire-Vergleich auf chess.com/lichess |
| **Ordner-Handle** (File System Access API) | IndexedDB `RepertoireCheckerDB` (wie oben) | Den zuletzt gewählten PGN-Ordner ohne erneutes Auswählen lesen |
| **RookHub-URL** | IndexedDB `RepertoireCheckerDB` (wie oben) und `chrome.storage.local` (`rookhubConfig`) | Welche RookHub-Instanz angesprochen wird |
| **RookHub-Token (`rkh_…`)** | nur `chrome.storage.local` (`rookhubConfig`) — von Webseiten nicht lesbar | Anmeldung bei der verbundenen Instanz |
| **Chessable-Token (JWT)** | `chrome.storage.local` (`chessableToken`) | Abrufe bei Chessable (s. o.) und der Kopier-Knopf |
| **Kursnamen, Kursstrukturen** | `chrome.storage.local` (`chessableCourseNames`, `courseStructures`, 7 Tage, höchstens 80 Kurse) | Kursnamen anzeigen, Fortschrittszähler ohne erneuten Abruf |
| **Zwischenspeicher von „⚡ Kurs holen"** | IndexedDB `RepCheckCrawlCache` im Websitespeicher von chessable.com | Chessables Antworten auf `getCourse` und `getList` der zuletzt geholten Kurse (Kursstruktur, Kapitel mit ihren Linien, darin auch dein Trainingsstand wie der Schwierigkeitszähler `nHard`), damit ein zweiter Versuch nach einem Abbruch sie nicht erneut abrufen muss. Jeder Eintrag gilt 24 Stunden; ältere werden beim nächsten „Kurs holen" gelöscht. Geht nirgendwohin |
| **Tägliche Trainingsstatistik** | `chrome.storage.local` (`rcDailyStats`) | Anzeige im Popup; bleibt lokal |
| **Gast-Token (`rkh_…`) des Gastprofils** | nur `chrome.storage.local` (`rookhubGuest`: Adresse, Token, Token-Id, Gastname, Anlegezeit) — von Webseiten nicht lesbar | Kurs holen und PGN-Download ohne Verbindung (Abschnitt „Gastprofil"); gelöscht nach der Übernahme ins Konto oder wenn der Server ihn nicht mehr kennt |
| **Einstellungen und Zustände** | `chrome.storage.local` (`chessableButtons`, `crawlDelay`, `rcLang`, `rcReviewConsent`, `rcGuestConsent`, `rcOnboarding`, `rcButtonsNotice`, `rcCourseFetched`, `rcCrawlAlert`, `rcChesscomCrawlAlert`, `rcChesslyCrawlAlert`, `rcChessly2AllRun`, `rcBanRiskAck`, `rookhubPairing`) | Button-Auswahl, Pause beim Kurs holen, Sprache, deine Zustimmung, Einführung, Hinweise, ob der Hinweis zum Sperrrisiko vor „Kurs holen" noch erscheinen soll, Stand der Ein-Klick-Verbindung (ohne JWT), Stand eines abgebrochenen „Alle Kurse holen" auf chessly.com (nur Kurs-Ids und Zeitpunkt, gelöscht nach einem vollständigen Lauf) |
| **chessiverse: Kursinhalt, Anmeldetoken** | nicht gespeichert — gelesen aus den IndexedDBs `chessiverse-course-content` und `firebaseLocalStorageDb`, die chessiverse.com selbst in seinem Websitespeicher anlegt; die Erweiterung legt dort nichts an | „⚡ Kurs nach RookHub holen" (s. o.) |
| **chess.com-Kurse: Antworten der Kursseite, Anmeldetoken** | nur im Arbeitsspeicher des Tabs (mitgeschnittene Antworten bis zum Neuladen); das Token wird bei jedem Abruf frisch aus dem `localStorage` der Seite gelesen, nicht gespeichert | „⚡ Kurs nach RookHub holen", „Mitgeschnittene Varianten importieren" (s. o.) |
| **chessly.com: Antworten der Seite** | nur im Arbeitsspeicher des Tabs (mitgeschnittener Zugang, Kursliste, Kursstruktur, Züge und Kommentare, bei Nicht-Eröffnungskursen Kapitel, Lektionslisten und Lektionen, bis zum Neuladen) | „⚡ Kurs nach RookHub holen", „⚡ Alle Kurse nach RookHub holen", „Mitgeschnittene Studies importieren" (s. o.) |
| **old.chessly.com: Antworten der Seite** | nur im Arbeitsspeicher des Tabs (mitgeschnittene Lizenzen, Kursstruktur und Lektionen bis zum Neuladen) | „⚡ Kurs nach RookHub holen", „Mitgeschnittene Lektionen importieren" (s. o.) |
| **Partiezüge, beim Training mitgelesene Chessable-Antworten** | nur im Arbeitsspeicher des Tabs (bis auf den Zwischenspeicher von „⚡ Kurs holen" oben) | Vergleich, Speichern, Anhängen wie oben beschrieben |

## Wer hat Zugriff?
- **Du** (über deinen Browser).
- **Der Betreiber der RookHub-Instanz**, mit der du verbunden bist oder an die du trainierte Linien zu senden bzw. Kurse über ein Gastprofil zu holen zugestimmt hast. Er sieht die oben genannten Daten und dazu Token, IP-Adresse und User-Agent jedes Aufrufs (übliches HTTP-Logging). **Ist das die voreingestellte Instanz `rookhub.oberschmid.homes`, ist der Betreiber der Autor der Erweiterung.** Für die Verarbeitung auf dem Server gilt die Datenschutzerklärung der jeweiligen Instanz (Standard-Instanz: https://rookhub.oberschmid.homes/privacy).
- Verbindest du dich nur mit einer eigenen Instanz und stimmst keinem Versand an die Standard-Instanz zu, erhält der Autor keine Daten.

## Wie werden Daten gelöscht?
- **Token widerrufen**: Im RookHub-Profil unter „Extension-Tokens" den Token widerrufen. Danach kann er nicht mehr verwendet werden, auch wenn er noch lokal liegt.
- **Daten auf dem RookHub-Server**: in RookHub selbst löschen (Partien, Kurse, Konto) oder beim Betreiber der Instanz anfragen.
- **Gastprofil**: wird nicht automatisch gelöscht. Verbinde ein Konto (dann gehen die Gast-Importe dorthin über und lassen sich dort löschen) oder bitte den Betreiber der Instanz um Löschung (Gastname steht im Popup nicht, aber in `rookhubGuest`). Die Erweiterung zu deinstallieren löscht nur den lokalen Gast-Token, nicht das Profil auf dem Server.
- **Lokale Daten löschen**: Die Erweiterung zu deinstallieren löscht ihren `chrome.storage.local`. Die IndexedDB-Datenbanken im Websitespeicher (`RepertoireCheckerDB` auf chess.com/lichess.org, `RepCheckCrawlCache` auf chessable.com) bleiben dabei liegen. Du löschst sie in den Browser-Einstellungen über die Websitedaten von chess.com, lichess.org bzw. chessable.com (das meldet dich dort auch ab) oder gezielt wie unten beschrieben.
- **Repertoire-Cache zurücksetzen**: Auf chess.com bzw. lichess.org in den DevTools → Application → IndexedDB → `RepertoireCheckerDB` löschen.
- **Zwischenspeicher von „Kurs holen" löschen**: Auf chessable.com in den DevTools → Application → IndexedDB → `RepCheckCrawlCache` löschen. Abgelaufene Einträge (älter als 24 Stunden) löscht die Erweiterung selbst beim nächsten „Kurs holen".
- **Chessable-Token entfernen**: In den DevTools → Application → Extension storage / `chrome.storage.local` den Key `chessableToken` löschen, oder die Erweiterung deinstallieren. Den Token selbst macht ein Abmelden bei Chessable ungültig.

## Berechtigungen im Manifest
- `host_permissions: ["https://*/*", "http://localhost/*", "http://127.0.0.1/*"]` — damit der Background-Service-Worker eine RookHub-Instanz unter beliebiger Adresse erreicht. Er leitet nur an die eingetragene Instanz und an die Standard-Instanz weiter, nur per HTTPS (http nur für `localhost`/`127.0.0.1`), ohne Cookies und nur für Anfragen der Erweiterung selbst.
- `content_scripts.matches: ["https://www.chess.com/*", "https://lichess.org/*", "https://www.chessable.com/*", "https://chessable.com/*", "https://chessiverse.com/*", "https://www.chessiverse.com/*", "https://www.chess.com/courses/*", "https://old.chessly.com/*", "https://chessly.com/*", "https://www.chessly.com/*"]` — die Repertoire-Prüfung und die Partienlisten auf chess.com/lichess, die Chessable-Funktionen auf chessable.com, „Kurs holen" auf chessiverse.com, in den chess.com-Kursen, auf chessly.com und auf old.chessly.com (bei den chess.com-Kursen und auf beiden Chessly-Seiten zusätzlich ein Skript in der Seite, das die Antworten der Seite mitliest, s. o.). Die Abrufe bei `cag.chessly.com` sind durch das bestehende `https://*/*` gedeckt — dafür kam kein neues Recht hinzu.
- `scripting` — Skripte der Erweiterung in einen schon offenen Tab nachladen, wenn du im Popup einen Knopf drückst, und bei der Ein-Klick-Verbindung das Anmelde-JWT aus dem RookHub-Tab lesen.
- `activeTab` — nach einem Klick im Popup auf den gerade aktiven Tab zugreifen.
- `storage` — die oben genannten Werte in `chrome.storage.local` ablegen.

## Open Source

Vollständiger Quellcode: https://github.com/kahalm/repcheck. Jeder kann das Verhalten der Erweiterung im Code nachprüfen.

## Kontakt

GitHub-Issues: https://github.com/kahalm/repcheck/issues
