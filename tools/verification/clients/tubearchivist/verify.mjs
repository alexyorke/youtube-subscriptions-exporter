#!/usr/bin/env node
// TubeArchivist subscription-import verification harness.
//
// Upstream researched against: tubearchivist/tubearchivist HEAD 5b74bdc
// (2026-12-19); see docker-compose.yml next to this file (official images
// bbilly1/tubearchivist[-es]).
//
// Findings from source (all paths repo-relative):
// - Login is POST /api/user/login/ {"username","password","remember_me"}
//   (backend/user/views.py:75-112) -> 204 + `sessionid` cookie. It does NOT
//   return a token. Step 2: GET /api/appsettings/token/ with that cookie
//   (backend/appsettings/views.py:453-471) -> {"token": "<key>"}. Token is
//   then sent as `Authorization: Token <key>` (DRF default keyword, not
//   Bearer). The superuser comes from TA_USERNAME/TA_PASSWORD env on first
//   boot (ta_envcheck), so no registration step exists.
// - There is NO /api/channel/subscribe/batch and no URL-list endpoint.
//   Bulk subscribe is POST /api/channel/ (backend/channel/views.py:66-88)
//   with body {"data":[{"channel_id":"UC...","channel_subscribed":true}]}
//   (channel_id may also be a /channel/ URL or @handle; the Celery
//   `subscribe_to` task parses it). Response 200 echoes the request - no
//   task_id, no per-item confirmation. The single-channel
//   POST /api/channel/<id>/ 404s for channels not already in ES, so the
//   bulk endpoint is the only creation path.
// - Assert via GET /api/channel/?filter=subscribed -> custom pagination:
//   total is `paginate.total_hits` (NOT count/results, NOT len(data)).
// - CRITICAL: subscribing a NEW channel requires live YouTube access. The
//   Celery task fetches metadata via yt-dlp (channel/src/index.py
//   build_json/upload_to_es) and creates NO ES row on failure; one failing
//   item aborts the rest of the batch. Offline/air-gapped runs can only
//   toggle already-indexed channels. This harness therefore needs real
//   channel IDs + outbound network to youtube.com, and polls because the
//   subscribe is async (Celery/redis).
//
// Env:
//   TUBARCHIVIST_BASE_URL default http://127.0.0.1:8000
//   TA_USERNAME / TA_PASSWORD  default tauser / ta-test-password (must match compose)
//   FIXTURES_DIR          default <repo>/verification-out (searched upward)
//   TA_POLL_MS            default 300000 (first run boots ES + fetches channels)
//   TA_POLL_INTERVAL_MS   default 5000
//   TA_READY_MS           default 180000 (wait for /api/health/ at start)
//
// Exit codes: 0 pass, 1 assertion failed, 2 setup/blocker. Stdlib only.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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
const FIXTURES = findFixturesDir();
const BASE = (process.env.TUBARCHIVIST_BASE_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');
const USERNAME = process.env.TA_USERNAME || 'tauser';
const PASSWORD = process.env.TA_PASSWORD || 'ta-test-password';
const POLL_MS = Number(process.env.TA_POLL_MS || 300000);
const POLL_INTERVAL = Number(process.env.TA_POLL_INTERVAL_MS || 5000);
const READY_MS = Number(process.env.TA_READY_MS || 180000);

function expectedIdsFromCsv(file) {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length < 2) throw new Error(`no data rows in ${file}`);
  return [...new Set(lines.slice(1).map((l) => l.split(',')[0].trim().replace(/^"|"$/g, '')))];
}

async function fetchTimeout(url, opts = {}, ms = 60000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ctl.signal }); }
  finally { clearTimeout(timer); }
}

async function waitReady() {
  const deadline = Date.now() + READY_MS;
  while (Date.now() < deadline) {
    try {
      const res = await fetchTimeout(`${BASE}/api/health/`, {}, 10000);
      if (res.ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 5000));
  }
  throw new Error(`TubeArchivist at ${BASE} not healthy within ${READY_MS}ms (docker compose up?)`);
}

function sessionCookie(res) {
  const cookies = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie() : [res.headers.get('set-cookie') || ''];
  for (const c of cookies) {
    const m = c.match(/sessionid=([^;]+)/);
    if (m) return `sessionid=${m[1]}`;
  }
  return null;
}

async function getApiToken() {
  const login = await fetchTimeout(`${BASE}/api/user/login/`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: USERNAME, password: PASSWORD, remember_me: 'off' }),
  });
  if (login.status !== 204) {
    throw new Error(`POST /api/user/login/ returned HTTP ${login.status}: ${(await login.text()).slice(0, 300)}`);
  }
  const cookie = sessionCookie(login);
  if (!cookie) throw new Error('login returned 204 but no sessionid cookie');
  const res = await fetchTimeout(`${BASE}/api/appsettings/token/`, { headers: { cookie } });
  if (res.status !== 200) throw new Error(`GET /api/appsettings/token/ returned HTTP ${res.status}`);
  const { token } = await res.json();
  if (!token) throw new Error('/api/appsettings/token/ returned no token');
  return token;
}

async function subscribedTotal(auth) {
  const res = await fetchTimeout(`${BASE}/api/channel/?filter=subscribed&page=1`, { headers: auth });
  if (res.status !== 200) throw new Error(`GET /api/channel/ returned HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const json = await res.json();
  return json?.paginate?.total_hits ?? null;
}

async function main() {
  const csvPath = join(FIXTURES, 'subscriptions.csv');
  if (!existsSync(csvPath)) { log(`BLOCKER: fixture not found: ${csvPath} (set FIXTURES_DIR)`); process.exit(2); }
  const expected = expectedIdsFromCsv(csvPath);
  log(`fixtures=${FIXTURES} expected=${expected.length} channels from subscriptions.csv`);
  log(`base=${BASE} user=${USERNAME} waiting for health ...`);

  await waitReady();
  const token = await getApiToken();
  const auth = { Authorization: `Token ${token}` };
  log('authenticated (session login -> API token)');

  const before = await subscribedTotal(auth);
  log(`subscribed channels before import: ${before}`);
  const target = (before || 0) + expected.length;

  const body = { data: expected.map((id) => ({ channel_id: id, channel_subscribed: true })) };
  const res = await fetchTimeout(`${BASE}/api/channel/`, {
    method: 'POST', headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (res.status !== 200) {
    log(`FAIL: POST /api/channel/ returned HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    process.exit(1);
  }
  log(`bulk subscribe queued for ${expected.length} channels; polling (async Celery task, needs youtube.com) ...`);

  const deadline = Date.now() + POLL_MS;
  let total = null;
  while (Date.now() < deadline) {
    total = await subscribedTotal(auth);
    if (total !== null && total >= target) break;
    await new Promise((r) => setTimeout(r, POLL_INTERVAL));
  }
  if (total !== null && total >= target) {
    log(`PASS: subscribed total_hits=${total} (before ${before} + expected ${expected.length}), ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    process.exit(0);
  }
  log(`FAIL: expected >=${target} subscribed channels, got total_hits=${total} after ${POLL_MS}ms.`);
  log('First suspect: the async subscribe_to task could not fetch channel metadata from youtube.com');
  log('(new channels get NO ES row on fetch failure, and one failure aborts the rest of the batch - see header).');
  process.exit(1);
}

main().catch((err) => { log(`ERROR ${err.stack || err.message}`); process.exit(2); });
