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
//   through get_batch_channels(), which keeps an ID only if get_channel()
//   resolves it (src/invidious/channels/channels.cr:109-159): a `channels`
//   DB row <2 days old wins; otherwise it fetches
//   youtube.com/feeds/videos.xml?channel_id=<ID> and silently drops failures
//   (RSS 503/bot-wall on some egress IPs, e.g. GitHub runners, therefore
//   imports as 0 even though the parser accepted the file).
//
// Parser-proof strategy (this harness): seed fresh `channels` rows for the
// fixture IDs (id + CSV title) via `docker compose exec ... psql` after the
// stack is up and before importing, so get_batch_channels() resolves from
// the DB and the assertion isolates PARSER acceptance from live YouTube
// reachability. Seeding is automatic when docker is reachable, best-effort
// (warn + continue) when not, and re-tried before each import retry. The
// opt-out is SEED_CHANNELS=0. See REPORT.md in this folder.
//
// Env:
//   INVIDIOUS_BASE_URL   default http://127.0.0.1:3000
//   INVIDIOUS_USER_EMAIL default verify@example.com (suffixed per format)
//   INVIDIOUS_USER_PASSWORD default verification-password-1 (<=55 bytes!)
//   FIXTURES_DIR         default <repo>/verification-out (searched upward)
//   SEED_CHANNELS        auto/1 (default: seed when docker is reachable) |
//                        0/false/off (skip seeding). The CI workflow should
//                        set SEED_CHANNELS=1 explicitly.
//   INVIDIOUS_DB_USER    default invidious (psql seed user)
//   INVIDIOUS_DB_NAME    default invidious (psql seed database)
//   INVIDIOUS_DB_PASSWORD default invidious-test-password (psql seed)
//   INVIDIOUS_COMPOSE_FILE default <this dir>/docker-compose.yml
//   INVIDIOUS_IMPORT_RETRIES default 2 (extra imports per format after the
//                        first, with backoff; re-import replaces the user's
//                        subscriptions upstream, so it is idempotent)
//   INVIDIOUS_FORMAT_BUDGET_MS default 180000 (~3 min/format total cap,
//                        including poll + retry backoff)
//   INVIDIOUS_POLL_MS    per-attempt poll timeout; default derived as
//                        budget/(retries+1) = 60000. If set explicitly to
//                        more than the budget, the budget grows to fit.
//   INVIDIOUS_POLL_INTERVAL_MS default 3000
//   INVIDIOUS_FORMATS    default "csv,opml,newpipe" (comma list to subset)
//
// Exit codes: 0 pass, 1 assertion failed, 2 setup/blocker (service down,
// fixture missing). Stdlib only (Node >= 18: fetch/FormData/Blob).
import { readFileSync, existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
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
const POLL_INTERVAL = Number(process.env.INVIDIOUS_POLL_INTERVAL_MS || 3000);
const IMPORT_RETRIES = Math.max(0, Number(process.env.INVIDIOUS_IMPORT_RETRIES || 2));
const ATTEMPTS = IMPORT_RETRIES + 1;
const FORMAT_BUDGET_MS = Number(process.env.INVIDIOUS_FORMAT_BUDGET_MS || 180000);
const POLL_MS = process.env.INVIDIOUS_POLL_MS
  ? Number(process.env.INVIDIOUS_POLL_MS)
  : Math.floor(FORMAT_BUDGET_MS / ATTEMPTS);
const FORMAT_BUDGET_EFFECTIVE_MS = Math.max(FORMAT_BUDGET_MS, POLL_MS);
const SEED_ENABLED = !['0', 'false', 'off', 'no'].includes(
  (process.env.SEED_CHANNELS || 'auto').trim().toLowerCase());
const COMPOSE_FILE = process.env.INVIDIOUS_COMPOSE_FILE
  || join(SCRIPT_DIR, 'docker-compose.yml');

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

// Minimal RFC4180-style CSV parser (quoted fields may contain commas,
// quotes "" and newlines). Stdlib only by design.
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field); field = '';
    } else if (ch === '\n') {
      row.push(field); field = '';
      rows.push(row); row = [];
    } else if (ch !== '\r') {
      field += ch;
    }
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

// Expected channels: column 1 = ID, column 3 = title (Takeout CSV layout).
// Falls back to the ID as title when the title column is absent/empty.
function expectedChannelsFromCsv(file) {
  const rows = parseCsv(readFileSync(file, 'utf8'));
  if (rows.length < 2) throw new Error(`no data rows in ${file}`);
  const byId = new Map();
  for (const r of rows.slice(1)) {
    const id = (r[0] || '').trim();
    if (!id) continue;
    const title = (r[2] || '').trim() || id;
    if (!byId.has(id)) byId.set(id, { id, title });
  }
  return [...byId.values()];
}

function sqlLiteral(s) {
  return `'${String(s).replace(/\0/g, '').replace(/'/g, "''")}'`;
}

// Seed `channels` rows so get_channel() resolves from the DB (<2 days old)
// instead of fetching YouTube RSS. Schema (config/sql/channels.sql @1ee5530):
//   id text NOT NULL UNIQUE, author text, updated timestamptz,
//   deleted boolean, subscribed timestamptz
// Crystal InvidiousChannel requires non-null author/updated/deleted
// (channels.cr:1-9), so seed all three; subscribed stays NULL, mirroring
// rows Invidious itself inserts (fetch_channel sets subscribed: nil).
function seedSql(channels) {
  const valid = channels.filter((c) => /^UC[A-Za-z0-9_-]+$/.test(c.id));
  if (!valid.length) return null;
  const values = valid
    .map((c) => `(${sqlLiteral(c.id)}, ${sqlLiteral(c.title)}, now(), false, NULL)`)
    .join(',\n  ');
  return 'INSERT INTO public.channels(id, author, updated, deleted, subscribed) VALUES\n  '
    + values
    + '\nON CONFLICT (id) DO UPDATE SET author=EXCLUDED.author, updated=now(), deleted=false;';
}

function execFileP(file, args, opts = {}) {
  return new Promise((resolveP, rejectP) => {
    execFile(file, args, { timeout: 30000, ...opts }, (err, stdout, stderr) => {
      if (err) {
        err.stdout = stdout;
        err.stderr = stderr;
        rejectP(err);
      } else resolveP({ stdout, stderr });
    });
  });
}

// One seeding attempt via `docker compose exec -T invidious-db psql`.
// The `channels` table is created by check_tables on Invidious' first boot,
// so this must run after the stack is healthy (callers retry a few times
// to ride out that race). Returns true on success; throws otherwise.
async function seedChannelsOnce(channels) {
  const sql = seedSql(channels);
  if (!sql) throw new Error('no valid UC channel IDs to seed');
  const dbUser = process.env.INVIDIOUS_DB_USER || 'invidious';
  const dbName = process.env.INVIDIOUS_DB_NAME || 'invidious';
  const dbPass = process.env.INVIDIOUS_DB_PASSWORD || 'invidious-test-password';
  await execFileP('docker', [
    'compose', '-f', COMPOSE_FILE, 'exec', '-T',
    '-e', `PGPASSWORD=${dbPass}`,
    'invidious-db', 'psql', '-h', '127.0.0.1',
    '-U', dbUser, '-d', dbName, '-v', 'ON_ERROR_STOP=1', '-At',
    '-c', sql,
  ]);
  return true;
}

async function seedChannels(channels, { retries = 5, delayMs = 3000 } = {}) {
  if (!SEED_ENABLED) {
    log('seeding: disabled via SEED_CHANNELS=0 (relying on live YouTube fetches)');
    return false;
  }
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await seedChannelsOnce(channels);
      log(`seeding: inserted/refreshed ${channels.length} channels row(s) via psql `
        + `(attempt ${attempt}/${retries})`);
      return true;
    } catch (err) {
      const detail = String((err.stderr || err.stdout || err.message || err)).trim().slice(0, 300);
      log(`seeding: attempt ${attempt}/${retries} failed (docker reachable? `
        + `tables created yet?): ${detail}`);
      if (attempt < retries) await sleep(delayMs);
    }
  }
  log('seeding: giving up after retries; continuing unseeded '
    + '(imports depend on live YouTube fetches)');
  return false;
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
  const expectedChannels = expectedChannelsFromCsv(csvPath);
  const expected = new Set(expectedChannels.map((c) => c.id));
  log(`fixtures=${FIXTURES} expected=${expected.size} channels from subscriptions.csv`);
  log(`base=${BASE} formats=${selected.join(',')} seed=${SEED_ENABLED ? 'auto' : 'off'} `
    + `attempts=${ATTEMPTS} perAttemptPoll=${POLL_MS}ms formatBudget=${FORMAT_BUDGET_EFFECTIVE_MS}ms`);

  // Seed once before any import (rows are shared across formats/users).
  // Best-effort: also re-seeded before each retry attempt below.
  let seeded = await seedChannels(expectedChannels);

  let failures = 0;
  for (let i = 0; i < selected.length; i++) {
    const name = selected[i];
    const spec = FORMATS[name];
    const started = Date.now();
    const formatDeadline = started + FORMAT_BUDGET_EFFECTIVE_MS;
    log(`[${i + 1}/${selected.length}] ${name}: importing ${spec.file} ...`);
    try {
      const filePath = join(FIXTURES, spec.file);
      if (!existsSync(filePath)) throw new Error(`fixture missing: ${filePath}`);
      // Fresh user per format so a broken format parser cannot be masked by
      // IDs imported via an earlier format.
      const email = (process.env.INVIDIOUS_USER_EMAIL || 'verify@example.com').replace('@', `-${name}@`);
      const cookie = await registerOrLogin(email);

      let got = new Set();
      let passed = false;
      for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
        if (attempt > 1) {
          const backoff = Math.min(15000, 5000 * (attempt - 1));
          const remaining = formatDeadline - Date.now();
          if (remaining <= 0) break;
          log(`[${i + 1}/${selected.length}] ${name}: retry ${attempt}/${ATTEMPTS} `
            + `after ${Math.min(backoff, remaining)}ms backoff (got ${got.size}/${expected.size})`);
          await sleep(Math.min(backoff, remaining));
          // Refresh seed (covers first-boot race / expired rows) before
          // re-importing; harmless when docker is unavailable.
          if (SEED_ENABLED) {
            try {
              await seedChannelsOnce(expectedChannels);
              seeded = true;
              log(`[${i + 1}/${selected.length}] ${name}: re-seeded channels before retry`);
            } catch (err) {
              log(`[${i + 1}/${selected.length}] ${name}: re-seed before retry failed `
                + `(continuing): ${String(err.message || err).slice(0, 200)}`);
            }
          }
        }

        await importFile(cookie, spec.field, filePath, spec.mime);

        const deadline = Math.min(Date.now() + POLL_MS, formatDeadline);
        while (Date.now() < deadline) {
          got = await exportedIds(cookie);
          if (setsEqual(got, expected)) break;
          await sleep(Math.min(POLL_INTERVAL, Math.max(0, deadline - Date.now())));
        }
        // Final read in case the deadline hit exactly on a poll boundary.
        if (!setsEqual(got, expected) && Date.now() < formatDeadline + POLL_INTERVAL) {
          got = await exportedIds(cookie);
        }
        if (setsEqual(got, expected)) { passed = true; break; }
        if (Date.now() >= formatDeadline) break;
      }
      if (passed) {
        log(`[${i + 1}/${selected.length}] ${name}: PASS (${got.size} subscriptions, ${((Date.now() - started) / 1000).toFixed(1)}s)`);
      } else {
        failures++;
        log(`[${i + 1}/${selected.length}] ${name}: FAIL expected ${expected.size}, got ${got.size}` +
          ` (seeded=${seeded}; missing=${expected.size - got.size}; ` +
          `0 usually means get_batch_channels dropped unfetchable IDs - see header/REPORT.md)`);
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
