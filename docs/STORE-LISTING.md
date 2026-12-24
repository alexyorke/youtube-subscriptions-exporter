# Store listing — Subs Exporter for YouTube (Unofficial) v2.2.0

Ready-to-paste copy for manual upload to the Chrome Web Store and Microsoft
Edge Add-ons dashboards (no publisher API). All sizes below were measured
programmatically with PowerShell `System.Drawing`. Generated assets live in
`docs/screenshots/` of this repo alongside this document.

## 0. Measured asset inventory and spec violations

| File | Measured size | Chrome/Edge requirement | Verdict |
|---|---|---|---|
| `public/icon.png` | 720×720 | Store icon: 128×128 exact | **FAIL as store-icon upload** (fine inside the package — the manifest references this one file and the browser scales it). Use generated `icon-128.png`. |
| `public/icon16.png` / `icon32.png` / `icon48.png` / `icon128.png` (packaged in build) + `docs/screenshots/icon-128.png` | 16×16 / 32×32 / 48×48 / 128×128 | 128×128 for the store icon field | Manifest now has top-level `icons` (16/32/48/128) and sized `action.default_icon` using these padded resizes of the 720px source. For the dashboard icon field upload `docs/screenshots/icon-128.png`. |
| `docs/screenshots/popup.png` | 1280×800 | Screenshot: 1280×800 or 640×400, max 5 | PASS |
| `docs/screenshots/popup-running.png` | 1280×800 | as above | PASS |
| `docs/screenshots/popup-done.png` | 1280×800 | as above | PASS |
| `docs/screenshots/popup-formats.png` | 1280×800 | as above | PASS — native 1280×800 re-shoot (all 16 options legible, no letterboxing). |
| `docs/screenshots/small-promo-tile.png` | 440×280 | Small promo tile: 440×280 exact | PASS |
| `docs/screenshots/large-promo-tile.png` | 920×680 | No Chrome field of this size (Chrome: 440×280 small tile + 1400×560 marquee only) | Keep for other uses; do not upload to Chrome. For the marquee/Edge large tile use `edge-large-promo-tile-1400x560.png` (next row). |
| `docs/social-preview.png` | 1200×630 | No Chrome/Edge field of this size (Edge marquee promo tile is 1400×560) | N/A — keep for GitHub/social link previews only. Do not upload to a marquee field. |
| `dist/youtube-subscriptions-exporter-2.2.0.zip` | rebuilt at packaging time | Upload package | Contains `manifest.json` (v2.2.0, MV3), `icon.png` + sized icons, `index.html`, `exporter.js`, `rules.json`, `assets/…`, and all 55 `_locales/…/messages.json`. Always rebuild (`npm run build`, re-zip `build/` contents, run `tools/verification/core/check_package.py`) immediately before uploading — never trust a stale zip. |

Screenshot count if all four are used: 4 of the allowed 5. ✔

### Fix before submitting (not an asset problem)

`privacy-policy.md` has been rewritten to match the shipped manifest
(host scope `https://*.youtube.com/*`, cookie family + hashing, local
storage snapshot, clipboard/download processing, dev-debug exception) —
the earlier google.com/website-boilerplate inaccuracies are fixed.
Remaining step: host it at a public URL for the dashboard privacy-policy
field (suggested:
`https://github.com/alexyorke/youtube-subscriptions-exporter/blob/main/privacy-policy.md`
if that renders/hosts acceptably, otherwise host a copy of the file).
See `docs/STORE-UPLOAD-RUNBOOK.md` for the full upload sequence.

---

## 1. Chrome Web Store — paste-ready listing (default English listing)

### Name (max 75 chars; this is 38)

Copy exactly — it matches the manifest's `__MSG_appName__`, including the
"(Unofficial)" suffix:

```text
Subs Exporter for YouTube (Unofficial)
```

### Summary / short description (max 132 chars)

```text
Export your YouTube subscriptions to clipboard or file — CSV, OPML, JSON & more for NewPipe, FreeTube and RSS readers. Unofficial.
```

### Detailed description (plain text; disclaimer is in the first lines)

```text
Unofficial. Not affiliated with, endorsed by, or sponsored by YouTube or Google. YouTube is a trademark of Google LLC.

Export your own YouTube subscription list from your signed-in browser, in the format your other apps actually import.

Pick a format in the popup, then copy to the clipboard or download a file:
- Text (title, URL) and URLs only — plain lists, paste anywhere
- yt-dlp batch (.txt) — ready for yt-dlp --batch-file
- CSV (Google Takeout) and CSV extended (Excel-safe)
- OPML for RSS readers, plus an OPML (no Shorts) variant using long-form-only feeds
- NewPipe JSON, FreeTube (.db), Invidious JSON, Takeout JSON (API-like)
- Rich JSON and NDJSON (.jsonl) with handles, subscriber counts and feed URLs
- Markdown list / Markdown table, and HTML bookmarks for any browser

Handy when you are moving to NewPipe, FreeTube, Invidious or a feed reader, making a backup of channels you follow, or just want a readable list of what you subscribe to.

You can also import a list from another tool — a Google Takeout .zip, CSV, JSON, OPML or bookmarks file, or a plain URL list — and convert it locally to any format above. Importing never subscribes or unsubscribes anything. You can filter the list by name or handle before exporting, and after each successful export the popup notes how many channels were added or removed since the previous one.

How it works:
1. Sign in to youtube.com in this browser.
2. Click the extension icon and choose a format.
3. Click Download (or Copy for clipboard formats) and wait for the progress bar — it shows how many subscriptions have been fetched, an ETA, and a Cancel button that discards any partial list.
4. Paste the clipboard or open the downloaded file (the filename already has the right extension for the app you are importing into).

Privacy: exporting runs locally in your browser, on your own device and YouTube account. Your subscription list is never sent to the developer or any third party; it is copied or downloaded only when you click the button. Cookie values used to authorise YouTube requests are read in-memory during the export and are not stored, logged or transmitted anywhere except as headers on requests this extension itself makes to youtube.com.

This extension exports your subscription list only. It does not download, play or alter videos, and it does not change your subscriptions.

Note: the export uses YouTube's own web pages and API endpoints as your signed-in browser sees them, so YouTube changes can occasionally break it until it is updated. The OPML (no Shorts) format uses an undocumented feed that can stop working without notice.
```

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
- Privacy policy URL: hosted copy of repo-root `privacy-policy.md`
  (see the google.com fix in §0 first).

---

## 2. Edge Add-ons — equivalent fields

Edge reuses the same name, summary and detailed description verbatim
(paste §1). Field mapping differs slightly:

| Edge field | Paste / upload |
|---|---|
| Name | `Subs Exporter for YouTube (Unofficial)` |
| Short description | §1 Summary |
| Description | §1 Detailed description |
| Category | **Productivity** (acceptable alternative: Utilities) |
| Privacy policy URL | Same hosted `privacy-policy.md` URL as Chrome |
| Store logo (128×128) | `docs/screenshots/icon-128.png` |
| Screenshots (1280×800) | Same four files, same order as §3 |
| Small promo tile (440×280) | `docs/screenshots/small-promo-tile.png` |
| Marquee / large promo tile (1400×560, optional) | `docs/screenshots/edge-large-promo-tile-1400x560.png` |
| Large promo tile 920×680 | Not an Edge field — leave empty (the 920×680 file in `docs/screenshots/` is for other uses) |

**Notes for certification** (Edge "notes" / properties field — paste-ready):

```text
Unofficial extension; not affiliated with YouTube or Google (stated in the listing and in the popup). Single purpose: export the signed-in user's own YouTube subscription list to clipboard/file in a chosen import format (CSV, OPML, JSON, Markdown, etc.), and convert user-supplied subscription files locally between those formats (never subscribes/unsubscribes).

Test steps: sign in at youtube.com in this browser, click the toolbar icon, choose a format, click Download or Copy, wait for the progress bar to finish (a temporary background youtube.com/feed/channels tab may open and close itself — this carries the same-origin export), then check the downloaded file / clipboard contents.

Permissions: cookies (read SAPISID/LOGIN_INFO for youtube.com locally to authorise the extension's own youtubei requests; never transmitted to the developer or stored), clipboardWrite (only on the user's Copy click), storage (local last-export snapshot of IDs+titles for the added/removed diff, never transmitted), declarativeNetRequest (bundled static rules setting Origin/Referer on the extension's own youtubei/v1 requests), scripting (injects only its own packaged exporter.js into a www.youtube.com tab — no remote code), tabs (find/create/close that one temporary YouTube tab). Host scope https://*.youtube.com/* is required for the cookies API to return .youtube.com-domain SAPISID cookies; injection is restricted in code to www.youtube.com. No account, analytics, advertising or tracking functionality. Privacy policy: <PASTE HOSTED POLICY URL HERE>.
```

Remove the `<PASTE HOSTED POLICY URL HERE>` placeholder (or the trailing
sentence) once the URL is final — do not submit it literally.

---

## 3. Asset checklist — exact file per dashboard field

### Chrome Web Store

| Dashboard field | Upload this exact file | Size |
|---|---|---|
| Package | `dist/youtube-subscriptions-exporter-2.2.0.zip` | MV3 zip (rebuild if source changed) |
| Store icon | `docs/screenshots/icon-128.png` | 128×128 ✔ (do **not** upload `public/icon.png`, 720×720) |
| Screenshot 1 | `docs/screenshots/popup.png` | 1280×800 ✔ |
| Screenshot 2 | `docs/screenshots/popup-running.png` | 1280×800 ✔ |
| Screenshot 3 | `docs/screenshots/popup-done.png` | 1280×800 ✔ |
| Screenshot 4 | `docs/screenshots/popup-formats.png` | 1280×800 ✔ (native re-shoot, all 16 formats) |
| Small promo tile | `docs/screenshots/small-promo-tile.png` | 440×280 ✔ |
| Large promo tile | — Chrome has no 920×680 field; leave empty | (`docs/screenshots/large-promo-tile.png` exists for other uses only) |
| Marquee tile (optional) | `docs/screenshots/edge-large-promo-tile-1400x560.png` | 1400×560 ✔ |

### Edge Add-ons

Same files in the same roles: package = the same zip; store logo =
`icon-128.png`; screenshots 1–4 = the four rows above; small/large promo
tiles = the same two tiles; marquee = leave empty.

---

## 4. Localisation note

The **extension UI** is already localised: `manifest.json` uses
`__MSG_appName__` / `__MSG_appDescription__` with `default_locale: en`,
and `public/_locales/` ships **55 locales** in the package.

The **store listings are not** — Chrome and Edge listings (name, summary,
detailed description, screenshots) are manual per-language dashboard
entries. Plan: submit the English listing above as the default, then add
additional-language listings only where the owner wants them. Translated
listings ideally pair with screenshots showing the popup in that language
(the current screenshots are English); reusing the English screenshots
under a translated listing is allowed by the dashboards but looks
inconsistent. The "(Unofficial)" suffix and the first-lines disclaimer
must be kept in every language's description.
