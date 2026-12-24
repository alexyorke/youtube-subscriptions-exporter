#!/usr/bin/env node
// FreeTube subscription-import verification harness.
//
// Upstream researched against: FreeTubeApp/FreeTube HEAD 454d264
// (2026-12-24), package.json version 0.26.1.
//
// Parser locations (src/renderer/components/DataSettings/DataSettings.vue):
//   importSubscriptions()            dispatch by file extension (lines 211-251)
//   importCsvYouTubeSubscriptions()  line 395  (.csv, uses yt[0] id / yt[2] name)
//   importOpmlYouTubeSubscriptions() line 479  (.opml/.xml, DOMParser, xmlUrl)
//   importNewPipeSubscriptions()     line 556  (.json with .subscriptions key)
//   importYouTubeSubscriptions()     line 440  (.json snippet-array, Takeout)
//   importFreeTubeSubscriptions()    line 308  (.db NDJSON profiles)
//   isChannelSubscribed()            line 257, convertOldFreeTubeFormatToNew() 274
//
// BLOCKER (precise): these functions are not exported — they are closures
// inside a Vue <script setup> SFC, depending on Vue/Vuex/i18n/router, the
// `store`, `primaryProfile`/`profileList` refs, `t()`, `showToast()`,
// `deepCopy()`, colour helpers and the browser DOMParser. FreeTube has NO
// unit tests and no test script (package.json scripts verified), so there
// is no upstream test suite to swap fixtures into either.
//
// CLOSEST AUTOMATED ALTERNATIVE (implemented here): textually extract the
// seven function bodies from the .vue file (brace-matched slicing, with
// sanity assertions on the slice), eval them in a vm context with minimal
// stubs for store/refs/i18n/toast/colours/deepCopy, and run the REAL parser
// code against fixtures, asserting the imported {id} set in a fake primary
// profile equals the expected set from subscriptions.csv. OPML additionally
// needs a DOMParser: jsdom is loaded if available (npm i in this dir, or
// from the FreeTube checkout's node_modules); without it the OPML check is
// BLOCKED (exit 2 for that format) unless FREETUBE_SKIP_OPML=1.
//
// Required/asserted formats: csv, opml, newpipe, freetube-db.
// Report-only formats: youtube-subscriptions.json and
// youtube-takeout-subscriptions.json go through the .json dispatch
// (subscriptions key -> NewPipe, else YouTube snippet-array importer).
// Their shape is owned by the fixture generator, so a mismatch is a WARN,
// not a failure — the four required formats above already cover the
// dispatch paths that FreeTube's own import dialog exposes by extension.
//
// Env:
//   FREETUBE_VUE   path to DataSettings.vue (else $FREETUBE_DIR/src/...,
//                  else the known local research clone location)
//   FREETUBE_DIR   FreeTube repo root (fallback for jsdom lookup)
//   FIXTURES_DIR   default <repo>/verification-out (searched upward)
//   FREETUBE_SKIP_OPML=1  skip OPML check instead of blocking on jsdom
//
// Exit codes: 0 pass, 1 assertion/extraction failure, 2 blocker. Stdlib
// only, except optional jsdom for OPML.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import vm from 'node:vm';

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

function findVueFile() {
  const candidates = [
    process.env.FREETUBE_VUE,
    process.env.FREETUBE_DIR && join(process.env.FREETUBE_DIR, 'src/renderer/components/DataSettings/DataSettings.vue'),
    join(process.env.LOCALAPPDATA || join(process.env.USERPROFILE || '', 'AppData', 'Local'),
      'Temp', 'opencode', 'research', 'freetube', 'src/renderer/components/DataSettings/DataSettings.vue'),
    join(SCRIPT_DIR, 'FreeTube', 'src/renderer/components/DataSettings/DataSettings.vue'),
  ].filter(Boolean);
  for (const c of candidates) if (existsSync(c)) return c;
  return null;
}

// Brace-match a function body starting at `function NAME(`. Handles
// strings, template literals and comments. Regex literals in these
// functions contain no braces (verified against 0.26.1 source); if a future
// upstream adds one, the sanity checks in extractFunctions() will fail
// loudly instead of silently testing the wrong code.
function extractFunction(src, name) {
  const start = src.indexOf(`function ${name}(`);
  if (start === -1) return null;
  let i = src.indexOf('{', start);
  if (i === -1) return null;
  let depth = 0;
  let state = 'code'; // code | sq | dq | tpl | line | block
  for (; i < src.length; i++) {
    const ch = src[i]; const nx = src[i + 1] || '';
    if (state === 'code') {
      if (ch === "'") state = 'sq';
      else if (ch === '"') state = 'dq';
      else if (ch === '`') state = 'tpl';
      else if (ch === '/' && nx === '/') { state = 'line'; i++; }
      else if (ch === '/' && nx === '*') { state = 'block'; i++; }
      else if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) return src.slice(start, i + 1);
    } else if (state === 'sq') { if (ch === '\\') i++; else if (ch === "'") state = 'code'; }
    else if (state === 'dq') { if (ch === '\\') i++; else if (ch === '"') state = 'code'; }
    else if (state === 'tpl') { if (ch === '\\') i++; else if (ch === '`') state = 'code'; }
    else if (state === 'line') { if (ch === '\n') state = 'code'; }
    else if (state === 'block') { if (ch === '*' && nx === '/') { state = 'code'; i++; } }
  }
  return null;
}

const FUNCTION_NAMES = [
  'isChannelSubscribed', 'convertOldFreeTubeFormatToNew',
  'importFreeTubeSubscriptions', 'importCsvYouTubeSubscriptions',
  'importYouTubeSubscriptions', 'importOpmlYouTubeSubscriptions',
  'importNewPipeSubscriptions',
];
// Marker each extracted slice must contain (guards against bad slicing).
const MARKERS = {
  isChannelSubscribed: 'primaryProfile',
  convertOldFreeTubeFormatToNew: 'profile.value',
  importFreeTubeSubscriptions: 'MAIN_PROFILE_ID',
  importCsvYouTubeSubscriptions: 'splitCSVRegex',
  importYouTubeSubscriptions: 'resourceId',
  importOpmlYouTubeSubscriptions: 'xmlUrl',
  importNewPipeSubscriptions: 'www.youtube.com',
};

async function loadDomParser() {
  const requireFrom = (p) => createRequire(p);
  const attempts = [
    () => requireFrom(join(SCRIPT_DIR, 'package.json'))('jsdom'),
    process.env.FREETUBE_DIR && (() => requireFrom(join(process.env.FREETUBE_DIR, 'package.json'))('jsdom')),
  ].filter(Boolean);
  for (const attempt of attempts) {
    try { return new (attempt().JSDOM)('').window.DOMParser; } catch { /* try next */ }
  }
  return null;
}

function expectedIdsFromCsv(file) {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length < 2) throw new Error(`no data rows in ${file}`);
  return [...new Set(lines.slice(1).map((l) => l.split(',')[0].trim().replace(/^"|"$/g, '')))];
}

async function main() {
  const vuePath = findVueFile();
  if (!vuePath) {
    log('BLOCKER: DataSettings.vue not found. Set FREETUBE_VUE (or FREETUBE_DIR)');
    log('to a FreeTube checkout, e.g. a shallow clone of FreeTubeApp/FreeTube.');
    process.exit(2);
  }
  const src = readFileSync(vuePath, 'utf8');
  const slices = [];
  for (const name of FUNCTION_NAMES) {
    const body = extractFunction(src, name);
    if (!body || !body.includes(MARKERS[name])) {
      log(`BLOCKER: could not cleanly extract ${name}() from ${vuePath} (upstream layout changed?)`);
      process.exit(2);
    }
    slices.push(body);
  }
  log(`extracted ${FUNCTION_NAMES.length} import functions from ${vuePath}`);

  const DOMParser = await loadDomParser();
  if (!DOMParser && process.env.FREETUBE_SKIP_OPML !== '1') {
    log('BLOCKER: jsdom (DOMParser for OPML) not found. Run `npm install` in this dir,');
    log('or set FREETUBE_SKIP_OPML=1 to skip the OPML check.');
    process.exit(2);
  }

  const csvPath = join(FIXTURES, 'subscriptions.csv');
  if (!existsSync(csvPath)) { log(`BLOCKER: fixture not found: ${csvPath} (set FIXTURES_DIR)`); process.exit(2); }
  const expected = new Set(expectedIdsFromCsv(csvPath));
  log(`fixtures=${FIXTURES} expected=${expected.size} channels`);

  // Fresh fake profile per run; the real functions mutate
  // primaryProfile.value.subscriptions and dispatch('updateProfile', ...).
  function makeContext() {
    const ctx = {
      console,
      MAIN_PROFILE_ID: 'allChannels', // src/constants.js:249 in 0.26.1
      primaryProfile: { value: { subscriptions: [] } },
      profileList: { value: [] },
      store: { commit() {}, dispatch() {} },
      t: (key) => key,
      showToast() {},
      deepCopy: (v) => JSON.parse(JSON.stringify(v)),
      getRandomColor: () => ({ value: '#000000' }),
      calculateColorLuminance: () => '#ffffff',
      URL, // used by OPML/NewPipe importers
      setTimeout, // progress-bar commits are stubbed anyway
    };
    if (DOMParser) ctx.DOMParser = DOMParser;
    vm.createContext(ctx);
    vm.runInContext(slices.join('\n'), ctx, { filename: 'DataSettings-extracted.js' });
    return ctx;
  }

  function runParser(fnName, arg) {
    const ctx = makeContext();
    ctx[fnName](arg);
    return new Set(ctx.primaryProfile.value.subscriptions.map((s) => s.id));
  }
  function setsEqual(a, b) { return a.size === b.size && [...a].every((x) => b.has(x)); }

  const required = [
    ['csv', 'subscriptions.csv', 'importCsvYouTubeSubscriptions', (t) => t],
    ['opml', 'youtube-subscriptions.opml', 'importOpmlYouTubeSubscriptions', (t) => t],
    ['newpipe', 'newpipe-subscriptions.json', 'importNewPipeSubscriptions', (t) => JSON.parse(t)],
    ['freetube-db', 'freetube-subscriptions.db', 'importFreeTubeSubscriptions', (t) => t],
  ];
  const reportOnly = [
    ['youtube-subscriptions.json (dispatch: .subscriptions? NewPipe : YouTube)', 'youtube-subscriptions.json'],
    ['youtube-takeout-subscriptions.json (dispatch: .subscriptions? NewPipe : YouTube)', 'youtube-takeout-subscriptions.json'],
  ];

  let failures = 0;
  for (let i = 0; i < required.length; i++) {
    const [name, file, fn, adapt] = required[i];
    if (name === 'opml' && !DOMParser) { log(`[${i + 1}/${required.length}] ${name}: SKIPPED (FREETUBE_SKIP_OPML=1)`); continue; }
    const p = join(FIXTURES, file);
    try {
      if (!existsSync(p)) throw new Error(`fixture missing: ${p}`);
      const got = runParser(fn, adapt(readFileSync(p, 'utf8')));
      if (setsEqual(got, expected)) {
        log(`[${i + 1}/${required.length}] ${name}: PASS (${got.size} ids)`);
      } else {
        failures++;
        log(`[${i + 1}/${required.length}] ${name}: FAIL expected=${expected.size} got=${got.size}` +
          ` missing=${[...expected].filter((x) => !got.has(x)).length} extra=${[...got].filter((x) => !expected.has(x)).length}`);
      }
    } catch (err) {
      failures++;
      log(`[${i + 1}/${required.length}] ${name}: ERROR ${err.message}`);
    }
  }

  for (const [label, file] of reportOnly) {
    const p = join(FIXTURES, file);
    if (!existsSync(p)) { log(`report-only ${label}: fixture not present, skipped`); continue; }
    try {
      const text = readFileSync(p, 'utf8');
      const json = JSON.parse(text);
      const got = Array.isArray(json) && !(json.subscriptions)
        ? runParser('importYouTubeSubscriptions', json)
        : runParser('importNewPipeSubscriptions', json);
      log(`report-only ${label}: parsed=${got.size} matchesExpected=${setsEqual(got, expected)} (WARN-only, see header)`);
    } catch (err) {
      log(`report-only ${label}: WARN could not parse with FreeTube importers: ${err.message}`);
    }
  }

  log(`done in ${((Date.now() - t0) / 1000).toFixed(1)}s failures=${failures}`);
  process.exit(failures ? 1 : 0);
}

main().catch((err) => { log(`ERROR ${err.stack || err.message}`); process.exit(2); });
