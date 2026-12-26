# Store listings for Subs Exporter for YouTube (Unofficial)

## 0. Listing files

Open the [language index](marketing/README.md) for all 55 locales. The [listing spreadsheet](marketing/listings.csv) contains names, summaries, long descriptions, search terms and screenshot captions. Each locale folder includes plain text for pasting and JSON for tooling. English is the default. The English regional variants share the same wording.

Before submitting, check the store language selector and confirm that the text and images use the same locale. [Rebuild the kit](../tools/marketing/README.md) after changing the popup, translations or branding.

## 1. Chrome Web Store

### Name and summary

The package supplies these fields through the localized manifest. The default values are shown below.

~~~text
Subs Exporter for YouTube (Unofficial)
Export your YouTube channel subscriptions with links and channel URLs. Unofficial.
~~~

### Detailed description

~~~text
Unofficial. Not affiliated with, endorsed by, or sponsored by YouTube or Google. YouTube is a trademark of Google LLC.

Back up the channels you follow

Sign in to YouTube and open the extension. Choose a format, then copy the channel links or download a file. You can also import a list and filter it by name or handle.

16 export formats
Each number identifies the file format version or the version of the app used to test the export. You can export without installing any of these apps.

• Text (title, URL) · Calc 26.8.3.1
• URLs only · yt-dlp 2026.12.12
• yt-dlp batch (.txt) · 2026.12.12
• CSV (Google Takeout) · FreeTube 0.26.1
• CSV extended (Excel-safe) · Calc 26.8.3.1
• OPML (RSS readers) · v2.0
• OPML (no Shorts) · v2.0
• NewPipe JSON · v0.29.3
• Rich JSON (full data) · jq 1.8.1
• NDJSON (.jsonl) · jq 1.8.1
• Markdown list · Pandoc 3.10
• Markdown table · Pandoc 3.10
• HTML bookmarks · Firefox 162.0.2
• Takeout JSON (API-like) · FreeTube 0.26.1
• FreeTube (.db) · v0.26.1
• Invidious JSON · 2026.11.14-4e9d20d

Import a file instead
Takeout .zip, CSV, JSON, OPML, HTML bookmarks or a plain list — converted locally, nothing is uploaded.

See what changed
Your browser saves the IDs and names from the last export so you can see how many channels were added or removed. Your subscriptions stay unchanged.

OPML (no Shorts)
Uses YouTube's undocumented UULF playlist feeds for long-form videos only. It can stop working without notice, and Invidious rejects UULF feeds.
~~~

### Single-purpose statement (Privacy tab field)

```text
The single purpose of this extension is to export the signed-in user's own YouTube subscription list — channel names, URLs and IDs — from youtube.com into the user's clipboard or a downloaded file, in a format of the user's choice (text, CSV, OPML, JSON, Markdown and similar import formats), and to convert subscription list files the user supplies locally between those same formats (read-only; it never subscribes or unsubscribes). It does not play or download videos, modify subscriptions, or provide any other functionality.
```

### Permission justifications (Privacy tab, one per permission)

`cookies` —

```text
When the user clicks Export, the extension reads the SAPISID-family and LOGIN_INFO cookies for youtube.com via the cookies API. LOGIN_INFO/SAPISID presence is used to check the user is signed in before starting, and the SAPISID value is used to build the SAPISIDHASH authorisation header for this extension's own continuation requests to youtubei/v1/browse (the same scheme yt-dlp uses). Cookies are re-read before requests because YouTube rotates SAPISID-family cookies on responses, so a stale value no longer matches. Cookie values are never sent to the developer or any third party, are not stored or logged, and exist only for the duration of the in-memory export; the only network requests carrying them are this extension's own requests to youtube.com, made from the user's device and browser profile.
```

`clipboardWrite` —

```text
Used only when the user clicks the Copy button in the popup, to write the exported subscription list (in the chosen clipboard format) to the clipboard. Nothing is written at any other time, and no clipboard content is ever read.
```

`storage` —

```text
Stores a minimal snapshot of the user's last successful export (channel IDs and titles only) in chrome.storage.local on the user's device. It is used solely to show how many channels were added or removed since that export on the next run. It is overwritten on each successful export, never transmitted anywhere, and is removed when the extension is uninstalled or its storage is cleared.
```

`declarativeNetRequest` —

```text
A bundled, declarative ruleset (rules.json) sets the Origin and Referer headers to https://www.youtube.com / https://www.youtube.com/feed/channels on this extension's own XMLHTTPRequests to www.youtube.com/youtubei/v1/* only (urlFilter-scoped, xmlhttprequest resource type). Extension pages cannot set Origin via fetch() — the browser sends Origin: chrome-extension://… — and YouTube rejects the SAPISIDHASH-authorised continuation requests with HTTP 403 in that case. The ruleset is static and packaged with the extension; it does not block, redirect or modify any other traffic.
```

`scripting` —

```text
The export itself runs inside a www.youtube.com page (MAIN world) so that fetches are same-origin and carry the user's cookies, Origin and Sec-Fetch headers exactly like YouTube's own client (popup-context POSTs can return signed-out/empty results). The extension injects only its own packaged exporter.js — no remote code is fetched or executed — into a www.youtube.com tab, and uses further injections to poll progress and pass a cancel signal. Injection is restricted to www.youtube.com tabs.
```

`tabs` —

```text
Used to find an existing loaded www.youtube.com tab to run the in-page export in; if none is open, a temporary background tab to https://www.youtube.com/feed/channels is created, its load is awaited (tabs.onUpdated), and it is closed again when the export finishes. Tab URLs/titles are not read for any other purpose, and no browsing history is collected or transmitted.
```

Host permission `https://*.youtube.com/*` —

```text
Two reasons the scope is the youtube.com subdomain pattern rather than www.youtube.com alone. (1) Cookies API: the SAPISID-family sign-in cookies live on the parent domain (.youtube.com), and chrome.cookies only returns them to an extension holding a matching subdomain host pattern — a www-only pattern does not return .youtube.com cookies, which the export needs (see the cookies justification). (2) Tab discovery/injection: the extension queries for youtube.com tabs and injects its packaged script into the loaded www tab. In code, injection is further restricted to hostname www.youtube.com only; other subdomains are never injected into or read.
```

### Remote code (Privacy tab)

```text
No remote code. All executed code is packaged with the extension (popup bundle and exporter.js). Nothing is fetched and eval()'d/executed from the network; the extension only fetches data (the user's own subscription feed) from youtube.com.
```

### User-data disclosure (Privacy tab — verify against the current dashboard wording)

Suggested answers, not legal advice — the owner must confirm them in the
dashboard: the extension **uses authentication information** (the
`SAPISID`/`__Secure-*PAPISID` and `LOGIN_INFO` cookies for youtube.com) and
user activity only in the sense of the user's own subscription list,
processed locally. Suggested disclosure text:

```text
The extension reads the user's YouTube sign-in cookies (SAPISID family and LOGIN_INFO) locally in the browser, solely to check sign-in state and to authorise, with a SAPISIDHASH header, this extension's own requests to youtube.com on the user's behalf. These values are not collected by the developer, not sold, not shared with or transmitted to the developer or any third party, and are not used for advertising or analytics; they are held only in memory for the duration of a user-initiated export. The exported subscription list is likewise processed locally and only copied to the clipboard or downloaded to the user's device when the user clicks the button.
```

### Category suggestion

**Productivity.** It is a backup/migration utility for a list the user
already owns — not media playback (not Entertainment) and not a
video-downloader (which reviewers would rightly flag against title
expectations).

### Support / homepage URLs

- Homepage URL: `https://github.com/alexyorke/youtube-subscriptions-exporter`
- Support URL: same repository (add `/issues` if the dashboard wants a
  support page).
- Privacy policy URL: confirm the public page in the [upload runbook](STORE-UPLOAD-RUNBOOK.md) before submission.

## 2. Edge Add-ons

Match each language row to the corresponding folder in [the kit](marketing/README.md). Use its description and optional search terms. Use the same category, support and privacy links as Chrome. Name and short description come from the extension package.

**Notes for certification** (Edge "notes" / properties field — paste-ready):

```text
Unofficial extension; not affiliated with YouTube or Google (stated in the listing and in the popup). Single purpose: export the signed-in user's own YouTube subscription list to clipboard/file in a chosen import format (CSV, OPML, JSON, Markdown, etc.), and convert user-supplied subscription files locally between those formats (never subscribes/unsubscribes).

Test steps: sign in at youtube.com in this browser, click the toolbar icon, choose a format, click Download or Copy, wait for the progress bar to finish (a temporary background youtube.com/feed/channels tab may open and close itself — this carries the same-origin export), then check the downloaded file / clipboard contents.

Permissions: cookies (read SAPISID/LOGIN_INFO for youtube.com locally to authorise the extension's own youtubei requests; never transmitted to the developer or stored), clipboardWrite (only on the user's Copy click), storage (local last-export snapshot of IDs+titles for the added/removed diff, never transmitted), declarativeNetRequest (bundled static rules setting Origin/Referer on the extension's own youtubei/v1 requests), scripting (injects only its own packaged exporter.js into a www.youtube.com tab — no remote code), tabs (find/create/close that one temporary YouTube tab). Host scope https://*.youtube.com/* is required for the cookies API to return .youtube.com-domain SAPISID cookies; injection is restricted in code to www.youtube.com. No account, analytics, advertising or tracking functionality.
```

## 3. Artwork by field

| Field | File in docs/marketing | Size |
|---|---|---|
| Chrome icon | `shared/icon-128.png` | 128 × 128 |
| Edge logo | `shared/icon-300.png` | 300 × 300 |
| Screenshots 1–5 | Under each locale, use `popup.png`, `popup-formats.png`, `popup-running.png`, `popup-done.png`, `popup-import.png` | 1280 × 800 each |
| Small promotional tile | `small-promo-tile.png` | 440 × 280 |
| Chrome marquee or Edge large tile | `edge-large-promo-tile-1400x560.png` | 1400 × 560 |
| Additional artwork | `large-promo-tile.png` | 920 × 680 |
| Link preview | `social-preview.png` | 1200 × 630 |
| Demo | `popup-demo.gif` | 800 × 500 |

Use the text-free promo tiles in `shared/` for Chrome and the localized tiles for Edge. Keep the 920 × 680 artwork, demo and link preview for other marketing channels. See [Chrome image guidance](https://developer.chrome.com/docs/webstore/images) and [Edge listing fields](https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/publish-extension).

## 4. Firefox Add-ons

Use the localized name, summary and detailed description where the dashboard offers that language. The five captions follow the screenshot order above. Review Firefox-specific submission and privacy requirements separately in the [runbook](STORE-UPLOAD-RUNBOOK.md).
