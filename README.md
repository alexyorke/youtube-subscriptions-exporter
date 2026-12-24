# youtube-subscriptions-exporter

Export your YouTube channel subscriptions to a spreadsheet-like text file
(one `channel title<TAB>channel URL` per line, sorted by title).

## How to use

### From Chrome's Extension Webstore

Available on the [Chrome Extension Webstore](https://chrome.google.com/webstore/detail/youtube-subscriptions-exp/dhpojdmnffaocepmljcdcongdmkjblan)
(note: the store listing may lag this repo's MV3 rewrite).

### From source

- Clone this repo.
- Load the `youtube-subscriptions-exporter` sub-folder as an unpacked
  extension (`chrome://extensions` or `edge://extensions` → Developer mode →
  Load unpacked).
- Make sure you're signed in to youtube.com in that browser.
- Click the extension's icon, choose an export format from the dropdown,
  then click "Click here to copy subscriptions to clipboard" and wait for
  the popup to report how many were copied. Paste the clipboard into a
  file with the matching extension (`.txt`, `.csv`, `.opml`, `.json`).

## How it works

Since v2.0.0 the exporter uses the same approach as yt-dlp's
`youtube.com/feed/channels` extraction, in clean-room simplified form:

1. Fetch `https://www.youtube.com/feed/channels` from the popup with the
   browser's cookies (`credentials: 'include'`).
2. Parse the embedded `ytInitialData` JSON and walk it for
   `channelRenderer` entries (channel ID, title, handle, follower count,
   thumbnails).
3. Follow `continuationItemRenderer` tokens against the InnerTube `browse`
   API (`youtubei/v1/browse`), authorizing with a SAPISIDHASH derived from
   the `SAPISID` cookie read via `chrome.cookies`.
4. De-duplicate by channel ID, sort by title, copy to the clipboard.

Requests are paced 750ms apart (yt-dlp's `--preset sleep` value for
`--sleep-requests`); transient failures (network errors, 408/429/5xx) are
retried up to 3 times with exponential backoff, honouring `Retry-After`.
The popup shows fetched/total, percentage and ETA per page. YouTube exposes
no numeric total on the feed/channels page (yt-dlp counts entries only after
fetching them), so the total is obtained from one extra paced request to
the guide endpoint the web sidebar uses: its "Subscriptions" section
contains every subscribed channel in a single response, and counting those
entries gives a verified total before paging begins. If that request fails,
the export simply proceeds with fetched-count progress. Paging then follows
continuations until YouTube ends the feed — there is no arbitrary page cap
(repeated-token and zero-new-channel stall guards terminate loops instead).

No page navigation or DOM scraping is required any more — the popup can be
used from any tab.

## Export formats

The popup dropdown offers:

- **Text** — `title<TAB>channel URL` per line (the original clipboard format).
- **URLs only** — one channel URL per line.
- **CSV (Google Takeout)** — `Channel Id,Channel Url,Channel Title` rows,
  matching Takeout's `subscriptions.csv` (importable by NewPipe/FreeTube
  as a YouTube subscription list, and by spreadsheets).
- **OPML (RSS readers)** — one `rss` outline per channel with
  `feeds/videos.xml?channel_id=…` feed URLs for import into a feed reader.
- **NewPipe JSON** — the “previous export” schema
  (`{app_version, app_version_int, subscriptions:[{service_id,url,name}]}`),
  also accepted by FreeTube/Invidious-style importers.
- **Takeout JSON (API-like)** — YouTube Data API subscription resources
  (`kind: youtube#subscription`, `snippet.resourceId.channelId`, …).
- **FreeTube (.db)** — FreeTube "All Channels" profile record
  (`{id, name, thumbnail}` per channel) for FreeTube/Piped import.
- **Invidious JSON** — `{"subscriptions": ["UC…", …]}` channel-ID list
  for Invidious `subscription_manager` import.

## Permissions

- `cookies` — read the `SAPISID`/`LOGIN_INFO` cookies for youtube.com so
  continuation requests can be authorized. They are re-read before each API
  request because YouTube rotates SAPISID-family cookies on responses (a
  stale snapshot hash no longer matches the cookie the browser sends).
  Cookie values never leave your
  device except as headers on requests this extension itself makes to
  youtube.com; they are not stored, logged, or transmitted anywhere else.
  See `privacy-policy.md`.
- `host_permissions` for youtube.com / google.com — required by the
  cookies API and for fetching youtube.com.
- `clipboardWrite` — copy the exported list in the popup.
- `declarativeNetRequest` — set `Origin`/`Referer` on this extension's own
  `youtubei/v1/*` requests to the YouTube page values. Extension pages
  cannot set `Origin` in `fetch()` (browsers send
  `Origin: chrome-extension://…`), which makes YouTube reject the
  SAPISIDHASH-authenticated continuation requests with HTTP 403.

## Tests

```sh
node --test tests/exporter.unit.test.js
```

Live integration test (optional, needs a Netscape `cookies.txt` exported
from a browser that's signed in to YouTube — never commit this file):

```sh
# IMPORTANT: keep --flat-playlist, otherwise yt-dlp resolves the first
# channel into a video and its PO-token provider may launch a real browser.
yt-dlp --cookies-from-browser firefox --cookies cookies.txt \
  --flat-playlist --simulate --playlist-end 1 https://www.youtube.com/feed/channels

YSE_COOKIES_TXT=cookies.txt YSE_ORACLE_JSONL=subscriptions.jsonl \
  node --test tests/live.integration.test.js
```

## Local debug server (development)

`tools/debug-server.mjs` is a loopback-only (127.0.0.1:17379) control/log
server for troubleshooting the unpacked extension in a real browser:

```sh
node tools/debug-server.mjs
```

With it running, the extension's popup/service worker stream exporter
debug events (page counts, token presence, per-page raw/added channel
counts — never cookie values or titles) to `dist/debug-log.txt`, poll
`tools/debug-state.json` every ~30s, auto-reload when the state's `build`
number exceeds the loaded code's `DEBUG_BUILD`, and run a remotely
triggered export when the state contains
`{"action": {"id": ..., "type": "export"}}`, posting the text result to
`dist/debug-export.txt`. Set `"action": {"id": ..., "type": "reload"}` to
force a reload (e.g. after editing unpacked files, also bump
`DEBUG_BUILD` in `popup.js`/`background.js` and `build` in the state file
to the same new number). One manual reload is needed to first install
this debug build; afterwards updates reload automatically.
