## Summary

<!-- What changed and why. Link the issue it addresses, if any. -->

## Affected formats / clients

<!-- List every export format, import path, or downstream client touched
(stdout filenames, clipboard formats, OPML/CSV/JSON shapes). Write "none"
if this is popup/packaging only. -->

## Verification checklist

- [ ] `npm ci` succeeds from a clean install (Node >= 20.19; check `engines` in `package.json`)
- [ ] `npm run build` passes (typecheck + popup build + exporter bundle)
- [ ] `npm test` passes
- [ ] Affected formats re-verified against fresh fixtures: regenerated with
      `node tools/verification/core/generate-fixtures.mjs` and the outputs
      parsed/round-tripped (or, for parser/downstream-affecting changes, noted
      for the weekly `verify-clients.yml` run) — list what you actually ran below
- [ ] New/changed user-visible strings added to `public/_locales/en/messages.json`
      **and** all 55 locales under `public/_locales/` (or explicitly marked
      English-only with the fallback called out below)
- [ ] Screenshots in `docs/screenshots/` updated if the popup UI changed (or N/A)
- [ ] Verified the normal build contains no debug artifacts: no `debug-sw.js`,
      and `build/manifest.json` has no debug service worker, no `alarms`
      permission, and no `http://127.0.0.1:17379/*` host permission
      (i.e. built with `npm run build`, not `npm run build:debug`)
- [ ] No cookies, tokens, personal subscription lists, `cookies.txt`, or debug
      logs (`dist/debug-log.txt`) committed
- [ ] README / docs updated if behaviour, formats, filenames, or permissions changed (or N/A)

## Test notes

<!-- Commands run and their results. Paste failures honestly — a noted gap is
fine, a silent skip is not. -->

## Screenshots (UI changes only)

<!-- Before/after popup screenshots, or "N/A". -->
