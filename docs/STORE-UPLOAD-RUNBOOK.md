# Store upload runbook — Subs Exporter for YouTube (Unofficial)

One top-to-bottom checklist for manual submission to Chrome Web Store, Edge
Add-ons, and (later/optional) Firefox AMO. Copy-paste text lives in the source
docs named at each step — this file only sequences them.

Source docs: `docs/STORE-LISTING.md` (Chrome copy, permission justifications,
asset table) · `preview-mockup/edge-store/EDGE-SUBMISSION.md` (Edge fields,
certification notes) · `preview-mockup/amo/REPORT.md` + `BUILD-FIREFOX.md`
(AMO) · `privacy-policy.md` (repo root, rewritten 2026-12-23).

Do **not** upload the existing `dist/youtube-subscriptions-exporter-2.2.0.zip`
or `.crx` — `dist/` may be stale vs current `main`. Rebuild first (§0.3).

## 0. Prerequisites (do in order, before any dashboard)

### 0.1 Host the privacy policy at a stable public `https://` URL

- [ ] Verify `privacy-policy.md` (root): current text is correct — host
      permissions are `*.youtube.com` only (lines 22–24), cookies named,
      in-memory-only use, last-export snapshot, GitHub Issues contact. The
      old "google.com" wording in `docs/STORE-LISTING.md` §0 is already fixed.
- [ ] Pick **one** URL and open it in a private/incognito window to confirm
      it renders readably before pasting it anywhere:
  - **Option A (preferred) — GitHub Pages:** Settings → Pages → deploy from
    branch `main`, folder `/docs`. Policy is at repo **root**, so copy it to
    `docs/privacy-policy.md` first (keep copies in sync). URL then
    `https://alexyorke.github.io/youtube-subscriptions-exporter/privacy-policy.html`
    (confirm exact path after Pages builds). Never publish from repo root —
    that would expose the whole tree including `preview-mockup/`.
  - **Option B (fast fallback) — GitHub blob URL:**
    `https://github.com/alexyorke/youtube-subscriptions-exporter/blob/main/privacy-policy.md`
    Public, stable, renders as Markdown; commonly accepted by Chrome/Edge/AMO.
    Avoid `raw.githubusercontent.com` — plain text, no rendered page.
- [ ] Record the chosen URL as `PRIVACY_URL` — it is pasted in §1.4, §2.3, §3.

### 0.2 Version decision

- [ ] Check both dashboards: if a **2.2.0 draft already exists** in either
      store (drafts there cannot be re-uploaded with the same version once
      reviewed/published), bump to **2.3.0** before rebuilding. Edit exactly:
  - `package.json` line 4 — `"version": "2.2.0"` → `"2.3.0"`
  - `package-lock.json` lines 3 and 9 — same change (or run
    `npm install --package-lock-only` after editing `package.json`)
  - `manifest.json` line 3 — `"version": "2.2.0"` → `"2.3.0"`
- [ ] If no 2.2.0 draft exists anywhere, stay on 2.2.0. (Either way the two
      stores must carry the same version number.)

### 0.3 Rebuild fresh zip (+ optional .crx) — always, from current `main`

```powershell
npm ci
npm run build            # outputs build/
```

- [ ] Zip the **contents** of `build/` (manifest at zip root, not a wrapping
      folder), e.g. in PowerShell:
      `Compress-Archive -Path build\* -DestinationPath dist\youtube-subscriptions-exporter-<VERSION>.zip -Force`
- [ ] Verify the zip: open it and confirm `manifest.json` is at top level and
      shows the intended version; entries include `index.html`,
      `exporter.js`, `rules.json`, `assets/…`, `_locales/…` (55 locales).
- [ ] Optional `.crx` (self-hosting only — stores take the zip, not the
      `.crx`): `chrome://extensions` → Developer mode → Pack extension →
      select `build/` → key file `dist/youtube-subscriptions-exporter.pem`.
      Keep the `.pem` safe; losing it breaks update continuity for that
      `.crx`. Never upload the `.pem`.
- [ ] Smoke-test the rebuilt package (load unpacked from `build/`, or the
      zip): sign in to youtube.com, open popup, pick Text format, click
      Copy — expect progress then "Copied N subscriptions…"/a downloaded
      file, where N is your channel count (not a magic number). Also confirm
      signed-out shows the "Not signed in" notice.

## 1. Chrome Web Store

Developer account: one-time **$5 registration fee** at
`chrome.google.com/webstore/developer/dashboard` (pay once, keep receipt).

- [ ] **New item** → upload the fresh zip from §0.3 → dashboard stays in
      draft until you submit for review.
- [ ] **Store listing tab** — paste from `docs/STORE-LISTING.md` §1:
  - [ ] Name → §1 "Name" (`Subs Exporter for YouTube (Unofficial)`)
  - [ ] Summary → §1 "Summary / short description"
  - [ ] Detailed description → §1 "Detailed description" (keep the
        unofficial/not-affiliated disclaimer in the opening lines)
  - [ ] Category → **Productivity** (§1 "Category suggestion")
  - [ ] Homepage URL → `https://github.com/alexyorke/youtube-subscriptions-exporter`
  - [ ] Support URL → same repo (`/issues` if a support page is wanted)
  - [ ] Language → English (default); add other listing languages later
        (§4 of STORE-LISTING — UI is localised, listings are not yet)
- [ ] **Graphic assets tab** — exact files (sizes measured; dashboard
      rejects wrong sizes):
  - [ ] Store icon 128×128 → `preview-mockup/store-assets/icon-128.png`
        (never `public/icon.png`, 720×720)
  - [ ] Screenshot 1 → `docs/screenshots/popup.png` (1280×800)
  - [ ] Screenshot 2 → `docs/screenshots/popup-running.png` (1280×800)
  - [ ] Screenshot 3 → `docs/screenshots/popup-done.png` (1280×800)
  - [ ] Screenshot 4 → `docs/screenshots/popup-formats.png` (1280×800 —
        current file passes; old 1280×1520 FAIL note in STORE-LISTING §0 is
        stale. Fallback: `preview-mockup/store-assets/screenshot-formats-1280x800.png`)
  - [ ] Small promo tile 440×280 → `docs/screenshots/small-promo-tile.png`
  - [ ] Marquee promo tile 1400×560 (optional) →
        `docs/screenshots/edge-large-promo-tile-1400x560.png`
  - [ ] Large promo tile 920×680 (optional) →
        `preview-mockup/store-assets/large-promo-tile-920x680.png`
- [ ] **Privacy tab:**
  - [ ] Privacy policy URL → paste `PRIVACY_URL` from §0.1; re-open it once
        from the dashboard field to confirm it loads
  - [ ] Single-purpose statement → STORE-LISTING §1 "Single-purpose statement"
  - [ ] Permission justifications → STORE-LISTING §1, one box each:
        `cookies`, `clipboardWrite`, `storage`, `declarativeNetRequest`,
        `scripting`, `tabs`, host `https://*.youtube.com/*`
  - [ ] Remote code → "No remote code" text (STORE-LISTING §1) — all code is
        packaged; only YouTube data is fetched
  - [ ] User-data disclosure → STORE-LISTING §1 suggested answers (confirm
        wording against the live dashboard; tick only what is true: auth
        info handled locally, nothing collected/sold/shared by developer)
  - [ ] Data-usage certifications → tick only statements true of this
        extension (no sale, no ads/analytics use, no transfer to developer)
- [ ] **Testing instructions** (reviewer field — paste from STORE-LISTING
      §1/§2 wording, adapted): sign in to youtube.com with your own Google
      account (no credentials supplied — extension has no account), click
      the toolbar icon, choose a format (e.g. Text), click Copy, wait for
      the progress bar (a temporary background youtube.com/feed/channels tab
      may open and close itself), then confirm the clipboard/download holds
      the full subscription list (title + URL per channel).
- [ ] **Distribution/pricing:** Free; visibility Public when ready.
- [ ] Submit for review; note the submission date in §4's log.

## 2. Edge Add-ons (Partner Center)

Account: Partner Center developer registration at
`partner.microsoft.com/dashboard` (Edge extensions; confirm any fee in the
dashboard — historically free for individuals). Reuse the §0.3 zip.

- [ ] Create submission → upload the fresh zip (manifest at root).
- [ ] **Availability:** Visibility Public (or Hidden while testing);
      Markets = all (leave default).
- [ ] **Properties:** Category **Productivity**; Website = repo URL;
      Support contact = GitHub Issues URL; leave "Mature content" unchecked.
- [ ] **Privacy page** (paste from `preview-mockup/edge-store/EDGE-SUBMISSION.md`):
  - [ ] Single Purpose Description → EDGE-SUBMISSION §Privacy page text
  - [ ] Permission justifications → EDGE-SUBMISSION §"Permission
        justifications" (shorter variants of the §1 Chrome texts)
  - [ ] Remote code? → **No** (all JS ships in the package)
  - [ ] Data usage → tick authentication info + personal content as
        *accessed*; certify only true statements (matches hosted policy)
  - [ ] Privacy Policy URL → `PRIVACY_URL` (§0.1)
- [ ] **Store listings — the 55-locale issue:** Partner Center auto-creates
      one listing row per `_locales/` language (55) and requires a
      Description (250–10,000 chars) + logo per row; name/short description
      auto-fill read-only from the manifest. Options:
  - [ ] **Recommended for v1: paste the English description into all 55 rows**
        (STORE-LISTING §1 detailed description, or shorter EDGE-SUBMISSION
        §"Listing copy" draft — check ≥250 chars). Upload logo/screenshots/
        tiles once to English, then **Duplicate** to all rows (~15 min).
        Preserves shipped runtime i18n; no Edge-only package divergence.
        Trade-off: untranslated text under non-English rows — if
        certification pushes back, use the next option.
  - [ ] Alternative: trim `_locales/` to maintained languages for the Edge
        package only. Fewer rows, but Edge users lose runtime translations
        outside the kept set and you maintain a diverging Edge build.
  - [ ] Per-row uploads (either option): logo →
        `preview-mockup/store-assets/icon-128.png` (128×128 passes the
        minimum; recommended 300×300 export of `public/icon.png` is a
        nice-to-have); screenshots (max 6) → the four §1 files in order
        `popup.png`, `popup-formats.png`, `popup-running.png`,
        `popup-done.png`; small tile →
        `docs/screenshots/small-promo-tile.png`;
        **large tile 1400×560 → `docs/screenshots/edge-large-promo-tile-1400x560.png`**
        (this file now exists — the 920×680 tile in EDGE-SUBMISSION is the
        wrong size for Edge, do not upload it there);
        search terms → EDGE-SUBMISSION §Store listings list; video URL blank.
  - [ ] Avoid referencing other browsers in the Edge description.
- [ ] **Submit page — Notes for certification:** paste EDGE-SUBMISSION
      §"Certification notes" verbatim, replacing the
      `<PASTE HOSTED POLICY URL HERE>` placeholder with `PRIVACY_URL`
      (never submit the placeholder literally).
- [ ] Submit; note the date in §4's log.

## 3. Firefox AMO (later/optional — do after Chrome/Edge)

Source submission lives in `preview-mockup/amo/`: `subs-exporter-firefox-source.zip`
plus `BUILD-FIREFOX.md` (reviewer build steps) and `REPORT.md` (evidence).

- [ ] **Gecko ID — confirm before first signing (immutable):** root
      `manifest.json` lines 42–53 already carry
      `"id": "subs-exporter-for-youtube@alexyorke.github.io"`. Confirm you
      own/control that identifier (or change it to an email/GUID you own)
      *now* — AMO signing makes it permanent; it anchors storage identity
      and updates and cannot be changed after first submission.
- [ ] **Data-collection declaration — already in manifest:** lines 46–48
      declare `required: ["authenticationInfo", "websiteContent"]`
      (plus `strict_min_version 140.0` / Android 142.0) — the reviewer-safe
      declaration from `preview-mockup/amo/REPORT.md` §1; keep it, do not
      switch to `none` without accepting rejection risk.
- [ ] **Freshness check:** the bundled source zip predates the gecko block
      landing in root `manifest.json`. Before uploading, confirm the zip's
      `manifest.json` + `manifest-firefox.patch` still produce the current
      manifest when `BUILD-FIREFOX.md` steps are followed
      (`git apply` the patch, `npm ci`, `npm run build`); if the patch no
      longer applies cleanly (block already present), regenerate the source
      zip from the current tree instead of fighting the patch.
- [ ] Upload at `addons.mozilla.org` → Developer Hub: signed `.xpi` =
      contents of the patched `build/` ("On this computer"/self-distribution
      first if you want to smoke-test) **and** source zip above (required —
      Vite bundle). Listing: reuse §1 copy/assets; Privacy URL = `PRIVACY_URL`.
- [ ] Reviewer notes: paste the ready-made note in `preview-mockup/amo/REPORT.md`
      §1 ("With the user's consent… sends it only to youtube.com/youtubei…")
      and point reviewers to `BUILD-FIREFOX.md` inside the source zip.
- [ ] Owner smoke list on the signed build (REPORT.md §3): install prompt
      shows host+data permissions; export with and without an open
      youtube.com tab; signed-out message; revoke youtube.com access;
      one clipboard + one download format complete.

## 4. Post-submission

Submission log (fill in as you go):

| Store | Date submitted | Version | Status / reviewer message |
|---|---|---|---|
| Chrome | | | |
| Edge | | | |
| AMO (optional) | | | |

- [ ] **Timelines (from source docs):** Chrome — typically hours to a few
      days, allow longer first time; Edge — up to **7 business days**
      (EDGE-SUBMISSION §Submit page); AMO — days–weeks. Watch the dashboard
      submission page and account email for status/reviewer questions.
- [ ] **If rejected:** read the reviewer note verbatim, fix exactly that,
      reply in the dashboard thread, and bump version (below) if asked to
      re-upload. Common first-review asks for this extension: justify
      `cookies`/`scripting`, prove no remote code, confirm the privacy URL
      matches the manifest permissions.
- [ ] **Rollback reality:** stores do not offer "roll back to previous
      version" once a version is published (you can unpublish/halt, but
      users stay on the bad version). The fix path is always forward:
  1. Bump version above the published one (e.g. 2.2.0 → 2.2.1): edit
     `package.json` line 4, `package-lock.json` lines 3+9, `manifest.json`
     line 3 (as in §0.2).
  2. Re-run §0.3 (`npm ci && npm run build`, re-zip `build/` contents).
  3. Upload as a new version in the same dashboard item; add a short
     "what changed" note for reviewers.
- [ ] **Keep in sync:** if listing copy, permissions, or the privacy policy
      change, update all live listings (Chrome + Edge + AMO) and re-host
      the policy at the same `PRIVACY_URL` — reviewers diff the policy
      against the manifest.
