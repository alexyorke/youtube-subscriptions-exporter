// Popup E2E (CI-ready): built extension popup in headless Chromium/Edge via puppeteer-core.
// Fresh temp profile, --load-extension=<repo>/build. Adapted from preview-mockup/e2e-popup/run-e2e.mjs
// (manual Edg spawn + puppeteer.connect) to puppeteer.launch + temp dirs + snapshot-diff step.
// Exit: 0 pass, 1 assertion/blocker failure, 2 preflight (missing build/ or browser binary).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { checkFormats, checkRecovery, checkFeed } from './workflows.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..', '..');
const BUILD_DIR = path.join(REPO, 'build');
const FILTER_QUERY = 'Beta'; // matches only "Beta, The Gardener" (comma-quoted CSV title)
const FILTER_COUNT_TEXT = '1 of 3 shown';
const DIFF_RE = /No changes since the last export\.|Since last export: \+\d+ added, [−-]\d+ removed\./;
const TOTAL = 19; // launch, discovery, 16 checks, cleanup
const CHROME_EXE_NAMES = new Set(['chrome.exe', 'chrome', 'msedge.exe', 'msedge', 'chromium', 'chromium.exe']);

const T0 = Date.now();
const STARTED_AT = new Date().toISOString();
let step = 0;
let fails = 0;
let blocker = null;
let exitCode = 0;
let cleanupProged = false;
const assertions = [];

const fmtDur = (s) => `${Math.floor(s / 60)}m${String(Math.floor(s % 60)).padStart(2, '0')}s`;
const stamp = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ` +
  `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;

function prog(label) {
  step++;
  const el = (Date.now() - T0) / 1000;
  const rate = el > 0 ? step / el : 0;
  const etaS = rate > 0 ? Math.max(0, (TOTAL - step) / rate) : 0;
  const etaAt = new Date(Date.now() + etaS * 1000);
  const etaClock = `${String(etaAt.getHours()).padStart(2, '0')}:${String(etaAt.getMinutes()).padStart(2, '0')}:${String(etaAt.getSeconds()).padStart(2, '0')}`;
  console.log(
    `${stamp()} | ${step}/${TOTAL} (${((step / TOTAL) * 100).toFixed(1)}%) | ${rate.toFixed(2)}/s | elapsed ${fmtDur(el)} | ETA ${fmtDur(etaS)} (${etaClock}) | failed ${fails} | ${label}`,
  );
}
// Heartbeat while waiting inside one step (does not advance the step counter).
function beat(label) {
  const el = (Date.now() - T0) / 1000;
  console.log(`${stamp()} | ${step}/${TOTAL} | elapsed ${fmtDur(el)} | failed ${fails} | waiting: ${label}`);
}
function record(id, pass, detail) {
  assertions.push({ id, pass: !!pass, detail: String(detail ?? '') });
  if (!pass) fails++;
  prog(`[${pass ? 'PASS' : 'FAIL'}] ${id}: ${detail}`);
  return !!pass;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
class PreflightError extends Error {}

// ---------- browser binary resolution ----------
// Order: CHROME_BIN > PUPPETEER_EXECUTABLE_PATH > OS common Edge/Chrome/Chromium paths >
// puppeteer cache (~/.cache/puppeteer) > puppeteer-core executablePath().
function commonPaths() {
  if (process.platform === 'win32') {
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    const la = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return [
      path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(la, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(la, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(la, 'Chromium', 'Application', 'chrome.exe'),
    ];
  }
  if (process.platform === 'darwin') {
    return [
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      path.join(os.homedir(), 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
      path.join(os.homedir(), 'Applications/Chromium.app/Contents/MacOS/Chromium'),
    ];
  }
  return [
    '/usr/bin/microsoft-edge',
    '/usr/bin/microsoft-edge-stable',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
  ];
}
function puppeteerCacheExe() {
  const roots = [
    process.env.PUPPETEER_CACHE_DIR,
    path.join(os.homedir(), '.cache', 'puppeteer'),
    path.join(os.homedir(), 'AppData', 'Local', 'puppeteer'),
  ].filter(Boolean);
  const found = [];
  const walk = (dir, depth) => {
    if (depth > 6 || found.length > 20) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (CHROME_EXE_NAMES.has(e.name) && /chrome|chromium|edge/i.test(p)) found.push(p);
    }
  };
  for (const r of roots) walk(r, 0);
  found.sort((a, b) => a.length - b.length);
  return found[0] || null;
}
function resolveBrowser() {
  const tried = [];
  const consider = (p, via) => {
    if (!p) return null;
    tried.push(`${via}: ${p}`);
    try { if (fs.existsSync(p) && fs.statSync(p).isFile()) return { exe: p, via }; } catch { /* keep looking */ }
    return null;
  };
  let hit = consider(process.env.CHROME_BIN, 'CHROME_BIN');
  if (hit) return hit;
  hit = consider(process.env.PUPPETEER_EXECUTABLE_PATH, 'PUPPETEER_EXECUTABLE_PATH');
  if (hit) return hit;
  for (const p of commonPaths()) { hit = consider(p, 'common path'); if (hit) return hit; }
  hit = consider(puppeteerCacheExe(), 'puppeteer cache search');
  if (hit) return hit;
  try { hit = consider(puppeteer.executablePath(), 'puppeteer-core executablePath()'); if (hit) return hit; } catch { /* optional */ }
  throw new PreflightError(`no Chromium/Edge binary found. Searched:\n  ${tried.join('\n  ')}\nSet CHROME_BIN to a Chrome/Edge/Chromium executable (see README.md).`);
}

// ---------- extension ID discovery ----------
// MV3 with no background entry => no extension target to find. Primary: Secure Preferences
// entry whose path resolves to BUILD_DIR. Fallback: every Secure Preferences id,
// best-scored first, verified by probe-navigating a throwaway page.
function readSecurePrefs(profileDir) {
  // Newer Chrome moved extension state from "Secure Preferences" to
  // "Preferences" (extensions.settings) — read both and merge, secure first.
  const merged = {};
  for (const name of ['Preferences', 'Secure Preferences']) {
    const prefsPath = path.join(profileDir, 'Default', name);
    try {
      if (!fs.existsSync(prefsPath)) continue;
      const settings = JSON.parse(fs.readFileSync(prefsPath, 'utf8'))?.extensions?.settings || {};
      for (const [id, s] of Object.entries(settings)) merged[id] = s;
    } catch { /* partially written; caller polls again */ }
  }
  return merged;
}
function scorePrefsEntries(settings, manifestVersion) {
  const norm = (p) => {
    if (!p) return '';
    const r = path.resolve(p).replace(/\//g, path.sep);
    return process.platform === 'win32' ? r.toLowerCase() : r;
  };
  const buildKey = norm(BUILD_DIR);
  return Object.entries(settings)
    .filter(([id]) => /^[a-p]{32}$/.test(id))
    .map(([id, s]) => {
      let score = 0;
      if (norm(s?.path) === buildKey) score = 100;
      else if (s?.path && path.basename(norm(s.path)) === 'build' && s?.version === manifestVersion) score = 80;
      else if (s?.version === manifestVersion) score = 40;
      return { id, score, via: `Secure Preferences (score ${score}, path=${s?.path ?? '?'})` };
    })
    .sort((a, b) => b.score - a.score);
}
async function discoverPopupPage(browser, profileDir, manifestVersion) {
  // Poll Secure Preferences up to 20s for a path-matched entry (no probing in the common case).
  let settings = {};
  let scored = [];
  const deadline = Date.now() + 20000;
  let lastBeat = Date.now();
  while (Date.now() < deadline) {
    settings = readSecurePrefs(profileDir);
    scored = scorePrefsEntries(settings, manifestVersion);
    if (scored.length && scored[0].score >= 80) break;
    if (Date.now() - lastBeat > 5000) { beat('extension entry in Secure Preferences'); lastBeat = Date.now(); }
    await sleep(500);
  }
  const candidates = [];
  const push = (c) => { if (c?.id && !candidates.some((x) => x.id === c.id)) candidates.push(c); };
  for (const c of scored) push(c); // best score first (path-exact = 100)
  for (const id of Object.keys(settings)) if (/^[a-p]{32}$/.test(id)) push({ id, via: 'Secure Preferences (any entry)' });
  if (!candidates.length) throw new Error('no extension ID candidates from Secure Preferences');
  console.log(`extension candidates: ${candidates.map((c) => `${c.id} (${c.via})`).join(' | ')}`);
  for (const cand of candidates) {
    const probe = await browser.newPage();
    try {
      await probe.goto(`chrome-extension://${cand.id}/index.html`, { waitUntil: 'domcontentloaded', timeout: 10000 });
      await probe.waitForSelector('h1', { timeout: 5000 });
      return { page: probe, id: cand.id, via: cand.via };
    } catch {
      await probe.close().catch(() => {});
    }
  }
  throw new Error(`no candidate extension popup loaded (tried ${candidates.length} ids)`);
}

// ---------- download helpers ----------
function dirSnapshot(dir) {
  const m = new Map();
  try {
    for (const f of fs.readdirSync(dir)) {
      try { m.set(f, fs.statSync(path.join(dir, f)).mtimeMs); } catch { /* racing write */ }
    }
  } catch { /* dir not yet created */ }
  return m;
}
const hasCrdownload = (dir) => {
  try { return fs.readdirSync(dir).some((f) => f.endsWith('.crdownload')); } catch { return false; }
};
async function waitForDownload(dir, before, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  let lastBeat = Date.now();
  while (Date.now() < deadline) {
    if (!hasCrdownload(dir)) {
      try {
        for (const f of fs.readdirSync(dir).filter((x) => x.toLowerCase().endsWith('.opml'))) {
          const p = path.join(dir, f);
          const st = fs.statSync(p);
          if (st.size > 0 && (!before.has(f) || before.get(f) !== st.mtimeMs)) return p;
        }
      } catch { /* dir being created */ }
    }
    if (Date.now() - lastBeat > 5000) { beat(label); lastBeat = Date.now(); }
    await sleep(500);
  }
  return null;
}

// ---------- main ----------
let browser = null;
let page = null;
let tempRoot = null;
const consoleErrors = [];
const pageErrors = [];
let EXT_ID = null;

try {
  console.log(`popup-e2e start ${STARTED_AT} | node=${process.version} | platform=${process.platform}`);
  console.log(`work: ${TOTAL} steps | build=${BUILD_DIR}`);

  // Preflight: built extension must exist (run `npm run build` at repo root first).
  const manifestPath = path.join(BUILD_DIR, 'manifest.json');
  if (!fs.existsSync(manifestPath) || !fs.existsSync(path.join(BUILD_DIR, 'index.html'))) {
    throw new PreflightError(`built extension not found at ${BUILD_DIR} (need manifest.json + index.html) — run \`npm run build\` at the repo root first`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const { exe: browserExe, via: browserVia } = resolveBrowser();

  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'popup-e2e-'));
  const profileDir = path.join(tempRoot, 'profile');
  const downloadsDir = path.join(tempRoot, 'downloads');
  const csvPath = path.join(tempRoot, 'subscriptions.csv');
  fs.mkdirSync(profileDir, { recursive: true });
  fs.mkdirSync(downloadsDir, { recursive: true });
  fs.writeFileSync(csvPath, [
    'Channel ID,Channel URL,Channel title',
    'UCabcdefghijklmnopqrstuv,https://www.youtube.com/@AlphaCooking,Alpha Cooking Channel',
    'UCABCDEFGHIJKLMNOPQRSTUV,https://www.youtube.com/@BetaGardener,"Beta, The Gardener"',
    'UC0123456789abcdefghijkl,https://www.youtube.com/@GammaTech,Gamma Tech Reviews',
    '',
  ].join('\n'));
  console.log(`browser: ${browserExe} (via ${browserVia})`);
  console.log(`temp root: ${tempRoot} | profile=${profileDir} | downloads=${downloadsDir} | fixture=${csvPath}`);

  // ---- step 1: launch ----
  prog(`launching headless browser (${path.basename(browserExe)}) with --load-extension=${BUILD_DIR}, fresh profile`);
  const launchArgs = [
    '--no-first-run',
    '--disable-first-run',
    '--disable-default-apps',
    '--window-size=480,900',
    `--load-extension=${BUILD_DIR}`,
    // Chrome >=137 headless: --load-extension alone may not register the
    // extension; the except-flag pairing is the documented requirement.
    `--disable-extensions-except=${BUILD_DIR}`,
    `--download-default-directory=${downloadsDir}`,
  ];
  if (process.platform === 'linux' || process.env.CI === 'true') {
    launchArgs.push('--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage');
  }
  browser = await puppeteer.launch({
    executablePath: browserExe,
    headless: true,
    // Puppeteer's default args include --disable-extensions, which suppresses --load-extension.
    ignoreDefaultArgs: ['--disable-extensions'],
    userDataDir: profileDir,
    args: launchArgs,
    defaultViewport: { width: 440, height: 800 },
    protocolTimeout: 120000,
  });

  // ---- step 2: open popup ----
  prog('discovering extension ID and opening popup page');
  const discovered = await discoverPopupPage(browser, profileDir, manifest.version);
  EXT_ID = discovered.id;
  page = discovered.page;
  console.log(`extension id=${EXT_ID} via ${discovered.via}`);
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    let locUrl = '';
    try { locUrl = m.location()?.url || ''; } catch { /* no location */ }
    consoleErrors.push({ text: m.text(), url: locUrl });
  });
  page.on('pageerror', (e) => pageErrors.push(String(e?.stack || e)));
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 15000 });
  await page.waitForSelector('h1', { timeout: 10000 });
  console.log(`popup loaded: chrome-extension://${EXT_ID}/index.html title=${JSON.stringify(await page.title())}`);

  // ---- steps 3-6: signed-out state on a zero-cookie profile (regression) ----
  await page.waitForFunction(
    () => /not signed in/i.test(document.querySelector('#status')?.textContent || ''),
    { timeout: 10000, polling: 250 },
  ).catch(() => console.log('  (not-signed-in status not shown within 10s — recording as-is)'));
  await sleep(300);
  const heading = await page.$eval('h1', (el) => el.textContent.trim());
  record('heading renders ("Export subscriptions")', heading === 'Export subscriptions', JSON.stringify(heading));

  const expected = JSON.parse(fs.readFileSync(path.join(REPO, 'src/format-options.json'), 'utf8'));
  const options = await page.$$eval('#format option', els => els.map(o => [o.value, o.label]));
  const labelsMatch = options.length === 16 && options.length === expected.length &&
    options.every(([value, label], i) => value === expected[i].value && label.endsWith(' · ' + expected[i].version));
  record('16 versioned format options', labelsMatch, JSON.stringify(options));

  const copyAriaDisabled = await page.$eval('#copy', (el) => el.getAttribute('aria-disabled'));
  const copyText = await page.$eval('#copy', (el) => el.textContent.trim());
  let ytCookies = '(unread)';
  try {
    ytCookies = await page.evaluate(async () => (await chrome.cookies.getAll({ url: 'https://www.youtube.com/' })).map((c) => c.name).join(','));
  } catch (e) { ytCookies = `(error: ${String(e).slice(0, 120)})`; }
  record(
    'signed-out: Copy aria-disabled on zero-cookie profile',
    copyAriaDisabled === 'true',
    `aria-disabled=${JSON.stringify(copyAriaDisabled)} copyText=${JSON.stringify(copyText)} youtubeCookies=[${ytCookies}]`,
  );

  const signedOutStatus = await page.$eval('#status', (el) => el.textContent.replace(/\s+/g, ' ').trim());
  record('signed-out: not-signed-in text', /not signed in/i.test(signedOutStatus), JSON.stringify(signedOutStatus));

  // ---- step 7: import CSV via CDP DOM.setFileInputFiles ----
  const client = await page.createCDPSession();
  await client.send('DOM.enable');
  const doc = await client.send('DOM.getDocument', { depth: -1 });
  const sel = await client.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: 'input[type="file"]' });
  if (!sel.nodeId) throw new Error('hidden input[type=file] not found on popup');
  await client.send('DOM.setFileInputFiles', { files: [csvPath], nodeId: sel.nodeId });
  await page.waitForFunction(
    () => /Imported 3 channels/.test(document.querySelector('#status')?.textContent || ''),
    { timeout: 15000, polling: 250 },
  ).catch(() => console.log('  (imported status not shown within 15s — recording as-is)'));
  const importedStatus = await page.$eval('#status', (el) => el.textContent.replace(/\s+/g, ' ').trim()).catch(() => '(no #status)');
  record('import CSV -> "Imported 3 channels"', /Imported 3 channels/.test(importedStatus), JSON.stringify(importedStatus));

  // ---- step 8: filter narrows count ----
  await page.click('#filter');
  await page.keyboard.type(FILTER_QUERY, { delay: 60 });
  let filterMethod = 'keyboard.type';
  const filterOk = () => page.waitForFunction(
    (expected) => (document.querySelector('.filter-count')?.textContent || '').replace(/\s+/g, ' ').trim() === expected,
    { timeout: 6000, polling: 250 },
    FILTER_COUNT_TEXT,
  );
  try {
    await filterOk();
  } catch {
    filterMethod = 'native-setter fallback';
    await page.evaluate((q) => {
      const el = document.querySelector('#filter');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, q);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }, FILTER_QUERY);
    await filterOk().catch(() => {});
  }
  const filterCountText = await page.$eval('.filter-count', (el) => el.textContent.replace(/\s+/g, ' ').trim()).catch(() => '(no .filter-count)');
  record('filter narrows count to "1 of 3 shown"', filterCountText === FILTER_COUNT_TEXT, `method=${filterMethod} query=${JSON.stringify(FILTER_QUERY)} text=${JSON.stringify(filterCountText)}`);

  // ---- step 9: OPML format -> Download button ----
  await page.select('#format', 'opml');
  await page.waitForFunction(
    () => /download/i.test(document.querySelector('#copy')?.textContent || ''),
    { timeout: 5000, polling: 250 },
  ).catch(() => {});
  const dlBtnText = await page.$eval('#copy', (el) => el.textContent.trim()).catch(() => '(no #copy)');
  record('OPML selected -> button is Download', /download/i.test(dlBtnText), JSON.stringify(dlBtnText));

  // Download behavior: page session (primary), browser session + launch arg (fallbacks, per spike).
  const dlAttempts = [];
  try { await client.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadsDir }); dlAttempts.push('Page.setDownloadBehavior: ok'); }
  catch (e) { dlAttempts.push(`Page.setDownloadBehavior: ${e.message}`); }
  try {
    const bt = browser.targets().find((t) => t.type() === 'browser') || (typeof browser.target === 'function' ? browser.target() : null);
    if (!bt) throw new Error('no browser target');
    const bclient = await bt.createCDPSession();
    await bclient.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadsDir, eventsEnabled: true });
    dlAttempts.push('Browser.setDownloadBehavior: ok');
  } catch (e) { dlAttempts.push(`Browser.setDownloadBehavior: ${e.message}`); }
  console.log(`download behavior: ${dlAttempts.join(' | ')} (plus --download-default-directory launch arg)`);

  // ---- steps 10-13: first Download click ----
  const beforeFirst = dirSnapshot(downloadsDir);
  await page.click('#copy');
  const landed = await waitForDownload(downloadsDir, beforeFirst, 30000, 'first .opml download');
  record('.opml download captured', !!landed, landed ? `${landed} size=${fs.statSync(landed).size}` : `downloads dir=${JSON.stringify(fs.readdirSync(downloadsDir))}`);

  let opmlContent = '';
  if (landed) opmlContent = fs.readFileSync(landed, 'utf8');
  const rssCount = (opmlContent.match(/type="rss"/g) || []).length;
  record(
    'OPML contains only the filtered channel',
    opmlContent.includes('Beta, The Gardener') && rssCount === 1,
    `rssOutlines=${rssCount} hasBeta=${opmlContent.includes('Beta, The Gardener')}`,
  );
  record(
    'OPML excludes non-matching channels',
    !opmlContent.includes('Alpha Cooking') && !opmlContent.includes('Gamma Tech'),
    `hasAlpha=${opmlContent.includes('Alpha Cooking')} hasGamma=${opmlContent.includes('Gamma Tech')}`,
  );

  const afterStatus = await page.$eval('#status', (el) => el.textContent.replace(/\s+/g, ' ').trim()).catch(() => '');
  record('status confirms save (1 subscription)', /Saved 1 subscription/.test(afterStatus), JSON.stringify(afterStatus));

  // ---- step 14: second export shows snapshot diff ----
  const beforeSecond = dirSnapshot(downloadsDir);
  await page.click('#copy');
  let secondStatus = '';
  let secondLanded = null;
  {
    const deadline = Date.now() + 30000;
    let lastBeat2 = Date.now();
    while (Date.now() < deadline) {
      secondStatus = await page.$eval('#status', (el) => el.textContent.replace(/\s+/g, ' ').trim()).catch(() => '');
      if (DIFF_RE.test(secondStatus) && !hasCrdownload(downloadsDir)) {
        secondLanded = await waitForDownload(downloadsDir, beforeSecond, 5000, 'second .opml download file');
        if (secondLanded) break;
      }
      if (Date.now() - lastBeat2 > 5000) { beat('second-export snapshot diff status'); lastBeat2 = Date.now(); }
      await sleep(500);
    }
  }
  record(
    'second export shows snapshot diff text',
    !!secondLanded && secondStatus.includes('No changes since the last export.'),
    `status=${JSON.stringify(secondStatus)} secondFile=${secondLanded || '(none seen)'}`,
  );

  await checkFormats(page, downloadsDir, tempRoot, csvPath);
  record('all 16 formats', true, '14 files and both clipboard payloads');
  await checkRecovery(page, tempRoot, csvPath);
  record('import and export recovery', true, 'ZIP, invalid files, filters, clipboard failure and stored diff');
  await checkFeed(page, browser);
  record('synthetic subscription feed', true, 'page injection, pagination, cancel, retry and incomplete export');

  // ---- step 18: zero console errors (favicon 404 ignored) ----
  await sleep(500);
  const isFaviconNoise = (e) => /favicon/i.test(e.url || '') || /favicon\.ico/i.test(e.text || '');
  const realConsoleErrors = consoleErrors.filter((e) => !isFaviconNoise(e));
  record(
    'zero console/page errors (favicon 404 ignored)',
    realConsoleErrors.length === 0 && pageErrors.length === 0,
    `consoleErrors=${consoleErrors.length} (faviconIgnored=${consoleErrors.length - realConsoleErrors.length}, real=${JSON.stringify(realConsoleErrors.map((e) => e.text).slice(0, 3))}) pageErrors=${pageErrors.length}${pageErrors.length ? ` ${JSON.stringify(pageErrors.map((e) => e.slice(0, 200)))}` : ''}`,
  );
} catch (e) {
  blocker = String(e?.stack || e);
  exitCode = e instanceof PreflightError ? 2 : 1;
  console.error(`BLOCKER: ${blocker}`);
  if (page && browser) {
    try { await page.screenshot({ path: path.join(tempRoot || HERE, 'failure.png'), fullPage: true }); console.log(`failure screenshot: ${path.join(tempRoot || HERE, 'failure.png')}`); } catch { /* best effort */ }
  }
} finally {
  // ---- step 19: cleanup ----
  if (step < TOTAL) { step = TOTAL - 1; }
  cleanupProged = true;
  prog('cleanup: close browser and remove temp profile/downloads');
  try { if (browser) await browser.close(); } catch (e) { console.log(`  browser.close noted: ${String(e).slice(0, 200)}`); }
  browser = null;
  const keepProfile = (fails > 0 || blocker) && process.env.KEEP_PROFILE === '1';
  if (tempRoot && keepProfile) {
    console.log(`KEEP_PROFILE=1 and run failed: keeping temp dir ${tempRoot} (profile=${path.join(tempRoot, 'profile')}, downloads=${path.join(tempRoot, 'downloads')})`);
  } else if (tempRoot) {
    for (let attempt = 1; attempt <= 5; attempt++) {
      try { fs.rmSync(tempRoot, { recursive: true, force: true }); break; }
      catch (e) { if (attempt === 5) console.log(`  temp cleanup failed after 5 attempts: ${String(e).slice(0, 200)} (left at ${tempRoot})`); else await sleep(500); }
    }
    console.log(`cleanup: removed temp dir ${tempRoot} (set KEEP_PROFILE=1 to keep it on failure)`);
  }
  void cleanupProged;
  const passed = assertions.filter((a) => a.pass).length;
  const totalDurS = (Date.now() - T0) / 1000;
  console.log(`SUMMARY ${STARTED_AT} -> ${new Date().toISOString()} | duration ${fmtDur(totalDurS)} | assertions ${passed}/${assertions.length} passed | failed=${fails} | blocker=${blocker ? 'yes' : 'no'}`);
  for (const a of assertions) console.log(`  ${a.pass ? 'PASS' : 'FAIL'} ${a.id} :: ${a.detail}`);
  if (!blocker) exitCode = fails === 0 && assertions.length === TOTAL - 3 ? 0 : 1;
  process.exitCode = exitCode;
}
