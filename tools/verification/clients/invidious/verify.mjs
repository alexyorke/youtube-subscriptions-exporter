#!/usr/bin/env node
// Invidious subscription-import verification harness.
//
// Upstream tested/researched against: iv-org/invidious HEAD 1ee5530
// (2026-12-14, shallow clone in the research dir on 2026-12-23), image
// quay.io/invidious/invidious:latest (see docker-compose.yml next to this file).
//
// What this proves, per fixture format (CSV / OPML / NewPipe JSON):
//   register-or-login a fresh user -> multipart import -> the user's raw
//   subscription list (GET /api/v1/auth/export/invidious) equals the expected
//   channel-ID set derived from verification-out/subscriptions.csv.
//
// Mechanism notes (from upstream source, see README.md in parent dir):
// - There is NO /register route. POST /login?type=invidious with an unknown
//   email creates the account (src/invidious/routes/login.cr:54-125). The
//   harness compose sets captcha_enabled: false and registration_enabled:
//   true so this works without a captcha.
// - Web import is POST /data_control (multipart), field per format:
//   import_youtube (CSV/OPML/YouTube-JSON, detected by extension/MIME in
//   src/invidious/user/imports.cr:184-209) and import_newpipe_subscriptions
//   (NewPipe JSON). No CSRF token is required for /data_control or /login.
// - Session cookie name is SID (src/invidious/user/cookies.cr:21-29).
// - CRITICAL upstream behaviour: every import path runs the parsed IDs
//   through get_batch_channels(), which fetches each channel from YouTube
//   and silently drops failures (src/invidious/channels/channels.cr:150-159).
//   Fake/synthetic channel IDs therefore import as ZERO. This harness needs
//   real channel IDs + outbound network to youtube.com, or pre-seeded
//   `channels` DB rows (<2 days old). If the poll below times out with 0
//   subscriptions, that is the expected failure mode to look at first.
//
// Env:
//   INVIDIOUS_BASE_URL   default http://127.0.0.1:3000
//   INVIDIOUS_USER_EMAIL default verify@example.com (suffixed per format)
//   INVIDIOUS_USER_PASSWORD default verification-password-1 (<=55 bytes!)
//   FIXTURES_DIR         default <repo>/verification-out (searched upward)
//   INVIDIOUS_POLL_MS    default 120000 (per-format timeout waiting for import)
//   INVIDIOUS_POLL_INTERVAL_MS default 3000
//   INVIDIOUS_FORMATS    default "csv,opml,newpipe" (comma list to subset)
//
// Exit codes: 0 pass, 1 assertion failed, 2 setup/blocker (service down,
// fixture missing). Stdlib only (Node >= 18: fetch/FormData/Blob).
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const t0 = Date.now();
function log(msg) {
  console.log(`${new Date().toISOString().slice(0, 19).replace('T', ' ')} | ${msg}`);
}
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
const FIXTURES = findFixturesDir();
const BASE = (process.env.INVIDIOUS_BASE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const PASSWORD = process.env.INVIDIOUS_USER_PASSWORD || 'verification-password-1';
const POLL_MS = Number(process.env.INVIDIOUS_POLL_MS || 120000);
const POLL_INTERVAL = Number(process.env.INVIDIOUS_POLL_INTERVAL_MS || 3000);

// Expected channel IDs: first column of the Takeout CSV (header row skipped).
// Titles (3rd column) may contain commas; column 1 up to the first comma is
// safe because channel IDs never contain commas or quotes.
function expectedIdsFromCsv(file) {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length < 2) throw new Error(`no data rows in ${file}`);
  const ids = lines.slice(1).map((l) => l.split(',')[0].trim().replace(/^"|"$/g, ''));
  return [...new Set(ids)];
}

async function fetchTimeout(url, opts = {}, ms = 30000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ctl.signal, redirect: 'manual' }); }
  finally { clearTimeout(timer); }
}

function sidCookie(res) {
  const cookies = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie() : [res.headers.get('set-cookie') || ''];
  for (const c of cookies) {
    const m = c.match(/SID=([^;]+)/);
    if (m) return `SID=${m[1]}`;
  }
  return null;
}

// Register (unknown email) or log in (known email) — same endpoint by design.
async function registerOrLogin(email) {
  const res = await fetchTimeout(`${BASE}/login?type=invidious`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ email, password: PASSWORD }),
  });
  const cookie = sidCookie(res);
  if (!cookie) {
    const body = (await res.text()).slice(0, 300);
    throw new Error(`login/register for ${email} returned HTTP ${res.status} without SID cookie: ${body}`);
  }
  return cookie;
}

async function importFile(cookie, field, filePath, mime) {
  const data = readFileSync(filePath);
  const form = new FormData();
  form.append(field, new Blob([data], { type: mime }), filePath.split(/[\\/]/).pop());
  const res = await fetchTimeout(`${BASE}/data_control?referer=/feed/subscriptions`, {
    method: 'POST', headers: { cookie }, body: form,
  });
  if (![200, 302, 303].includes(res.status)) {
    throw new Error(`import via ${field} (${filePath}) returned HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
}

async function exportedIds(cookie) {
  const res = await fetchTimeout(`${BASE}/api/v1/auth/export/invidious`, { headers: { cookie } });
  if (res.status !== 200) throw new Error(`export/invidious returned HTTP ${res.status}`);
  const json = await res.json();
  return new Set(json.subscriptions || []);
}

function setsEqual(a, b) { return a.size === b.size && [...a].every((x) => b.has(x)); }

const FORMATS = {
  csv:     { file: 'subscriptions.csv',              field: 'import_youtube',               mime: 'text/csv' },
  opml:    { file: 'youtube-subscriptions.opml',     field: 'import_youtube',               mime: 'application/xml' },
  newpipe: { file: 'newpipe-subscriptions.json',     field: 'import_newpipe_subscriptions', mime: 'application/json' },
};

async function main() {
  const selected = (process.env.INVIDIOUS_FORMATS || 'csv,opml,newpipe').split(',').map((s) => s.trim()).filter(Boolean);
  const csvPath = join(FIXTURES, 'subscriptions.csv');
  if (!existsSync(csvPath)) {
    log(`BLOCKER: fixture not found: ${csvPath} (set FIXTURES_DIR)`);
    process.exit(2);
  }
  const expected = new Set(expectedIdsFromCsv(csvPath));
  log(`fixtures=${FIXTURES} expected=${expected.size} channels from subscriptions.csv`);
  log(`base=${BASE} formats=${selected.join(',')}`);

  let failures = 0;
  for (let i = 0; i < selected.length; i++) {
    const name = selected[i];
    const spec = FORMATS[name];
    const started = Date.now();
    log(`[${i + 1}/${selected.length}] ${name}: importing ${spec.file} ...`);
    try {
      const filePath = join(FIXTURES, spec.file);
      if (!existsSync(filePath)) throw new Error(`fixture missing: ${filePath}`);
      // Fresh user per format so a broken format parser cannot be masked by
      // IDs imported via an earlier format.
      const email = (process.env.INVIDIOUS_USER_EMAIL || 'verify@example.com').replace('@', `-${name}@`);
      const cookie = await registerOrLogin(email);
      await importFile(cookie, spec.field, filePath, spec.mime);

      const deadline = Date.now() + POLL_MS;
      let got = new Set();
      while (Date.now() < deadline) {
        got = await exportedIds(cookie);
        if (setsEqual(got, expected)) break;
        await new Promise((r) => setTimeout(r, POLL_INTERVAL));
      }
      if (setsEqual(got, expected)) {
        log(`[${i + 1}/${selected.length}] ${name}: PASS (${got.size} subscriptions, ${((Date.now() - started) / 1000).toFixed(1)}s)`);
      } else {
        failures++;
        log(`[${i + 1}/${selected.length}] ${name}: FAIL expected ${expected.size}, got ${got.size}` +
          ` (missing=${expected.size - got.size}; 0 usually means get_batch_channels dropped unfetchable/fake IDs - see header)`);
      }
    } catch (err) {
      failures++;
      log(`[${i + 1}/${selected.length}] ${name}: ERROR ${err.message}`);
    }
  }
  log(`done in ${((Date.now() - t0) / 1000).toFixed(1)}s failures=${failures}`);
  process.exit(failures ? 1 : 0);
}

main().catch((err) => { log(`ERROR ${err.stack || err.message}`); process.exit(2); });
