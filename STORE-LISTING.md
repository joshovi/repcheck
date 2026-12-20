# Store listing copy

Reference text for the **store dashboards** (Chrome Web Store, Firefox AMO).
These listing fields are maintained per store in the dashboards — they are **not**
read from the repo and are **not** updated by CI. The manifest `description` is
only a fallback/summary (and must stay ≤132 chars for Chrome).

Keep this file in sync when the listing text changes.

---

## Summary / short description

Chrome "Summary" must be ≤132 characters. AMO "Summary" allows more but keep it short.

> In the analysis board on chess.com & lichess: highlights where your game left your opening repertoire. RookHub sync + FEN tools.

(128 characters — fits Chrome's 132 limit.)

---

## Description (Chrome "Description" / AMO "Description")

> **RepCheck** shows you where your games leave your opening repertoire — in the **analysis board** on **chess.com** and **lichess**.
>
> **⚠️ Works in the analysis / game-review board only.** Open a finished game or the analysis board and run the check there — RepCheck does **not** run during a live, ongoing game.
>
> **Features**
> - Highlights the first out-of-repertoire move and transpositions directly in the move list.
> - Use a repertoire from a **local PGN** (pick a folder or paste) or from a **RookHub** instance (server-side analysis).
> - **Save games** to RookHub (with a shareable link) and **copy the PGN** with one click.
> - On **chessable.com**: **copy or search the FEN** of the current position and **remember a line** to RookHub.
> - **Fetch your own courses** from Chessable, chess.com courses, chessiverse.com, **chessly.com** (with a Chessly subscription — one course or all courses of your subscription, opening courses as repertoires, tactics/middlegame/endgame courses as RookHub courses) and **old.chessly.com** (purchased Chessly 1.0 courses) into RookHub — one game per line, with the author's comments; model games as their own chapter. **No account needed**: without a RookHub connection RepCheck asks once and uses an anonymous guest profile — for everything: fetching courses, the repertoire check, saving and sharing games; connecting a RookHub account is optional (in Settings) — connect later and everything moves into your account. New repertoires are used for the check automatically (can be switched off in Settings). **Download the course as PGN** right from the popup — as lines (one game per line) or as one move tree.
>
> **Privacy:** no telemetry, no ads, no trackers. RepCheck keeps a random, anonymous install id; after uninstalling, the browser opens a short goodbye page (extension version, browser, language, that id — the reason is optional). Data only goes to the RookHub instance you connect. The one-click connection is pre-set to rookhub.oberschmid.homes, which the developer runs — enter your own instance if you prefer. Without a connection, data is sent only after you agree once: the Chessable lines you train, and — if you allow an anonymous guest profile on that server (no name, no e-mail) — the same data as with an account (fetched courses, the moves of games you check, save or share, Chessable training time). Details in the privacy policy.

---

## Notes

- Both stores support **localized** listings; English is the default. Add other
  languages in the dashboard if desired.
- The XP display and Chessable training-time tracking are intentionally omitted
  here (XP is currently disabled).
