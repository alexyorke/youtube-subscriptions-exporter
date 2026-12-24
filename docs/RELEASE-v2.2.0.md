# Subs Exporter for YouTube v2.2.0 — release notes (draft)

v2.2.0 rewrites the extension in React + TypeScript with a Vite build and
expands export from clipboard text to 16 formats, most delivered as
downloaded files with canonical filenames for downstream importers. It also
adds local import-as-converter, snapshot diffing, result filtering and
cancellation, and localization into all 55 Chrome locales. Unofficial —
not affiliated with, endorsed by, or sponsored by YouTube or Google.

## Highlights

- React + TypeScript popup (`src/popup/`); exporter core ported to
  `src/exporter.ts` and built twice (popup bundle + classic IIFE
  `build/exporter.js` for main-world injection into YouTube tabs).
- 16 export formats (14 downloads, 2 clipboard formats) with
  downstream-oriented filenames and in-popup warnings for known ceilings.
- Import a file instead: convert Takeout archives and other subscription
  lists locally, then filter and re-export in any format.
- Snapshot diff (`+N added, −M removed`) against the last successful export,
  stored locally.
- Progress bar with ETA, Cancel during export, and result filtering.
- All 55 Chrome locales, including RTL `dir`/`lang` handling.
- Incomplete exports now fail instead of delivering a first-page-only list.

## New formats

Clipboard formats (copy in place):

- **Text** — `title<TAB>channel URL` per line (the original format).
- **URLs only** — one channel URL per line.

Feed readers (download):

- **OPML** — OPML 2.0 `rss` outlines with
  `feeds/videos.xml?channel_id=…` feed URLs.
- **OPML (no Shorts)** — same, with UULF long-form-only playlist feeds.
  The popup warns that UULF feeds can stop working without notice and
  that Invidious rejects them.

Client imports (download):

- **NewPipe JSON** — current NewPipe schema
  (`{app_version, app_version_int, subscriptions:[…]}`); also accepted by
  some FreeTube/Invidious-style importers.
- **FreeTube (.db)** — FreeTube "All Channels" profile record.
- **Invidious JSON** — `{"subscriptions": ["UC…", …]}` channel-ID list.
- **Takeout JSON** — YouTube Data API subscription resources
  (`kind: youtube#subscription`, …).

Scripts and spreadsheets (download):

- **yt-dlp batch (.txt)** — `# Title (@handle)` comment above each URL,
  for `yt-dlp --batch-file` and TubeArchivist batch subscribe.
- **CSV (Google Takeout)** — `Channel Id,Channel Url,Channel Title`,
  RFC 4180 quoting and formula guard; headers stay canonical English.
- **CSV extended** — adds `Handle`/`Subscribers` columns with a UTF-8 BOM
  for Excel.

Structured data and publishing (download):

- **Rich JSON** — snapshot with `exportedAt`, count, and per-channel
  handle/subscriber/RSS fields.
- **NDJSON (.jsonl)** — the rich records, one JSON object per line.
- **Markdown list / Markdown table** — clickable channel lists with
  pipe/bracket/angle escaping.
- **HTML bookmarks** — Netscape bookmark file for browser bookmark
  managers.

## Import & diffing

- **Import a file instead** (quiet secondary action in the popup) converts
  lists locally; nothing is uploaded, and importing never subscribes or
  unsubscribes anything. Accepted inputs: Google Takeout `.zip` archives
  (CSV matched positionally, header text never trusted, so any account
  language works), RFC 4180 CSV, NewPipe/Takeout/Rich/Invidious JSON,
  OPML (including UULF→UC normalization), Netscape bookmarks, and
  TSV/markdown/plain lists with `@handle` support. Results are de-duplicated
  and become the current result set for filtering and re-export.
- The importer is lazy-loaded as an on-demand chunk, keeping the initial
  popup bundle smaller.
- **Snapshot diff:** after a successful export the popup remembers the
  delivered list (channel IDs + titles) in `chrome.storage.local` and
  reports `+N added, −M removed` on the next export.

## Popup / UX

- Redesigned popup: rank-first layout, determinate progress bar when the
  total is known (indeterminate with fetched count for assistive tech
  otherwise), ETA, and a Cancel button that takes effect between pages.
- Copy is disabled up front when signed out (no `LOGIN_INFO`/`SAPISID`
  cookie present).
- **Filtering:** search the retained result set with a shown/total count;
  copy/download delivers the filtered subset.
- Accessibility fixes: contrast corrections in light and dark schemes;
  signed-out Copy uses `aria-disabled`/`aria-describedby` (focusable and
  discoverable); Cancel stays focusable while cancelling; progress
  announcements no longer re-announce on every page.

## Localization

- Localized into all 55 Chrome locales under `public/_locales/` with full
  key parity; missing strings fall back to English. `en_AU`/`en_GB`/`en_US`
  copy `en`; `es_419` copies `es`.
- RTL languages set `dir`/`lang` from `@@bidi_dir`/`@@ui_locale`.
- Subscription totals/counts are locale-robust for non-English accounts
  (e.g. decimal commas, thousands separators, localized suffixes).

## Performance / reliability

- **Incomplete-export guard:** if a verified total is known and paging
  stops short of it, the export fails with an "Export incomplete" error
  and copies/downloads nothing, instead of overwriting the clipboard with
  a first-page-only list.
- Page-context fixes for Edge: discarded (unloaded) YouTube tabs are
  skipped, injection retries once in a fresh tab and is restricted to
  `www.youtube.com` tabs.
- Zero-cookie profiles (no `youtube.com` cookies) are now treated as
  signed out, so the popup enters its signed-out state.
- Only SAPISID-family and `LOGIN_INFO` cookies cross into the page
  context; session cookies stay extension-side.
- Store readiness (manifest icons, promo tiles, privacy-policy and
  listing updates) is included; no functional change.

## Developer / CI

- Vite build (`npm run build`); CI uploads the built extension as a
  short-lived artifact and supports manual dispatch. Release workflow
  gains a dry-run mode (build + test + zip, no publish); Dependabot
  watches npm and GitHub Actions weekly.
- **Debug build switch:** `npm run build:debug` (`--mode debug`,
  `VITE_DEBUG_RIG` in `.env.debug`) adds the loopback debug service
  worker/permissions to `build/` only. Normal and release builds contain
  no debug rig; CI asserts this.
- **Downstream verification:** CI generates fixtures from the built
  exporter and parses OPML/batch outputs with independent Python checks.
  A weekly `verify-clients.yml` workflow exercises downstream clients
  (Invidious, Piped, TubeArchivist, FreeTube/NewPipe parsers, RSS
  readers, Firefox bookmark import, Miniflux) against those fixtures —
  including live-channel fixtures — and opens a tracking issue on failure.

## Upgrade notes

- **Install from source:** run `npm ci && npm run build` (Node >= 20.19),
  then Load unpacked from the generated **`build/`** folder
  (`chrome://extensions` or `edge://extensions` → Developer mode →
  Load unpacked). Rebuild after every pull.
- **New `storage` permission** — remembers your last successful export
  (IDs + titles only, local) for the `+N/−M` diff. See the privacy policy.
- **Host scope widened to `https://*.youtube.com/*`** — the cookies API
  only returns `.youtube.com` cookies (e.g. `SAPISID`) under a subdomain
  pattern; script injection itself remains restricted to
  `www.youtube.com` tabs.
- **Chrome/Edge and Firefox:** the manifest carries a Firefox/AMO block
  (gecko ID `subs-exporter-for-youtube@alexyorke.github.io`, minimum
  versions 140 desktop / 142 Android, declared data-collection
  permissions for cookies and YouTube API requests). Chrome ignores the
  unknown key.

## Known limitations

- Importing NewPipe-style CSV can truncate channel titles containing
  commas in some downstream parsers; channel IDs/URLs are unaffected.
- Chrome bookmark import is not automated in verification (Firefox
  bookmark import is); import the HTML bookmarks file manually in Chrome.

## Full changelog

[Full changelog v2.1.3…v2.2.0](https://github.com/alexyorke/youtube-subscriptions-exporter/compare/v2.1.3...v2.2.0)
