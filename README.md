# youtube-subscriptions-exporter

[![CI](https://github.com/alexyorke/youtube-subscriptions-exporter/actions/workflows/ci.yml/badge.svg)](https://github.com/alexyorke/youtube-subscriptions-exporter/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/alexyorke/youtube-subscriptions-exporter)](https://github.com/alexyorke/youtube-subscriptions-exporter/releases)
[![License: MIT](https://img.shields.io/github/license/alexyorke/youtube-subscriptions-exporter)](LICENSE)

Export your YouTube subscriptions as text, CSV, OPML, JSON and more —
copied to the clipboard or downloaded as ready-to-import files for
NewPipe, FreeTube, Invidious, yt-dlp, RSS readers and browsers.
Free, no ads, for Chrome and Microsoft Edge (Manifest V3).

Subs Exporter for YouTube (Unofficial) is an unofficial extension.
Not affiliated with, endorsed by, or sponsored by YouTube or Google.
YouTube is a trademark of Google LLC.

![Extension popup](docs/screenshots/popup.png)

[Screenshots, demos and store descriptions in all 55 locales](docs/marketing/README.md)
 · [English demo](docs/screenshots/popup-demo.gif)

## How to use

### From Chrome's Extension Webstore

Available on the [Chrome Extension Webstore](https://chromewebstore.google.com/detail/youtube-subscriptions-exp/dhpojdmnffaocepmljcdcongdmkjblan)
(note: the store listing may lag this repo's MV3 rewrite).

### From source

- Clone this repo, then `npm ci && npm run build` (requires Node >=20.19).
- Load the generated `build/` folder as an unpacked extension
  (`chrome://extensions` or `edge://extensions` → Developer mode →
  Load unpacked). Rebuild after every pull to refresh it.
- Make sure you're signed in to youtube.com in that browser.
- Click the extension's icon, choose an export format from the dropdown,
  then click the button (it reads "Copy subscriptions to clipboard" for the
  clipboard formats, or "Download subscriptions" for file formats, which
  save with their canonical filename — e.g. `subscriptions.csv`,
  `youtube-subscriptions.opml`, `newpipe-subscriptions.json`) and wait for
  the popup to report the count.

### YouTube domains

You can start an export from any tab, including a regional YouTube site,
YouTube Music, Studio, a mobile page, a `youtu.be` link or a
`youtube-nocookie.com` embed. Sign in to YouTube in the same browser
profile. The extension uses a loaded `https://www.youtube.com` tab for
the subscription feed. If none is ready, it opens a background tab there
and closes it afterward. Regional redirects and short links need no
additional site permissions.

## Importing and converting

The quiet **Import a file instead** button under the main action converts
lists from other tools locally, in the popup: Google Takeout `.zip`
archives (any account language — the CSV is matched positionally, header
text is never trusted), Takeout CSV/JSON, NewPipe JSON, Rich JSON, OPML,
Netscape HTML bookmarks, and plain URL/TSV/@handle lists. The imported
channels become the current result set — pick any export format (or filter
by name/handle first) and copy or download as usual. Nothing is uploaded,
and importing never subscribes or unsubscribes anything on any account.

Lists containing only handles can be copied as text or URLs. Both OPML
variants, Takeout JSON, FreeTube and Invidious require channel IDs for
every selected channel. If a channel lacks an ID, the popup explains how
to proceed and keeps the previous snapshot.

After a successful export the popup remembers that exact delivered list
(including any filter/import subset) locally
(channel IDs + titles) and reports `+N added, −M removed` on the next
export compared with it.

## How it works

Since v2.0.0 the exporter uses the same approach as yt-dlp's
`youtube.com/feed/channels` extraction, in clean-room simplified form:

1. Fetch `https://www.youtube.com/feed/channels` inside a youtube.com tab
   (MAIN world, so requests carry the same-origin cookies/Origin YouTube's
   own client sends; a temporary background tab is created if none is open).
   A direct popup fetch remains as a fallback.
2. Parse the embedded `ytInitialData` JSON and walk it for
   `channelRenderer` entries (channel ID, title, handle, follower count,
   thumbnails).
3. Follow `continuationItemRenderer` tokens against the InnerTube `browse`
   API (`youtubei/v1/browse`), authorizing with a SAPISIDHASH derived from
   the `SAPISID` cookie read via `chrome.cookies`.
4. De-duplicate by channel ID, sort by title, then copy to the clipboard or
   download a file, depending on the chosen format. While
   an export runs, the Copy button becomes Cancel (it stops between pages;
   an in-flight request finishes first), and Copy is disabled up front when
   no `LOGIN_INFO`/`SAPISID` cookie is present (signed out).

Requests are paced 750ms apart (yt-dlp's `--preset sleep` value for
`--sleep-requests`); transient failures (network errors, 408/429/5xx) are
retried up to 3 times with exponential backoff, honouring `Retry-After`.
The popup shows a determinate progress bar when the total is known
(indeterminate with a fetched count for assistive tech otherwise), plus an
ETA. YouTube exposes
no numeric total on the feed/channels page (yt-dlp counts entries only after
fetching them), so the total is obtained from one extra paced request to
the guide endpoint the web sidebar uses: its "Subscriptions" section
contains every subscribed channel in a single response, and counting those
entries gives a verified total before paging begins. If that request fails,
the export simply proceeds with fetched-count progress. Paging then follows
continuations until YouTube ends the feed — there is no arbitrary page cap
(repeated-token and zero-new-channel stall guards terminate loops instead).
If a verified total is known and paging stops short of it, the export fails
with an "Export incomplete" message and copies/downloads nothing, rather
than delivering a partial list.

No DOM scraping is involved — the popup can be opened from any tab; the
export itself runs in a youtube.com page context.

## Export formats

The popup dropdown offers (clipboard formats copy in place; file formats
download with their canonical filename so downstream importers that select
parsers by extension work without renaming). Download filenames, in
dropdown order: `yt-dlp-batch.txt`, `subscriptions.csv`,
`subscriptions-extended.csv`, `youtube-subscriptions.opml`,
`youtube-subscriptions-noshorts.opml`, `newpipe-subscriptions.json`,
`youtube-subscriptions.json`, `youtube-subscriptions.jsonl`,
`youtube-subscriptions.md` (both Markdown formats),
`youtube-subscriptions.html`, `youtube-takeout-subscriptions.json`,
`freetube-subscriptions.db`, `invidious-subscriptions.json`:

The number beside each format identifies the file specification or the
app version used to check the export. For example, OPML files declare
version 2.0 and the Markdown exports were read with Pandoc 3.10.
See [what each version means](tools/verification/core/README.md#versions-in-the-format-menu).

- **Text** — `title<TAB>channel URL` per line (the original clipboard format).
- **URLs only** — one channel URL per line.
- **yt-dlp batch (.txt)** — `# Title (@handle)` comment above each channel
  URL, ready for `yt-dlp --batch-file` and TubeArchivist batch subscribe.
- **CSV (Google Takeout)** — `Channel Id,Channel Url,Channel Title` rows,
  matching Takeout's `subscriptions.csv` (importable by NewPipe/FreeTube
  as a YouTube subscription list, and by spreadsheets). Titles are quoted
  per RFC 4180 and formula-guarded; headers stay canonical English in every
  locale (importers read the channel ID positionally).
- **CSV extended (Excel-safe)** — adds `Handle`/`Subscribers` columns with a
  UTF-8 BOM so Excel detects the encoding.
- **OPML (RSS readers)** — OPML 2.0, one `rss` outline per channel with
  `feeds/videos.xml?channel_id=…` feed URLs for import into a feed reader.
- **OPML (no Shorts)** — same, but with undocumented UULF long-form-only
  playlist feeds; can stop working without notice and Invidious rejects
  UULF feeds (the popup warns about both).
- **NewPipe JSON** — the current NewPipe export schema
  (`{app_version, app_version_int, subscriptions:[{service_id,url,name}]}`),
  also accepted by FreeTube/Invidious-style importers. (Some older Piped
  builds reject the top-level version keys — use CSV/OPML there.)
- **Rich JSON (full data)** — structured snapshot with `exportedAt`, count
  and per-channel handle/subscriber/RSS fields for jq/Python/diff workflows.
- **NDJSON (.jsonl)** — the rich records, one JSON object per line.
- **Markdown list / Markdown table** — clickable channel lists for notes,
  PKM vaults and published lists.
- **HTML bookmarks** — Netscape bookmark file importing natively into
  Chrome/Firefox/Safari/Edge bookmark managers.
- **Takeout JSON (API-like)** — YouTube Data API subscription resources
  (`kind: youtube#subscription`, `snippet.resourceId.channelId`, …).
- **FreeTube (.db)** — FreeTube "All Channels" profile record
  (`{id, name, thumbnail}` per channel) for FreeTube/Piped import.
- **Invidious JSON** — `{"subscriptions": ["UC…", …]}` channel-ID list
  for Invidious `subscription_manager` import.

The popup warns in place when a downstream ceiling applies (Feedly free
OPML imports, Invidious CSV row limit) instead of silently truncating.

## Permissions

- `cookies` — read the `SAPISID`/`LOGIN_INFO` cookies for youtube.com so
  continuation requests can be authorized. They are re-read before each API
  request because YouTube rotates SAPISID-family cookies on responses (a
  stale snapshot hash no longer matches the cookie the browser sends).
  Cookie values never leave your
  device except as headers on requests this extension itself makes to
  youtube.com; they are not stored, logged, or transmitted anywhere else.
  See `privacy-policy.md`.
- `host_permissions` for youtube.com and its subdomains — the cookies API
  only returns `.youtube.com` cookies (e.g. `SAPISID`) under a subdomain
  pattern; script injection itself is restricted to www.youtube.com tabs.
- `clipboardWrite` — copy the exported list in the popup.
- `storage` — remember your last successful export (channel IDs + titles
  only, stored locally) so the popup can show added/removed counts since
  then. Never transmitted anywhere.
- `scripting` — inject the export engine into a youtube.com tab (MAIN
  world) and poll its progress/cancellation state.
- `tabs` — find an existing loaded www.youtube.com tab (or create a
  temporary background one) to run the page-context export in.
- `declarativeNetRequest` — set `Origin`/`Referer` on this extension's own
  `youtubei/v1/*` requests to the YouTube page values. Extension pages
  cannot set `Origin` in `fetch()` (browsers send
  `Origin: chrome-extension://…`), which makes YouTube reject the
  SAPISIDHASH-authenticated continuation requests with HTTP 403.

## Development

The popup is a React + TypeScript app (`src/popup/`); the export engine is
TypeScript in `src/exporter.ts`, built twice — bundled into the popup and as
a standalone `exporter.js` for MAIN-world injection into youtube.com tabs.
`npm run dev` previews the popup in a browser (English fallback strings;
real locales come from `chrome.i18n` inside the extension). The extension is
localized into all 55 Chrome locales under `public/_locales/`; any missing
string falls back to English. [Rebuild the marketing kit](tools/marketing/README.md)
after changing translations or the popup. Each store language has its own
[listing and screenshots](docs/marketing/README.md) for manual upload.

For live debugging in a real browser, `npm run build:debug` additionally
embeds a loopback-only debug service worker (`debug/debug-sw.js`,
controlled via `tools/debug-server.mjs` on `127.0.0.1:17379`, started with
`npm run debug:server`); it can trigger a remote export and streams
progress to `dist/debug-log.txt`. That debug build's manifest also requests
the `alarms` permission, a `http://127.0.0.1:17379/*` host permission and
registers `debug-sw.js` as a background service worker — none of which
exists in normal builds. The switch is the `VITE_DEBUG_RIG` env flag in
`.env.debug`, applied by the manifest-copy plugin in `vite.config.ts`;
CI asserts the normal build contains no `debug-sw.js`.

CI also generates downstream-verification fixtures from the built exporter
and parses the OPML/batch outputs with independent Python checks
(`tools/verification/core/`), and a weekly workflow
(`verify-clients.yml`) exercises real downstream clients (Invidious,
Piped, TubeArchivist, FreeTube, RSS readers, Firefox bookmark import)
against those fixtures, opening an issue when one stops parsing.

## Tests

```sh
npm test
```

Live integration test (optional, needs a Netscape `cookies.txt` exported
from a browser that's signed in to YouTube — never commit this file):

```sh
# IMPORTANT: keep --flat-playlist, otherwise yt-dlp resolves the first
# channel into a video and its PO-token provider may launch a real browser.
yt-dlp --cookies-from-browser firefox --cookies cookies.txt \
  --flat-playlist --simulate --playlist-end 1 https://www.youtube.com/feed/channels

# Optional oracle for exact comparison (one JSON object per line):
yt-dlp --cookies-from-browser firefox --cookies cookies.txt \
  --flat-playlist --dump-json https://www.youtube.com/feed/channels > subscriptions.jsonl

YSE_COOKIES_TXT=cookies.txt YSE_ORACLE_JSONL=subscriptions.jsonl \
  npx vitest run tests/live.integration.test.ts
```

