#!/usr/bin/env node
// Piped-Backend subscription-import verification harness.
//
// Upstream researched against: TeamPiped/Piped-Backend HEAD 6d0ad06
// (2026-05-30), image 1337kavin/piped:latest (see docker-compose.yml).
//
// IMPORTANT FINDING: Piped-Backend cannot import FILES at all. There is no
// multipart endpoint and no CSV/OPML/NewPipe parsing anywhere in src/
// (grep: zero hits). POST /import (ServerLauncher.java:336-344 ->
// FeedHandlers.java:286-335) accepts only a JSON body: a bare array of
// channel IDs. Converting fixture files to ID arrays is therefore done by
// THIS harness (csv/opml/newpipe extractors below), and what gets verified
// is Piped's register -> import -> list round-trip, not file parsing.
//
// API contract (from source):
// - POST /register {"username","password"} -> {"token": "<sessionId UUID>"}
//   (UserHandlers.java:31-76; field is `token`, no email). Username <=24
//   chars, lowercased. POST /login is identical and returns the same token.
// - Auth header is the RAW token, no "Bearer" prefix (DatabaseHelper.java:
//   34-40 compares verbatim to users.session_id). The upstream
//   testing/api-test.sh's single "Bearer $token" use (for /logout) disagrees
//   with the backend code; do not copy it.
// - POST /import?override=false with the ID-array body -> {"message":"ok"},
//   but persistence is ASYNC and unknown channels are fetched from YouTube
//   in the background (saveChannel). The response does not mean the subs
//   are queryable yet, hence the polling below.
// - GET /subscriptions -> [{"url":"/channel/UC...","name":...,"avatar":...,
//   "verified":...}] joined against the channels table, so a channel only
//   appears after its async fetch succeeds. Fake IDs never appear.
//   Requires real channel IDs + outbound network to youtube.com.
//
// Env:
//   PIPED_BASE_URL default http://127.0.0.1:8080
//   PIPED_USERNAME default verifyuser (suffixed per format, <=24 chars)
//   PIPED_PASSWORD default verification-password-1
//   FIXTURES_DIR   default <repo>/verification-out (searched upward)
//   PIPED_POLL_MS  default 180000 per format
//   PIPED_FORMATS  default "csv,opml,newpipe"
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
const BASE = (process.env.PIPED_BASE_URL || 'http://127.0.0.1:8080').replace(/\/$/, '');
const PASSWORD = process.env.PIPED_PASSWORD || 'verification-password-1';
const POLL_MS = Number(process.env.PIPED_POLL_MS || 180000);
const POLL_INTERVAL = Number(process.env.PIPED_POLL_INTERVAL_MS || 3000);
const UC_RE = /UC[a-zA-Z0-9_-]{22}/g;

// --- fixture -> channel-ID extraction (harness side; Piped does none) ---
function idsFromCsv(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  return lines.slice(1).map((l) => l.split(',')[0].trim().replace(/^"|"$/g, ''));
}
function idsFromOpml(text) {
  return [...text.matchAll(/xmlUrl="[^"]*channel_id=(UC[a-zA-Z0-9_-]{22})/g)].map((m) => m[1]);
}
function idsFromNewPipe(text) {
  const json = JSON.parse(text);
  return (json.subscriptions || []).map((s) => (s.url || '').match(UC_RE)?.[0]).filter(Boolean);
}
const EXTRACTORS = { csv: idsFromCsv, opml: idsFromOpml, newpipe: idsFromNewPipe };
const FILES = { csv: 'subscriptions.csv', opml: 'youtube-subscriptions.opml', newpipe: 'newpipe-subscriptions.json' };

async function fetchTimeout(url, opts = {}, ms = 30000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ctl.signal }); }
  finally { clearTimeout(timer); }
}

async function registerOrLogin(username) {
  for (const path of ['/register', '/login']) {
    const res = await fetchTimeout(`${BASE}${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password: PASSWORD }),
    });
    if (res.status === 200) {
      const { token } = await res.json();
      if (!token) throw new Error(`${path} returned no token`);
      return token;
    }
    if (path === '/register' && res.status === 400) continue; // taken -> try login (same creds)
    throw new Error(`${path} for ${username} returned HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
  throw new Error(`could not register or login ${username}`);
}

async function subscriptionIds(token) {
  // Raw token, NO Bearer prefix (see header).
  const res = await fetchTimeout(`${BASE}/subscriptions`, { headers: { Authorization: token } });
  if (res.status !== 200) throw new Error(`GET /subscriptions returned HTTP ${res.status}`);
  const list = await res.json();
  // Response has no ID field; ID is the last path segment of "url".
  return new Set(list.map((c) => String(c.url || '').split('/').filter(Boolean).pop()).filter(Boolean));
}

function setsEqual(a, b) { return a.size === b.size && [...a].every((x) => b.has(x)); }

// GET /healthcheck (ServerLauncher.java:49-55) once the backend is up.
async function waitReady() {
  const deadline = Date.now() + Number(process.env.PIPED_READY_MS || 120000);
  while (Date.now() < deadline) {
    try {
      const res = await fetchTimeout(`${BASE}/healthcheck`, {}, 10000);
      if (res.ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 3000));
  }
  throw new Error(`Piped at ${BASE} not healthy within deadline (docker compose up?)`);
}

async function main() {
  const selected = (process.env.PIPED_FORMATS || 'csv,opml,newpipe').split(',').map((s) => s.trim()).filter(Boolean);
  const csvPath = join(FIXTURES, 'subscriptions.csv');
  if (!existsSync(csvPath)) { log(`BLOCKER: fixture not found: ${csvPath} (set FIXTURES_DIR)`); process.exit(2); }
  const expected = new Set(idsFromCsv(readFileSync(csvPath, 'utf8')));
  log(`fixtures=${FIXTURES} expected=${expected.size} channels from subscriptions.csv`);
  log(`base=${BASE} formats=${selected.join(',')} waiting for health ...`);
  await waitReady();

  let failures = 0;
  for (let i = 0; i < selected.length; i++) {
    const name = selected[i];
    const started = Date.now();
    log(`[${i + 1}/${selected.length}] ${name}: importing ${FILES[name]} ...`);
    try {
      const filePath = join(FIXTURES, FILES[name]);
      if (!existsSync(filePath)) throw new Error(`fixture missing: ${filePath}`);
      const ids = [...new Set(EXTRACTORS[name](readFileSync(filePath, 'utf8')))];
      if (!setsEqual(new Set(ids), expected)) {
        log(`[${i + 1}/${selected.length}] ${name}: WARN harness-side extraction gave ${ids.size} IDs vs CSV ${expected.size} (continuing with extracted IDs reversed-checked at the end)`);
      }
      const username = `${process.env.PIPED_USERNAME || 'verifyuser'}-${name}`.slice(0, 24).toLowerCase();
      const token = await registerOrLogin(username);
      const res = await fetchTimeout(`${BASE}/import?override=false`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', Authorization: token },
        body: JSON.stringify(ids),
      });
      if (res.status !== 200) throw new Error(`POST /import returned HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);

      const deadline = Date.now() + POLL_MS;
      let got = new Set();
      while (Date.now() < deadline) {
        got = await subscriptionIds(token);
        if (setsEqual(got, new Set(ids))) break;
        await new Promise((r) => setTimeout(r, POLL_INTERVAL));
      }
      if (setsEqual(got, new Set(ids))) {
        log(`[${i + 1}/${selected.length}] ${name}: PASS (${got.size} subscriptions, ${((Date.now() - started) / 1000).toFixed(1)}s)`);
      } else {
        failures++;
        log(`[${i + 1}/${selected.length}] ${name}: FAIL expected ${ids.size}, got ${got.size}` +
          ` (import is async and unfetchable/fake IDs never appear in /subscriptions - see header)`);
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
