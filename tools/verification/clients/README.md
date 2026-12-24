# Downstream-client verification harnesses

One self-contained harness per downstream client that consumes this
extension's exports. Each harness imports/parses the generated fixtures,
then asserts the resulting channel set equals the expected set derived
from `subscriptions.csv` (column 1, header skipped) in the fixtures dir.

Common conventions:

- Fixtures: `FIXTURES_DIR` env var, default `<repo>/verification-out`
  (harnesses search a few ancestor locations). Expected fixtures:
  `subscriptions.csv`, `subscriptions-extended.csv`,
  `youtube-subscriptions.opml`, `youtube-subscriptions-noshorts.opml`,
  `newpipe-subscriptions.json`, `youtube-subscriptions.json`,
  `youtube-subscriptions.jsonl`, `youtube-subscriptions.md`,
  `youtube-subscriptions.html`, `yt-dlp-batch.txt`,
  `freetube-subscriptions.db`, `youtube-takeout-subscriptions.json`,
  `invidious-subscriptions.json`.
- Exit codes: `0` pass, `1` assertion failed, `2` setup/blocker.
- Progress lines carry timestamps; Node harnesses use stdlib only
  (Node >= 18; Firefox also wants >= 22.5 for `node:sqlite`, or Python).
- Researched upstream versions are pinned in each harness header.

| Client | Upstream pinned | Harness dir | Verified locally? |
|---|---|---|---|
| Invidious | `1ee5530` (2026-12-14), image `quay.io/invidious/invidious:latest` | `invidious/` | Compose parses (`docker compose config`); runtime import **not** run |
| Piped-Backend | `6d0ad06` (2026-05-30), image `1337kavin/piped:latest` | `piped/` | Compose parses; runtime **not** run |
| TubeArchivist | `5b74bdc` (2026-12-19), images `bbilly1/tubearchivist[-es]` | `tubearchivist/` | Compose parses; runtime **not** run |
| FreeTube | `454d264` (2026-12-24), v0.26.1 | `freetube/` | **Yes** — all 4 required formats pass against real parser code (temp copy + synthetic fixtures) |
| NewPipeExtractor | `def4573` (2026-12-22) | `newpipe/` | **Yes** — JUnit test compiles + passes in a temp clone (JDK 21, synthetic fixtures) |
| Firefox bookmarks | Firefox 162.0.2 | `firefox/` | **Yes** — pref-based import into fresh profile, asserted in `places.sqlite` |

## Per-client notes (key findings)

### Invidious — `invidious/verify.mjs` + `docker-compose.yml`

- No `/register` route: `POST /login?type=invidious` with an unknown email
  creates the account (default-on; config keys `registration_enabled`,
  `captcha_enabled`). Compose sets `captcha_enabled: false`.
- Web import: `POST /data_control` multipart. CSV/OPML/YouTube-JSON →
  field `import_youtube` (detected by extension/MIME); NewPipe JSON →
  `import_newpipe_subscriptions`. No CSRF needed for login/import;
  session cookie is `SID`.
- Assert via `GET /api/v1/auth/export/invidious` (raw subscription list).
- **Caveat:** every import path fetches each channel from YouTube and
  silently drops failures (`get_batch_channels`). Needs real IDs + network.

### Piped — `piped/verify.mjs` + `docker-compose.yml` + `config.properties`

- **Piped cannot import files.** No multipart, no CSV/OPML/NewPipe parsing
  in the backend. `POST /import?override=false` takes a JSON array of
  channel IDs; converting fixtures to IDs is harness-side here.
- `POST /register {"username","password"}` → `{"token": "<sessionId>"}`;
  auth header is the **raw token, no `Bearer`**. No Redis (Postgres only).
  DB config comes from `config.properties` (hibernate keys override env).
- Assert via `GET /subscriptions` (ID = last segment of `url`); import is
  async, so the harness polls. Needs real IDs + network (as above).

### TubeArchivist — `tubearchivist/verify.mjs` + `docker-compose.yml`

- Two-step auth: `POST /api/user/login/` (204 + `sessionid` cookie) →
  `GET /api/appsettings/token/` → `Authorization: Token <key>`.
  Superuser auto-created once from `TA_USERNAME`/`TA_PASSWORD`.
- No subscribe-batch/URL endpoint. Bulk subscribe is
  `POST /api/channel/` with `{"data":[{"channel_id":…,"channel_subscribed":true}]}`.
  Assert `paginate.total_hits` from `GET /api/channel/?filter=subscribed`.
- **Caveat:** new channels need live YouTube (yt-dlp) or no ES row is
  created; one failure aborts the rest of the batch. Async (Celery) — polls.

### FreeTube — `freetube/verify.mjs` (+ `package.json` for jsdom)

- Parsers live as unexported closures in
  `src/renderer/components/DataSettings/DataSettings.vue`
  (`importCsvYouTubeSubscriptions`, `importOpmlYouTubeSubscriptions`,
  `importNewPipeSubscriptions`, `importYouTubeSubscriptions`,
  `importFreeTubeSubscriptions`). FreeTube has no test suite.
- Harness extracts the seven relevant function bodies (brace-matched,
  marker-asserted), evals them with Vue/store stubs in a `vm` context, and
  runs the **real** parser code. OPML needs jsdom's `DOMParser`
  (`npm install` in that dir; `FREETUBE_SKIP_OPML=1` to skip).
- `youtube-subscriptions.json` / `youtube-takeout-subscriptions.json` are
  report-only (FreeTube's `.json` dispatch: `.subscriptions` key → NewPipe
  importer, else Takeout snippet-array importer).

### NewPipe — `newpipe/SubscriptionImportRoundTripTest.java.txt`

- Copy into a NewPipeExtractor clone at
  `extractor/src/test/java/org/schabi/newpipe/extractor/services/youtube/`,
  then `./gradlew :extractor:test --tests "*SubscriptionImportRoundTripTest*"`
  with `-Dverification.fixtures=<verification-out>` (or env
  `VERIFICATION_FIXTURES`).
- Extractor `fromInputStream(stream, contentType)` supports only
  `json`/`application/json` (Takeout snippet-array), `csv`/`text/csv`, and
  `zip`. The app passes the MIME type, falling back to the file extension.
- **Documented gaps (asserted, not hidden):** OPML is unsupported by the
  extractor; NewPipe-app JSON (`{subscriptions:[…]}`) belongs to the app's
  separate `PreviousExportMode` path, not the extractor.

### Firefox — `firefox/verify.mjs`

- No UI automation: a fresh profile's `user.js` sets
  `browser.bookmarks.file` + `browser.places.importBookmarksHTML=true`,
  Firefox imports the Netscape HTML at startup, and the harness asserts
  folder/count in `places.sqlite` (`node:sqlite`, Python fallback).
- Marionette was considered and rejected as primary path (native file
  picker / chrome sandbox fragility headless). Verified working on
  Firefox 162.0.2; always uses a fresh profile.

## Not covered here

Formats aimed at other consumers (`youtube-subscriptions.jsonl` NDJSON,
`youtube-subscriptions.md`, `yt-dlp-batch.txt`, `invidious-subscriptions.json`,
`youtube-subscriptions-noshorts.opml`, `subscriptions-extended.csv` beyond the
NewPipe test) have no dedicated client harness in this round; extending the
Invidious/Piped harnesses to them is mechanical (same endpoints, extra
multipart fields / ID-array conversions).
