# Changelog

All notable changes to Subs Exporter for YouTube are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.3.0] - 2026-12-26

- Show the file format or tested reader version for each of the 16 export options.
- Improve channel import, handle parsing and export routing from regional YouTube domains.
- Remove the broad tabs permission. Limit the fallback request rule to this
  extension's own browse and guide POSTs.
- Explain the popup sign-in check in the privacy policy and refresh listing
  descriptions and screenshots for 55 locales.

## [2.2.0] - 2026-12-24

Full release notes draft: [`docs/RELEASE-v2.2.0.md`](../../docs/RELEASE-v2.2.0.md).

### Added

- React + TypeScript rewrite of the popup (Vite build in `src/popup/`), with the
  exporter core in `src/exporter.ts` built both as the popup bundle and as a
  classic IIFE `exporter.js` for injection into the YouTube page context.
- 16 export formats — 14 as downloads with canonical filenames, 2 retained as
  clipboard copy (Text TSV and URLs only):
  - Feed readers: OPML 2.0 and OPML (no Shorts, UULF) feeds.
  - Client imports: NewPipe JSON, FreeTube (.db), Invidious JSON, and
    Takeout JSON.
  - Scripts and spreadsheets: yt-dlp batch file, CSV (Google Takeout) with
    formula guard, and CSV extended (BOM variant).
  - Structured/publishing: Rich JSON, NDJSON, Markdown list, Markdown table,
    and Netscape HTML bookmarks.
- Import-as-converter: convert subscription lists locally in the popup —
  Google Takeout `.zip` archives (CSV matched positionally, so any account
  language works), RFC 4180 CSV, NewPipe/Takeout/Rich/Invidious JSON, OPML
  (including UULF→UC normalization), Netscape bookmarks, and TSV/markdown/
  plain lists with `@handle` support. Results are de-duplicated and become
  the current result set; importing never subscribes or unsubscribes.
- Snapshot diff: the last successful export (channel IDs + titles) is kept in
  `chrome.storage.local`, and the next export reports `+N added, −M removed`.
- Result filtering: search the retained result set with a shown/total count;
  copy/download then delivers the filtered subset.
- Cancel during export (takes effect between pages, including in the page
  context), with a redesigned popup: determinate/indeterminate progress bar,
  fetched counts, and ETA.
- Localization into all 55 Chrome locales with full key parity; RTL languages
  set `dir`/`lang` from `@@bidi_dir`/`@@ui_locale`.
- Debug-build switch: `npm run build:debug` adds the loopback debug service
  worker and its permissions to `build/` only; normal/release builds stay
  rig-free.
- Firefox/AMO manifest block (`browser_specific_settings.gecko`): gecko ID
  `subs-exporter-for-youtube@alexyorke.github.io`, minimum versions 140
  (desktop) / 142 (Android), and declared data-collection permissions for
  cookies and YouTube API requests. Chrome ignores the unknown key.
- Store assets: manifest/action icons (16/32/48/128), promo tiles
  (440×280, 920×680, and Edge 1400×560), refreshed screenshots, and a social
  preview image.

### Changed

- Popup redesign: rank-first layout with progress and Cancel; Copy is
  disabled up front when signed out, and signed-out Copy is now
  `aria-disabled` + `aria-describedby` (focusable and discoverable) rather
  than `disabled`. Cancel stays focusable while cancelling, and progress
  announcements no longer re-announce on every page.
- The importer is lazy-loaded as an on-demand chunk, keeping the initial
  popup bundle smaller.
- Host scope widened to `https://*.youtube.com/*` so the cookies API returns
  `.youtube.com` cookies (e.g. `SAPISID`); script injection remains
  restricted to `www.youtube.com` tabs.
- New `storage` permission solely to remember the last successful export
  locally for the `+N/−M` diff (IDs + titles only).
- Only SAPISID-family and `LOGIN_INFO` cookies cross into the page context;
  session cookies stay extension-side.
- Install from source is now `npm ci && npm run build` (Node >= 20.19) and
  Load unpacked from the generated `build/` folder.

### Fixed

- Incomplete exports now fail loudly: if a verified total is known and
  paging stops short of it, the export reports "Export incomplete" and
  copies/downloads nothing, instead of delivering a first-page-only list.
- Page-context export in Edge: discarded (unloaded) YouTube tabs are
  skipped, injection retries once in a fresh tab, and injection is
  restricted to `www.youtube.com` tabs. Totals below the fetched count are
  treated as unreliable.
- Cookies host scope (above) so `.youtube.com` cookies are actually
  returned; cookies are queried by URL.
- Locale-robust totals/counts for non-English accounts: deterministic
  `hl=en` tab chrome, locale-agnostic first-number fallback, an unnamed
  localized section accepted only when unambiguous, and parsing for decimal
  commas, thousands separators, and localized suffixes.
- Signed-out detection: zero-cookie profiles (an empty cookie list) are now
  treated as signed out, so the popup enters its signed-out state.
- Popup text contrast failures in light and dark schemes, and the
  accessibility audit fixes described under Changed.

### Documentation

- README rewritten for formats, copy-vs-download behaviour, incomplete-
  export failure, `scripting`/`tabs` permissions, the debug build's extra
  permissions, CI fixture verification, badges, and the modern store URL.
- Privacy policy (`privacy-policy.md`) rewritten extension-accurately:
  cookie family and hashing, local-only processing, the new `storage` use
  for the snapshot diff, the dev-debug exception, and a real contact channel.
- Store listing draft promoted to `docs/STORE-LISTING.md` (including the
  `storage` justification) and the owner upload runbook to
  `docs/STORE-UPLOAD-RUNBOOK.md`; Conjure MCP configuration added for
  OpenCode, Claude Code, and VS Code.

### CI

- CI/CD completed for the React build: built extension uploaded as a
  short-lived artifact, manual dispatch, release dry-run mode
  (build + test + zip, no publish), and Dependabot for npm and GitHub
  Actions (including major bumps of `actions/checkout`, `actions/setup-node`,
  `actions/upload-artifact`, `softprops/action-gh-release`, and
  `gitleaks/gitleaks-action`).
- Fixture verification in CI and the release job: fixtures generated from
  the built exporter and parsed with independent Python checks (OPML/batch,
  plus rich JSON/NDJSON and Markdown link checks), including live-channel
  fixtures (`LIVE_FIXTURES=1`) and a live yt-dlp probe.
- Weekly downstream-verification workflow (`verify-clients.yml`): exercises
  Invidious, Piped, TubeArchivist, FreeTube/NewPipe parsers, LibreTube,
  Yattee, RSS readers, Firefox bookmark import, and Miniflux against the
  fixtures — including a UULF probe — and files/dedupes a tracking issue on
  failure.
- Headless-Chromium popup E2E job covering the signed-out regression,
  import/filter/download/snapshot-diff, and zero-console-error assertions.
- Release ZIP contents verified before publish (`check_package.py`:
  manifest at zip root, MV3, all 55 locales and `__MSG__` placeholders, no
  debug-rig/localhost/sources, exact permission and host sets).
- Release-workflow audit fixes: published tag pinned to `github.sha` with
  ref + semver validation, explicit publish guard and prerelease detection,
  and `setup-python` 3.12 in both workflows.
- Normal/release builds asserted free of the debug rig in CI; workflow YAML
  colon-quoting fixes so GitHub registers `verify-clients.yml`.

## [2.1.3] - 2026-12-23

The MV3 rewrite released before the React/TypeScript rewrite: exporter moved
to the `yt-dlp` feed/channels approach with in-page-context export inside
`youtube.com` (shared between popup and service worker), guide-based totals
and live progress/ETA, request pacing and retries with the 20-page cap
removed, and an Edge 403 fix via a `declarativeNetRequest` Origin rule. Added
the export-format dropdown (CSV, OPML, NewPipe, Takeout JSON, FreeTube (.db),
Invidious JSON), renamed the extension to "Subs Exporter for YouTube
(Unofficial)", added `privacy-policy.md`, and added CI (tests + gitleaks)
with a tag-driven release workflow.

## [1.0.5] - 2021-05-01

Initial Chrome extension releases (`v1`, 2020-12-16, through `v1.0.5`) —
the original extension and follow-up packaging releases. No detailed
per-release notes survive in the tags.

[Unreleased]: https://github.com/alexyorke/youtube-subscriptions-exporter/compare/v2.2.0...HEAD
[2.2.0]: https://github.com/alexyorke/youtube-subscriptions-exporter/compare/v2.1.3...v2.2.0
[2.1.3]: https://github.com/alexyorke/youtube-subscriptions-exporter/compare/v1.0.5...v2.1.3
[1.0.5]: https://github.com/alexyorke/youtube-subscriptions-exporter/releases/tag/v1.0.5
