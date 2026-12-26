# Rebuild the marketing kit

Use the [language index](../../docs/marketing/README.md) to browse existing assets and the [store guide](../../docs/STORE-LISTING.md) to match them to dashboard fields.

## Capture all locales

Run from the repository root with Node.js 20.19 or later, Chrome or Edge, FFmpeg on PATH and fonts for all target scripts. Set `CHROME_BIN` to the browser executable on your machine.

```powershell
npm ci
npm ci --prefix tools/verification/e2e
$env:CHROME_BIN = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
npm run marketing
```

This builds the production popup, captures each locale and writes the kit to `docs/marketing/` and `dist/marketing-<version>.zip`. It also refreshes the images used by the project README in `docs/screenshots/` and `docs/social-preview.png`. The marketing archive is separate from the installable extension. No command publishes anything.

## Update selected locales

Edit [copy.psv](copy.psv) for headlines, instructions, search terms and the explanations of local storage and version numbers. Use one UTF-8 line per locale, pipes between columns and commas between keywords. Regional English locales inherit the English row. Names, summaries, disclaimers, format labels and other popup strings come from [the extension translations](../../public/_locales/). The version numbers come from [format-options.json](../../src/format-options.json). Edit the sources first so regeneration preserves changes.

```powershell
npm run build
node tools/marketing/generate.mjs en ar ja
npm run marketing:check
```

Include `en` to refresh the shared text-free tiles. If English marketing copy changes, include `en_AU en_GB en_US` as well. Rebuild all locales after changing shared artwork or popup behavior.

For changes limited to the first screenshot, run `node tools/marketing/generate.mjs --overview-only` after building, then `npm run marketing:check`. This uses the existing four other screenshots to refresh each demo. The numbered list comes directly from the localized popup menu. Capture checks all 16 labels against the store description and verifies that every row fits alongside the popup.

## Review

The capture opens the built popup inside [stage.html](stage.html). The [fixture](fixture.js) supplies 100 fictional channels, a prior export and a sample CSV. The browser intercepts page requests locally. No signed-in account or real subscriptions are needed. The five scenes show CSV export, format selection, progress, the change summary and filtering after import. For the second scene only, the native select expands into a listbox so the browser can capture all 16 options.

The renderer checks layout and popup state. `npm run marketing:check` checks existing files, refreshes the index and CSV, and repackages the ZIP without launching a browser. Review the artwork for missing glyphs and ask fluent speakers to review each translation before submitting.
