'use strict';
/*
 * Live integration test against youtube.com/feed/channels.
 * Skipped unless YSE_COOKIES_TXT (Netscape cookies.txt) is set, e.g.:
 *   yt-dlp --cookies-from-browser firefox --cookies cookies.txt \
 *     --simulate --playlist-end 1 https://www.youtube.com/feed/channels
 * Optionally set YSE_ORACLE_JSONL to a yt-dlp --dump-json subscriptions.jsonl
 * to compare channel ID/title sets exactly. Never commit a cookies.txt.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const exporter = require('../youtube-subscriptions-exporter/exporter.js');

function parseCookiesTxt(path) {
  const cookies = [];
  for (const line of fs.readFileSync(path, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    let domain = line;
    let httpOnly = false;
    if (domain.startsWith('#')) {
      if (!domain.startsWith('#HttpOnly_')) continue;
      domain = domain.slice('#HttpOnly_'.length);
      httpOnly = true;
    }
    const f = domain.split('\t');
    if (f.length < 7) continue;
    cookies.push({
      name: f[5], value: f.slice(6).join('\t'), domain: f[0], path: f[2],
      secure: f[3] === 'TRUE', expires: Number(f[4]) || 0, httpOnly,
    });
  }
  return cookies;
}

function cookieHeaderFor(allCookies, url) {
  const host = new URL(url).hostname;
  const now = Math.floor(Date.now() / 1000);
  return allCookies
    .filter((c) => {
      if (c.expires && c.expires <= now) return false;
      const d = c.domain.replace(/^\./, '');
      return host === d || host.endsWith('.' + d);
    })
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
}

const cookiesPath = process.env.YSE_COOKIES_TXT;
const skip = !cookiesPath;

test('live feed/channels export matches yt-dlp oracle', { skip, timeout: 180000 }, async (t) => {
  const allCookies = parseCookiesTxt(cookiesPath);
  const youtubeCookies = allCookies.filter(
    (c) => c.domain === 'youtube.com' || c.domain.endsWith('.youtube.com'),
  );
  t.diagnostic(`loaded ${allCookies.length} cookies (${youtubeCookies.length} for youtube.com)`);

  const fetchFn = (url, opts = {}) => {
    const { credentials, ...rest } = opts;
    return fetch(url, {
      ...rest,
      headers: { ...(opts.headers || {}), Cookie: cookieHeaderFor(allCookies, url) },
    });
  };

  const start = Date.now();
  const subs = await exporter.exportSubscriptions({
    cookies: async () => youtubeCookies,
    fetchFn,
    onProgress: ({ page, fetched, totalSubscriptions, etaMs }) => {
      const elapsed = ((Date.now() - start) / 1000).toFixed(1);
      const totalDisplay = totalSubscriptions != null ? `${fetched}/${totalSubscriptions}` : `${fetched}`;
      const etaDisplay = etaMs != null ? ` | ETA ${Math.ceil(etaMs / 1000)}s` : '';
      t.diagnostic(`${new Date().toISOString()} | page ${page} | ${totalDisplay} unique channels | elapsed ${elapsed}s${etaDisplay}`);
    },
  });

  const oraclePath = process.env.YSE_ORACLE_JSONL;
  if (oraclePath) {
    const oracle = new Map();
    for (const line of fs.readFileSync(oraclePath, 'utf8').split(/\r?\n/)) {
      if (!line.trim()) continue;
      const o = JSON.parse(line);
      if (o.id && !oracle.has(o.id)) oracle.set(o.id, o.channel || o.title);
    }
    const mine = new Map(subs.map((s) => [s.id, s.title]));
    const missing = [...oracle.keys()].filter((id) => !mine.has(id));
    const extra = [...mine.keys()].filter((id) => !oracle.has(id));
    const titleMismatches = [...oracle.keys()]
      .filter((id) => mine.has(id) && mine.get(id) !== oracle.get(id))
      .map((id) => `${id}: oracle=${JSON.stringify(oracle.get(id))} mine=${JSON.stringify(mine.get(id))}`);
    t.diagnostic(`oracle=${oracle.size} mine=${mine.size} missing=${missing.length} extra=${extra.length} titleMismatches=${titleMismatches.length}`);
    assert.deepEqual({ missing, extra, titleMismatches }, { missing: [], extra: [], titleMismatches: [] });
  } else {
    t.diagnostic(`exported ${subs.length} channels`);
    assert.ok(subs.length > 0);
  }
});
