# Core format verification (fixture round-trip)

Generates every download format from a small adversarial fixture dataset using the real built exporter, then checks the two formats where escaping mistakes silently corrupt importing (OPML and the yt-dlp batch file). Everything else generated here is meant to be fed to real clients / downstream importers by the sibling `tools/verification/clients/` checks.

| File | Role |
|---|---|
| `fixture-channels.json` | 10 channels (`Channel` shape) with deliberately nasty titles — see below. |
| `generate-fixtures.mjs` | Node ESM, no deps. Loads `build/exporter.js` in a `vm` context, runs all serializers, writes `verification-out/` at the repo root. Prints one progress line per file. |
| `check_opml.py` | Stdlib-only (`xml.etree`). Verifies both OPML files against the fixture. |
| `check_batch.py` | Stdlib-only. Verifies `yt-dlp-batch.txt` under yt-dlp's comment rule. |
| `README.md` | This file. |

Both Python checks exit non-zero and print `FAIL: ...` lines on failure, so they drop straight into CI. Both accept optional args: `[verification-out-dir] [fixture-channels.json]` (defaults are derived from the script location, so cwd does not matter).

## Fixture coverage

Titles exercise: comma + double quotes (`Alpha, "Quoted" Kitchen`), apostrophe (`Bravo O'Brien Diaries`), ampersand + angle brackets (`Charlie & Tom <Toons>`), emoji (`🚀 Delta Rocket Daily 🌟`), CJK (`Echo 中文日本語ニュース`), Arabic (`Foxtrot قناة الطبخ العربي`), leading `@` (`@Golf Channel`), leading `=` (`=Hotel Cooking`, spreadsheet formula-injection bait), embedded newline (`India First Line\nSecond Line`), square brackets + pipe (`[Juliett] | Pipe Channel`).

Also: `Juliett` has `uploader_id`/`uploader_url` = null (the one null handle), `Hotel` has `channel_follower_count` = null (the one null subscriber count), and every `id` is a valid 24-char `UC…`. Handles start with `@` as the exporter produces them.

The fixture array is stored in the exporter's output order (`localeCompare` with `sensitivity: 'base'`): in Node's ICU collation the symbol-led titles (`[`, `@`, `=`, emoji) sort before the letter-led ones. `check_batch.py` asserts URL order against fixture order, so if you edit titles, regenerate once, look at `yt-dlp-batch.txt`, and re-order this array to match.

## Run locally

Prerequisites: Node ≥ 20.19 (repo `engines`), Python 3 (stdlib only; on Windows try `py -3`, `python3`, or `python`).

```sh
npm run build                                            # build/exporter.js must exist and be fresh
node tools/verification/core/generate-fixtures.mjs       # writes verification-out/ (16 files)
python tools/verification/core/check_opml.py             # or: py -3 / python3
python tools/verification/core/check_batch.py
```

Outputs written to `<repo>/verification-out/` (regenerated wholesale each run; safe to delete; not gitignored — don't commit it):

| File | Formatter |
|---|---|
| `subscriptions.tsv` | `formatSubscriptionsText` (clipboard sample) |
| `subscription-urls.txt` | `formatSubscriptionsUrls` (clipboard sample) |
| `subscriptions.csv` | `formatSubscriptionsCsv` |
| `subscriptions-extended.csv` | `formatSubscriptionsCsvExtended` (UTF-8 BOM, formula-guarded) |
| `youtube-subscriptions.opml` | `formatSubscriptionsOpml` |
| `youtube-subscriptions-noshorts.opml` | `formatSubscriptionsOpml(channels, { noShorts: true })` |
| `newpipe-subscriptions.json` | `formatNewPipeJson` |
| `youtube-subscriptions.json` | `formatRichJson` |
| `youtube-subscriptions.jsonl` | `formatRichJsonl` |
| `youtube-subscriptions.md` | `formatMarkdownList` |
| `youtube-subscriptions-table.md` | `formatMarkdownTable` (separate filename for testing) |
| `yt-dlp-batch.txt` | `formatBatchTxt` |
| `freetube-subscriptions.db` | `formatFreeTubeDb` |
| `youtube-takeout-subscriptions.json` | `formatTakeoutJson` |
| `invidious-subscriptions.json` | `formatInvidiousJson` |
| `youtube-subscriptions.html` | `formatNetscapeBookmarks` |

Determinism: `generate-fixtures.mjs` passes a fixed date (`2026-01-15T12:00:00.000Z`) to the two date-taking formatters (`formatBatchTxt`, `formatRichJson`), so re-runs produce byte-identical outputs. The generator warns (but continues) if `src/exporter.ts` is newer than `build/exporter.js`.

## Versions in the format menu

The popup and store listings share [format-options.json](../../../src/format-options.json). Use the specification declared in the file or an actual reader build that processed the fixture. These numbers describe the checks performed. Other versions may also work.

| Formats | Version | Scope |
|---|---|---|
| Text and extended CSV | LibreOffice Calc 26.8.3.1 | Imported TSV and CSV with explicit delimiters and checked column counts and channel URLs |
| URLs and yt-dlp batch | yt-dlp 2026.12.12 | Parsed every URL in order with the offline batch reader |
| CSV, Takeout JSON and FreeTube DB | FreeTube 0.26.1 | Import functions at revision `454d264` retained the ten fixture IDs |
| Both OPML variants | OPML 2.0 | Checked the version declared in the XML and the outline URLs |
| NewPipe JSON | NewPipe 0.29.3 | The app parser at `8e15d04` read and round-tripped the backup. The file declares the same version |
| Rich JSON and NDJSON | jq 1.8.1 | Extracted all channel URLs from both representations |
| Both Markdown variants | Pandoc 3.10 | Parsed the list and table as GitHub Flavored Markdown and checked the channel links and table feeds |
| HTML bookmarks | Firefox 162.0.2 | Imported into a fresh profile and checked the resulting bookmarks |
| Invidious JSON | Invidious 2026.11.14-4e9d20d | API import retained ten IDs with channel rows preloaded. Live channel lookup is a separate operation |

For the optional Calc, yt-dlp, jq and Pandoc checks, generate the fixtures first and run `python tools/verification/core/check_readers.py`. Install jq and Pandoc on PATH. Set `SOFFICE` to the LibreOffice command-line executable and `YTDLP_PYTHON` to a Python interpreter with yt-dlp installed if the defaults differ. Calc uses a temporary profile.

For prior app checks see [the client harnesses](../clients/README.md). The Invidious JSON test used the native import API. The regular [Invidious workflow](../clients/invidious/REPORT.md) covers CSV, OPML and NewPipe JSON separately. Refresh the [marketing materials](../../marketing/README.md) after changing the recorded versions.

## Run in CI

```yaml
- uses: actions/checkout@v4
- uses: actions/setup-node@v4
  with: { node-version: 22 }
- uses: actions/setup-python@v5
  with: { python-version: '3.12' }
- run: npm ci
- run: npm run build
- run: node tools/verification/core/generate-fixtures.mjs
- run: python tools/verification/core/check_opml.py
- run: python tools/verification/core/check_batch.py
- uses: actions/upload-artifact@v4   # optional: keep verification-out/ for debugging
  if: failure()
  with: { name: verification-out, path: verification-out }
```

## What the checks assert

`check_opml.py` (both files): root `<opml version="2.0">`; exactly N `outline[type=rss]` (N = fixture count, currently 10); every outline has non-empty `text`/`title`/`xmlUrl`/`htmlUrl`; `xmlUrl` matches `…/feeds/videos.xml?channel_id=UC…` (normal) or `…?playlist_id=UULF…` (noShorts) for a fixture channel, with the full fixture id set covered exactly once; `htmlUrl` equals that channel's `channel_url`; no attribute value contains a raw newline (checked on parsed attributes and on the raw tag text, since XML parsers normalize newlines in attributes to spaces).

`check_batch.py`: applies yt-dlp's comment rule (lines starting with `#`, `;` or `]` are comments); the remaining non-empty lines must be exactly the fixture `channel_url`s in order; and every fixture title (newlines flattened to spaces) must appear in some comment line.
