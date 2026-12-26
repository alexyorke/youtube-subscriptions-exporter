# Popup E2E harness

Headless-browser test of the **built** extension popup (`build/`) using
`puppeteer-core` only — no browser is downloaded by this package. Adapted from
the manual spike in `preview-mockup/e2e-popup/REPORT.md` (which proved:
signed-out state, `DOM.setFileInputFiles` import, filter, OPML download
capture in Edge), hardened into a single self-contained run: fresh temp
profile, temp download dir, generated CSV fixture, repeat-download step,
progress lines, and cleanup.

## Prerequisites

- Node `>=20.19` (matches the repo-root `engines`).
- Install root dependencies (including `fflate` for ZIP fixtures) and build the extension first.

  ```sh
  npm ci
  npm run build        # from the repo root; produces build/manifest.json + build/index.html
  ```

- A Chromium-family browser binary that still honours `--load-extension`:
  **Microsoft Edge** or **Chrome for Testing** (the automation build Puppeteer
  downloads). **Branded Google Chrome ≥137 removed `--load-extension`**
  (upstream, for security) and will fail extension discovery — verified
  locally against Chrome 159 (no `Secure Preferences` entry is ever created);
  Chrome for Testing 159 and Edge 159 both pass. See
  [Browser resolution](#browser-resolution). Nothing is downloaded for you.

## Run locally

```sh
cd tools/verification/e2e
npm install            # first time only (creates node_modules + package-lock.json); npm ci afterwards
npm test               # equivalent: node popup-e2e.mjs
# or, with an explicit browser:
CHROME_BIN="C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" npm test
```

Exit codes: `0` all 16 checks pass · `1` an assertion or blocker failed ·
`2` preflight failure (missing `build/` or no browser binary found).

Output is timestamped progress per step, e.g.
`2026-12-24 09:12:03 | 7/19 (36.8%) | 0.52/s | elapsed 0m13s | ETA 0m23s (09:12:26) | failed 0 | …`,
plus a `PASS`/`FAIL` recap at the end.

### What it asserts

1. Heading is “Export subscriptions”.
2. Format `<select>` has exactly 16 options.
3. On a **fresh, zero-cookie** profile (the signed-out regression): Copy is
   `aria-disabled="true"`.
4. Signed-out status text (“Not signed in to YouTube…”).
5. Importing a generated 3-channel CSV via CDP `DOM.setFileInputFiles`
   shows “Imported 3 channels”.
6. Typing `Beta` in `#filter` narrows the count to “1 of 3 shown”.
7. Selecting OPML turns the button into Download.
8. Clicking Download captures a `.opml` file in the temp download dir.
9. The OPML contains only the filtered channel (`Beta, The Gardener`, 1 RSS outline).
10. The OPML excludes the non-matching channels.
11. Status confirms the save (“Saved 1 subscription to …”).
12. A second Download click produces another file and reports only its filename and count.
13. All 14 file formats have the expected names and contents. Both clipboard
    formats write the expected text to a test double. Eight downloaded files
    round-trip through the file picker. The 1,201-channel case verifies that
    the OPML and CSV warnings appear and all rows are still delivered.
14. Reloading clears the current list. ZIP imports, failed imports, empty
    filters, denied clipboard writes and handle-only lists exercise recovery.
15. A synthetic YouTube tab serves intercepted responses to the injected
    exporter. Tests cover progress, cancellation during the last request,
    retry, deduplication, reuse, and a short response on the direct fallback.
    With GitHub active and YouTube in the background, both Copy and Download
    must show guidance within three seconds and leave the clipboard untouched.
    Regional domains, short links and privacy-enhanced embeds also show guidance.
    Music and Studio still use a temporary feed tab that closes after export.
    Browser requests for these hosts are intercepted. The full historical
    domain list is exercised locally in `tests/domains.unit.test.ts`.
    The test checks the active page from the browser harness and verifies
    that the fallback rule matches only the two intended extension requests.
    This uses a simulated sign-in flag in the temporary profile. Real-account
    verification is separate in `tests/live.integration.test.ts`.
16. Zero console errors and zero page errors on the popup page
    (favicon 404s are ignored).

### Cleanup

The harness creates a temp root under the OS temp dir
(`os.tmpdir()/popup-e2e-XXXXXX/`, containing `profile/`, `downloads/`, the
fixture CSV, and a `failure.png` screenshot on error) and launches the browser
with `--load-extension=<abs repo>/build` and that fresh profile. It always
removes the temp root when done — **except** on failure with
`KEEP_PROFILE=1`, where the path is printed and kept for inspection:

```sh
KEEP_PROFILE=1 npm test   # on failure: keeps profile/downloads/screenshot, prints the path
```

## Browser resolution

First existing file wins, in this order:

1. `CHROME_BIN` environment variable.
2. `PUPPETEER_EXECUTABLE_PATH` environment variable.
3. OS common paths:
   - **Windows:** `%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe`,
     `%ProgramFiles%\Microsoft\Edge\Application\msedge.exe`,
     `%LOCALAPPDATA%\Microsoft\Edge\Application\msedge.exe`,
     `%ProgramFiles%\Google\Chrome\Application\chrome.exe`,
     `%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe`,
     `%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe`,
     `%LOCALAPPDATA%\Chromium\Application\chrome.exe`.
   - **macOS:** `/Applications/Microsoft Edge.app/…`, `/Applications/Google Chrome.app/…`,
     `/Applications/Chromium.app/…` (and `~/Applications/` equivalents).
   - **Linux:** `/usr/bin/microsoft-edge(-stable)`, `/usr/bin/google-chrome(-stable)`,
     `/usr/bin/chromium(-browser)`, `/snap/bin/chromium`.
4. Puppeteer browser cache search (`$PUPPETEER_CACHE_DIR`, else
   `~/.cache/puppeteer`, else `~/AppData/Local/puppeteer`) for a
   `chrome`/`msedge`/`chromium` executable.
5. `puppeteer-core`'s `executablePath()` if it exists on disk.

If none is found the run exits `2` and lists everything it tried. On Linux, or
when `CI=true`, the harness also passes `--no-sandbox --disable-setuid-sandbox
--disable-dev-shm-usage` (required for root containers / GitHub runners).

Extension-ID discovery: the MV3 popup has no background entry, so there is no
extension target to attach to. The harness polls the fresh profile's
`Default/Secure Preferences` for the entry whose `path` resolves to `build/`,
falling back to probe-navigating each candidate id (best match first) on a
throwaway page. Note: launching via `puppeteer.launch` must pass
`ignoreDefaultArgs: ['--disable-extensions']`, otherwise Puppeteer's default
flags suppress `--load-extension` and no extension entry ever appears.

## CI job contract

The CI job must provide **all** of the following:

1. The repo checked out, Node `>=20.19` (e.g. `actions/setup-node` with 22).
2. A built extension: `npm ci && npm run build` at the repo root.
3. A browser binary that honours `--load-extension`, supplied via
   **`CHROME_BIN`** pointing at an executable file. Exactly two supported
   sources (both install **Chrome for Testing**, not branded Chrome):
   - `browser-actions/setup-chrome@v2` (recommended; installs Chrome for
     Testing by default): export its `chrome-path` output as `CHROME_BIN`
     (snippet below).
   - Or a puppeteer Chrome download, e.g.
     `npx @puppeteer/browsers install chrome@stable --path "$HOME/.cache/puppeteer"` —
     then export `CHROME_BIN` from the printed executable path (resolution
     step 4 would also find it in the cache unexported, but exporting is
     explicit and preferred).
   Do **not** point `CHROME_BIN` at branded Google Chrome ≥137: those builds
   removed `--load-extension` (verified locally: Chrome 159 never registers
   the extension and the harness exits 1 at discovery). Microsoft Edge also
   honours the flag, if a job provisions Edge instead.
4. `npm ci` (or `npm install`) in `tools/verification/e2e/` — this installs
   `puppeteer-core` only; it does **not** download a browser.
5. `CI=true` in the environment (so `--no-sandbox` etc. are added on Linux).

Minimal workflow fragment:

```yaml
- uses: actions/checkout@v4
- uses: actions/setup-node@v4
  with: { node-version: 22 }
- uses: browser-actions/setup-chrome@v2 # installs Chrome for Testing by default (honours --load-extension)
  id: chrome
- run: npm ci && npm run build
- name: Popup E2E
  env:
    CI: "true"
    CHROME_BIN: ${{ steps.chrome.outputs.chrome-path }}
  run: |
    npm ci --prefix tools/verification/e2e
    node tools/verification/e2e/popup-e2e.mjs
```

Notes: `CHROME_BIN` must be a file path that exists at run time; the harness
fails fast (`exit 2`) rather than downloading anything if it is missing. No
display/X server is needed — the browser runs headless.
