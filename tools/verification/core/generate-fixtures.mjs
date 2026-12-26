#!/usr/bin/env node
/*
 * Generate every download format from fixture-channels.json using the real
 * built exporter (build/exporter.js), writing to <repo>/verification-out/.
 *
 * No dependencies. The exporter IIFE is evaluated in a vm context and the
 * serializers are read from globalThis.YouTubeSubscriptionsExporter.
 * A fixed exportedAt date is passed to the two date-taking formatters so
 * the outputs are byte-for-byte deterministic across runs.
 *
 * Usage:  npm run build   (once, or whenever src/exporter.ts changes)
 *         node tools/verification/core/generate-fixtures.mjs
 */
import { readFileSync, writeFileSync, mkdirSync, statSync, existsSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, '..', '..', '..');
const exporterPath = join(repoRoot, 'build', 'exporter.js');
// LIVE_FIXTURES=1 switches to live-channels.json (real public channels for
// clients that must fetch channel metadata to retain an import) and writes
// to verification-out-live/ instead.
const liveMode = process.env.LIVE_FIXTURES === '1';
const fixturePath = join(scriptDir, liveMode ? 'live-channels.json' : 'fixture-channels.json');
const outDir = join(repoRoot, liveMode ? 'verification-out-live' : 'verification-out');

// Fixed date => deterministic yt-dlp-batch.txt header and rich JSON envelope.
const FIXED_DATE = new Date('2026-01-15T12:00:00.000Z');

function fail(message) {
  console.error(`ERROR: ${message}`);
  process.exit(1);
}

function stamp(date) {
  return date.toISOString().replace('T', ' ').slice(0, 19);
}

function fmtDuration(ms) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s`;
}

function loadExporter() {
  if (!existsSync(exporterPath)) {
    fail(`${exporterPath} not found — run \`npm run build\` first.`);
  }
  const srcStat = statSync(join(repoRoot, 'src', 'exporter.ts'));
  const buildStat = statSync(exporterPath);
  if (srcStat.mtime > buildStat.mtime) {
    console.log(
      `WARNING: src/exporter.ts (${stamp(srcStat.mtime)}) is newer than build/exporter.js ` +
        `(${stamp(buildStat.mtime)}) — run \`npm run build\` for up-to-date formats; continuing with the existing build.`,
    );
  }
  const code = readFileSync(exporterPath, 'utf8');
  const sandbox = { console, setTimeout, clearTimeout };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: exporterPath });
  const api = sandbox.YouTubeSubscriptionsExporter || sandbox.globalThis.YouTubeSubscriptionsExporter;
  if (!api || typeof api !== 'object') {
    fail('build/exporter.js did not assign globalThis.YouTubeSubscriptionsExporter.');
  }
  return api;
}

function loadFixture() {
  const channels = JSON.parse(readFileSync(fixturePath, 'utf8'));
  if (!Array.isArray(channels) || channels.length === 0) {
    fail(`Fixture ${fixturePath} must be a non-empty JSON array of channels.`);
  }
  const idRe = /^UC[A-Za-z0-9_-]{22}$/;
  for (const [i, c] of channels.entries()) {
    if (!idRe.test(c.id || '')) {
      fail(`Fixture channel #${i + 1} has an invalid id (want UC + 22 chars [A-Za-z0-9_-]): ${JSON.stringify(c.id)}`);
    }
    for (const key of ['channel', 'title', 'channel_url', 'uploader_id', 'channel_follower_count']) {
      if (!(key in c)) fail(`Fixture channel ${c.id} is missing field "${key}".`);
    }
    if (c.channel_url !== `https://www.youtube.com/channel/${c.id}`) {
      fail(`Fixture channel ${c.id} has channel_url ${JSON.stringify(c.channel_url)} not matching its id.`);
    }
  }
  return channels;
}

function main() {
  const started = new Date();
  const api = loadExporter();
  const channels = loadFixture();

  // filename -> [function name, how to call with (channels)]
  // Give clipboard outputs and the Markdown table distinct fixture names
  // so all 16 options can be checked independently.
  const jobs = [
    ['subscriptions.tsv', 'formatSubscriptionsText', (chs) => api.formatSubscriptionsText(chs)],
    ['subscription-urls.txt', 'formatSubscriptionsUrls', (chs) => api.formatSubscriptionsUrls(chs)],
    ['youtube-subscriptions-table.md', 'formatMarkdownTable', (chs) => api.formatMarkdownTable(chs)],
    ['subscriptions.csv', 'formatSubscriptionsCsv', (chs) => api.formatSubscriptionsCsv(chs)],
    ['subscriptions-extended.csv', 'formatSubscriptionsCsvExtended', (chs) => api.formatSubscriptionsCsvExtended(chs)],
    ['youtube-subscriptions.opml', 'formatSubscriptionsOpml', (chs) => api.formatSubscriptionsOpml(chs)],
    ['youtube-subscriptions-noshorts.opml', 'formatSubscriptionsOpml', (chs) => api.formatSubscriptionsOpml(chs, { noShorts: true })],
    ['newpipe-subscriptions.json', 'formatNewPipeJson', (chs) => api.formatNewPipeJson(chs)],
    ['youtube-subscriptions.json', 'formatRichJson', (chs) => api.formatRichJson(chs, FIXED_DATE)],
    ['youtube-subscriptions.jsonl', 'formatRichJsonl', (chs) => api.formatRichJsonl(chs)],
    ['youtube-subscriptions.md', 'formatMarkdownList', (chs) => api.formatMarkdownList(chs)],
    ['yt-dlp-batch.txt', 'formatBatchTxt', (chs) => api.formatBatchTxt(chs, FIXED_DATE)],
    ['freetube-subscriptions.db', 'formatFreeTubeDb', (chs) => api.formatFreeTubeDb(chs)],
    ['youtube-takeout-subscriptions.json', 'formatTakeoutJson', (chs) => api.formatTakeoutJson(chs)],
    ['invidious-subscriptions.json', 'formatInvidiousJson', (chs) => api.formatInvidiousJson(chs)],
    ['youtube-subscriptions.html', 'formatNetscapeBookmarks', (chs) => api.formatNetscapeBookmarks(chs)],
  ];

  const missing = [...new Set(jobs.map(([, fn]) => fn))].filter((fn) => typeof api[fn] !== 'function');
  if (missing.length) {
    fail(`build/exporter.js is missing formatter(s): ${missing.join(', ')} — run \`npm run build\`.`);
  }

  mkdirSync(outDir, { recursive: true });
  const total = jobs.length;
  let done = 0;
  let failed = 0;
  let totalBytes = 0;

  for (const [filename, fnName, run] of jobs) {
    try {
      const content = run(channels);
      if (typeof content !== 'string') fail(`${fnName} returned ${typeof content}, expected string.`);
      writeFileSync(join(outDir, filename), content, 'utf8');
      const bytes = Buffer.byteLength(content, 'utf8');
      totalBytes += bytes;
      done += 1;
      const elapsed = Date.now() - started.getTime();
      const rate = elapsed > 0 ? done / (elapsed / 1000) : done;
      const etaMs = rate > 0 ? ((total - done) / rate) * 1000 : 0;
      const etaTime = new Date(Date.now() + etaMs);
      console.log(
        `${stamp(new Date())} | ${done}/${total} (${((done / total) * 100).toFixed(1)}%) | ` +
          `${filename} via ${fnName} (${bytes} bytes) | elapsed ${fmtDuration(elapsed)} | ` +
          `ETA ${fmtDuration(etaMs)} (${stamp(etaTime)}) | failed ${failed}`,
      );
    } catch (err) {
      failed += 1;
      done += 1;
      console.error(`FAILED ${filename} via ${fnName}: ${err && err.message ? err.message : err}`);
    }
  }

  const ended = new Date();
  console.log(
    `Done ${stamp(ended)} | started ${stamp(started)} | duration ${fmtDuration(ended - started)} | ` +
      `succeeded ${total - failed}/${total}, failed ${failed} | ${totalBytes} bytes across ${total - failed} files in ${outDir}`,
  );
  if (failed > 0) process.exit(1);
}

main();
