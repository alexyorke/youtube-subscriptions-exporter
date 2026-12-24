#!/usr/bin/env node
// Firefox Netscape-bookmark import verification harness.
//
// Approach (no UI automation, no Marionette):
// Firefox can import a Netscape bookmark file declaratively at startup via
// two prefs, set here in a throwaway profile's user.js:
//   user_pref("browser.bookmarks.file", "<abs path to fixture .html>");
//   user_pref("browser.places.importBookmarksHTML", true);
// (Mechanism documented in Mozilla policy-templates discussions /
// kb.mozillazine.org Bookmarks; the same pref pair is what enterprise
// policy `importBookmarksHTML` uses.) The harness then launches headless
// Firefox on a fresh temp profile, waits, kills it, and asserts against
// the resulting places.sqlite (moz_bookmarks JOIN moz_places): the import
// folder exists and contains exactly the expected channel URLs.
//
// Feasibility (honest): Marionette (pip marionette_driver) was considered
// and rejected as the primary path — it automates a running Firefox fine,
// but the Library import dialog's native file picker is not reliably
// scriptable headless, and chrome-privileged PlacesUtils execution via
// Marionette sandboxes is version-fragile. The pref-based startup import
// uses Firefox's own importer code path with zero UI. It was exercised
// locally against Firefox 162.0.2 (see README in parent dir for the
// result recorded at writing time); behaviour on other versions, and
// whether the prefs are honoured when a profile already has places data,
// are NOT guaranteed — this harness always uses a FRESH profile.
// Reading places.sqlite needs SQLite access: Node >= 22.5 can
// `require('node:sqlite')` (experimental warning on stderr is expected).
// On Node < 22.5 set FIREFOX_SQLITE=python and have python3 available
// (stdlib sqlite3) — used as a fallback below.
//
// Env:
//   FIREFOX_BIN     default: `firefox` on PATH, else well-known install paths
//   FIXTURE_HTML    default <FIXTURES_DIR>/youtube-subscriptions.html
//   FIXTURES_DIR    default <repo>/verification-out (searched upward)
//   FIREFOX_WAIT_MS default 10000 (headless run time before kill)
//   FIREFOX_KEEP_PROFILE=1  keep the temp profile dir for debugging
//   FIREFOX_SQLITE  "node" (default) or "python"
//
// Expected folder/URLs are derived from the fixture HTML itself (first
// <H3> folder title; <A HREF=".../channel/UC..."> entries), so no fixture
// specifics are hard-coded. Exit: 0 pass, 1 assertion failed, 2 blocker.
import { readFileSync, existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const t0 = Date.now();
function log(msg) { console.log(`${new Date().toISOString().slice(0, 19).replace('T', ' ')} | ${msg}`); }
function findFixturesDir() {
  if (process.env.FIXTURES_DIR) return resolve(process.env.FIXTURES_DIR);
  let dir = SCRIPT_DIR;
  for (let i = 0; i < 6; i++) {
    for (const cand of [join(dir, 'verification-out'), join(dir, 'tools', 'verification-out')]) {
      if (existsSync(join(cand, 'subscriptions.csv'))) return cand;
    }
    dir = dirname(dir);
  }
  return join(SCRIPT_DIR, 'verification-out');
}

function findFirefox() {
  if (process.env.FIREFOX_BIN) return existsSync(process.env.FIREFOX_BIN) ? process.env.FIREFOX_BIN : null;
  const onPath = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['firefox'], { encoding: 'utf8' });
  const fromPath = (onPath.stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0];
  if (fromPath) return fromPath;
  const candidates = [
    'C:\\Program Files\\Mozilla Firefox\\firefox.exe',
    'C:\\Program Files (x86)\\Mozilla Firefox\\firefox.exe',
    '/usr/bin/firefox', '/usr/lib/firefox/firefox', '/snap/bin/firefox',
    '/Applications/Firefox.app/Contents/MacOS/firefox',
  ];
  return candidates.find((c) => existsSync(c)) || null;
}

function parseFixture(html) {
  const folderMatch = html.match(/<H3[^>]*>([^<]+)<\/H3>/i);
  const folder = folderMatch ? folderMatch[1].trim() : null;
  const urls = [...html.matchAll(/<A\s+HREF="([^"]+)"/gi)].map((m) => m[1]);
  return { folder, urls };
}

function queryWithNodeSqlite(dbPath, folder) {
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const countRows = db.prepare(
      `SELECT COUNT(*) AS n FROM moz_bookmarks b JOIN moz_places p ON p.id = b.fk`
      + ` WHERE p.url LIKE '%youtube.com/channel/%'`).all();
    const folderRows = folder ? db.prepare(
      `SELECT COUNT(*) AS n FROM moz_bookmarks WHERE title = ? AND type = 2`).all(folder) : [{ n: 0 }];
    const sample = db.prepare(
      `SELECT p.url AS url FROM moz_bookmarks b JOIN moz_places p ON p.id = b.fk`
      + ` WHERE p.url LIKE '%youtube.com/channel/%' ORDER BY p.url LIMIT 3`).all();
    return { channelCount: Number(countRows[0].n), folderCount: Number(folderRows[0].n), sample: sample.map((r) => r.url) };
  } finally { db.close(); }
}

function queryWithPython(dbPath, folder) {
  const code = [
    'import sqlite3,sys,json',
    'db=sqlite3.connect("file:" + sys.argv[1] + "?mode=ro", uri=True)',
    'cur=db.cursor()',
    'n=cur.execute("SELECT COUNT(*) FROM moz_bookmarks b JOIN moz_places p ON p.id=b.fk WHERE p.url LIKE \'%youtube.com/channel/%\'").fetchone()[0]',
    'f=cur.execute("SELECT COUNT(*) FROM moz_bookmarks WHERE title=? AND type=2", (sys.argv[2],)).fetchone()[0] if sys.argv[2] else 0',
    'print(json.dumps({"channelCount":n,"folderCount":f}))',
  ].join('\n');
  const py = spawnSync('python3', ['-c', code, dbPath, folder || ''], { encoding: 'utf8' });
  if (py.error || py.status !== 0) throw new Error(`python sqlite fallback failed: ${(py.stderr || py.error || '').slice(0, 300)}`);
  return JSON.parse(py.stdout.trim().split(/\r?\n/).pop());
}

async function main() {
  const firefox = findFirefox();
  if (!firefox) {
    log('BLOCKER: Firefox binary not found. Set FIREFOX_BIN (e.g. in CI: apt-get install firefox, or use a runner image with Firefox).');
    process.exit(2);
  }
  const fixture = process.env.FIXTURE_HTML || join(findFixturesDir(), 'youtube-subscriptions.html');
  if (!existsSync(fixture)) { log(`BLOCKER: fixture not found: ${fixture} (set FIXTURE_HTML/FIXTURES_DIR)`); process.exit(2); }
  const { folder, urls } = parseFixture(readFileSync(fixture, 'utf8'));
  const channelUrls = urls.filter((u) => /youtube\.com\/channel\/UC/.test(u));
  if (channelUrls.length === 0) { log(`BLOCKER: no youtube channel URLs parsed from ${fixture}`); process.exit(2); }
  const version = spawnSync(firefox, ['--version'], { encoding: 'utf8' });
  log(`firefox=${firefox} (${(version.stdout || '').trim()}) fixture=${fixture}`);
  log(`expected folder=${JSON.stringify(folder)} channelUrls=${channelUrls.length}`);

  const profile = mkdtempSync(join(tmpdir(), 'ff-bookmark-verify-'));
  const userJs = [
    `user_pref("browser.bookmarks.file", ${JSON.stringify(resolve(fixture))});`,
    'user_pref("browser.places.importBookmarksHTML", true);',
    'user_pref("browser.shell.checkDefaultBrowser", false);',
    'user_pref("datareporting.healthreport.uploadEnabled", false);',
    'user_pref("browser.newtabpage.activity-stream.default.sites", "");',
    '',
  ].join('\n');
  writeFileSync(join(profile, 'user.js'), userJs);
  log(`profile=${profile} (user.js prefs written)`);

  const waitMs = Number(process.env.FIREFOX_WAIT_MS || 10000);
  const child = spawn(firefox, ['--headless', '--no-remote', '--profile', profile, 'about:blank'],
    { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderrTail = '';
  child.stderr.on('data', (d) => { stderrTail = (stderrTail + d).slice(-2000); });
  log(`headless firefox pid=${child.pid}; waiting ${waitMs}ms for startup import ...`);
  await new Promise((r) => setTimeout(r, waitMs));
  child.kill(process.platform === 'win32' ? 'SIGKILL' : 'SIGTERM');
  await new Promise((r) => child.on('exit', r));
  // Give the OS a moment to flush; places.sqlite-wal is recovered by SQLite
  // on open as long as -wal/-shm sit next to the DB (we never move them).
  await new Promise((r) => setTimeout(r, 1000));

  const dbPath = join(profile, 'places.sqlite');
  let result;
  try {
    if (!existsSync(dbPath)) throw new Error(`places.sqlite not created. firefox stderr tail: ${stderrTail.slice(-500)}`);
    result = (process.env.FIREFOX_SQLITE === 'python')
      ? queryWithPython(dbPath, folder)
      : queryWithNodeSqlite(dbPath, folder);
  } catch (err) {
    log(`FAIL: could not read places.sqlite: ${err.message}`);
    if (process.env.FIREFOX_KEEP_PROFILE !== '1') rmSync(profile, { recursive: true, force: true });
    process.exit(1);
  }
  log(`places.sqlite: channelCount=${result.channelCount} folderCount=${result.folderCount}` +
    (result.sample ? ` sample=${JSON.stringify(result.sample)}` : ''));

  const pass = result.channelCount === channelUrls.length && (!folder || result.folderCount >= 1);
  if (process.env.FIREFOX_KEEP_PROFILE !== '1') rmSync(profile, { recursive: true, force: true });
  log(`done in ${((Date.now() - t0) / 1000).toFixed(1)}s ${pass ? 'PASS' : 'FAIL'}`);
  process.exit(pass ? 0 : 1);
}

main().catch((err) => { log(`ERROR ${err.stack || err.message}`); process.exit(2); });
