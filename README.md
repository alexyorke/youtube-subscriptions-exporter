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
- Click the extension's icon, then "Click here to copy subscriptions to
  clipboard", and wait for the popup to report how many were copied.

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
the export simply proceeds with fetched-count progress.

No page navigation or DOM scraping is required any more — the popup can be
used from any tab.

## Permissions

- `cookies` — read the `SAPISID`/`LOGIN_INFO` cookies for youtube.com so
  continuation requests can be authorized. Cookie values never leave your
  device except as headers on requests this extension itself makes to
  youtube.com; they are not stored, logged, or transmitted anywhere else.
  See `privacy-policy.md`.
- `host_permissions` for youtube.com / google.com — required by the
  cookies API and for fetching youtube.com.
- `clipboardWrite` — copy the exported list in the popup.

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
