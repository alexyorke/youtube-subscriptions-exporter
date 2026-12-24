# Store listing — Subs Exporter for YouTube (Unofficial) v2.2.0

Ready-to-paste copy for manual upload to the Chrome Web Store and Microsoft
Edge Add-ons dashboards (no publisher API). All sizes below were measured
programmatically with PowerShell `System.Drawing`. Generated files live in
this folder (`preview-mockup/store-assets/`); nothing outside it was created.

## 0. Measured asset inventory and spec violations

| File | Measured size | Chrome/Edge requirement | Verdict |
|---|---|---|---|
| `public/icon.png` | 720×720 | Store icon: 128×128 exact | **FAIL as store-icon upload** (fine inside the package — the manifest references this one file and the browser scales it). Use generated `icon-128.png`. |
| `preview-mockup/store-assets/icon-16.png` / `icon-32.png` / `icon-48.png` / `icon-128.png` | 16×16 / 32×32 / 48×48 / 128×128 | 128×128 for the store icon field | Generated from `public/icon.png` (aspect preserved, transparent background kept). 16/32/48 are completeness sizes for future manifest `icons` entries — not separate dashboard fields. |
| `docs/screenshots/popup.png` | 1280×800 | Screenshot: 1280×800 or 640×400, max 5 | PASS |
| `docs/screenshots/popup-running.png` | 1280×800 | as above | PASS |
| `docs/screenshots/popup-done.png` | 1280×800 | as above | PASS |
| `docs/screenshots/popup-formats.png` | **1280×1520** | as above | **FAIL — height 1520 exceeds the 800px / 1280×800 spec. Do not upload this file; the dashboards reject it.** A distortion-free, letterboxed 1280×800 fallback was generated (`screenshot-formats-1280x800.png`, whole image scaled to fit height on the shot's own grey background `#DFE3E6`). It is noticeably smaller text than the others and has a faint seam where the flat background meets the original's gradient — acceptable as shot 4, but a native 1280×800 re-shoot (popup with the format dropdown open, cropped/scrolled to fit) or omitting this shot is better. |
| `docs/screenshots/small-promo-tile.png` | 440×280 | Small promo tile: 440×280 exact | PASS |
| `preview-mockup/store-assets/large-promo-tile-920x680.png` | 920×680 | Large promo tile: 920×680, optional | Generated (was missing). Recomposed at native size — the 720px icon plus live text on the small tile's `#17181A` background — because simply upscaling the 440×280 tile 2.1× looked blurry (tested and discarded). Reuse the small tile's wording/colours; nothing is distorted. |
| `docs/social-preview.png` | 1200×630 | No Chrome/Edge field of this size (Edge marquee promo tile is 1400×560) | N/A — keep for GitHub/social link previews only. Do not upload to a marquee field. |
| `dist/youtube-subscriptions-exporter-2.2.0.zip` | 231,665 bytes | Upload package | Contains `manifest.json` (v2.2.0, MV3), `icon.png`, `index.html`, `exporter.js`, `rules.json`, `assets/…`, and all 55 `_locales/…/messages.json`. Rebuild if source changes after this zip was made. |

Screenshot count if all four are used: 4 of the allowed 5. ✔

### Fix before submitting (not an asset problem)

`privacy-policy.md` line 31 says the extension requests host permissions
"for youtube.com **and google.com**". The shipped manifest requests only
`https://*.youtube.com/*`. Update that sentence before hosting the policy —
a reviewer comparing the two will ask about it. The policy also needs a
public URL for the dashboard privacy-policy field (suggested:
`https://github.com/alexyorke/youtube-subscriptions-exporter/blob/main/privacy-policy.md`
if that renders/hosts acceptably, otherwise host a copy of the file).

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
The single purpose of this extension is to export the signed-in user's own YouTube subscription list — channel names, URLs and IDs — from youtube.com into the user's clipboard or a downloaded file, in a format of the user's choice (text, CSV, OPML, JSON, Markdown and similar import formats). It does not play or download videos, modify subscriptions, or provide any other functionality.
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
| Store logo (128×128) | `preview-mockup/store-assets/icon-128.png` |
| Screenshots (1280×800) | Same four files, same order as §3 |
| Small promo tile (440×280) | `docs/screenshots/small-promo-tile.png` |
| Large promo tile (920×680, optional) | `preview-mockup/store-assets/large-promo-tile-920x680.png` |
| Marquee promo tile (1400×560, optional) | Leave empty — no compliant asset exists; `docs/social-preview.png` is 1200×630 and must not be stretched into this slot |

**Notes for certification** (Edge "notes" / properties field — paste-ready):

```text
Unofficial extension; not affiliated with YouTube or Google (stated in the listing and in the popup). Single purpose: export the signed-in user's own YouTube subscription list to clipboard/file in a chosen import format (CSV, OPML, JSON, Markdown, etc.).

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
| Store icon | `preview-mockup/store-assets/icon-128.png` | 128×128 ✔ (do **not** upload `public/icon.png`, 720×720) |
| Screenshot 1 | `docs/screenshots/popup.png` | 1280×800 ✔ |
| Screenshot 2 | `docs/screenshots/popup-running.png` | 1280×800 ✔ |
| Screenshot 3 | `docs/screenshots/popup-done.png` | 1280×800 ✔ |
| Screenshot 4 | `preview-mockup/store-assets/screenshot-formats-1280x800.png` | 1280×800 ✔ (letterboxed fallback — see §0; never upload the 1280×1520 original) |
| Small promo tile | `docs/screenshots/small-promo-tile.png` | 440×280 ✔ |
| Large promo tile (optional) | `preview-mockup/store-assets/large-promo-tile-920x680.png` | 920×680 ✔ |
| Marquee tile (optional) | — leave empty | No compliant asset; `docs/social-preview.png` (1200×630) is not this size |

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
