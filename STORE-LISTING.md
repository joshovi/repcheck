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
> - **Save course videos** from chessly.com and chessable.com to your own RookHub (works with a connected account or the anonymous guest profile — asked once — if the server offers the video archive; hidden otherwise; connect an account later and the videos move into it). Click "Save video" or "Save all videos of the course" — RepCheck loads the video at playback speed, one at a time, and sends it only to your RookHub (account or guest profile). Saving automatically while you watch is **on by default** and can be switched off in the popup.
>
> **Privacy:** no telemetry, no ads, no trackers. RepCheck keeps a random, anonymous install id; after uninstalling, the browser opens a short goodbye page (extension version, browser, language, that id — the reason is optional). Data only goes to the RookHub instance you connect. The one-click connection is pre-set to rookhub.oberschmid.homes, which the developer runs — enter your own instance if you prefer. Without a connection, data is sent only after you agree once: the Chessable lines you train, and — if you allow an anonymous guest profile on that server (no name, no e-mail) — the same data as with an account (fetched courses, the moves of games you check, save or share, Chessable training time). Details in the privacy policy.

---

## Permission justifications (Chrome Web Store → Privacy practices; AMO review notes)

Paste per permission. Only the ones that need a new/changed text are listed here; the others are unchanged.

- **declarativeNetRequestWithHostAccess** (new in 1.87.0):
  > Used only by the optional "Save videos" feature. While a video is being saved, RepCheck adds one session rule that sets the Referer/Origin header of the course page (chessly.com or chessable.com) on RepCheck's own background requests (tabId -1) to vimeo.com, vimeocdn.com and akamaized.net — Vimeo only delivers course videos with that referer. The rule never applies to requests made by the user's tabs, does not block or read any request, and is removed when the run ends. No static rulesets.
- **Host permission https://*/*** (unchanged, text extended):
  > The background worker sends requests to the RookHub instance the user connects (any address, HTTPS only). For the optional "Save videos" feature it also loads the video and subtitle files of the user's own course lessons from Vimeo (player.vimeo.com, vimeocdn.com, akamaized.net) and uploads them only to that RookHub instance. No other hosts are contacted from the background.
- **Content scripts on chessly.com / old.chessly.com / chessable.com** (matches unchanged, one more script):
  > A small panel offers "Save video" / "Save all videos of the course". It reads the course structure and Vimeo ids with the same read-only (GET) requests the page itself makes. Automatic saving while watching is on by default and can be switched off in the popup.
- **Remote code**: none — all code is in the package; Vimeo/RookHub responses are data only.
- **Data usage (Chrome form)**: unchanged categories ("Website content" — course content the user explicitly sends to their own RookHub). Videos are not sold, not used for anything but delivery to the user's RookHub.

---

## Notes

- Both stores support **localized** listings; English is the default. Add other
  languages in the dashboard if desired.
- The XP display and Chessable training-time tracking are intentionally omitted
  here (XP is currently disabled).
