import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import * as exporter from '../src/exporter';
import { EN_FALLBACK } from '../src/i18n';
import formatOptions from '../src/format-options.json';

test('format labels omit six reader suffixes and match embedded file versions', () => {
  assert.equal(new Set(formatOptions.map(o => o.value)).size, 16);
  assert.deepEqual(formatOptions.map(o => o.labelKey).sort(), Object.keys(EN_FALLBACK).filter(k => k.startsWith('fmt')).sort());
  const versions = new Map(formatOptions.map(o => [o.value, o.version]));
  const plain = new Set(['text', 'csv-extended', 'richjson', 'jsonl', 'markdown-list', 'markdown-table']);
  for (const [value, version] of versions) {
    if (plain.has(value)) assert.equal(version, undefined);
    else assert.match(version ?? '', /\d+\.\d+/);
  }
  assert.equal(versions.get('newpipe'), 'v' + JSON.parse(exporter.formatNewPipeJson([])).app_version);
  for (const noShorts of [false, true]) {
    const xml = exporter.formatSubscriptionsOpml([], { noShorts });
    const version = xml.match(/<opml version="([^"]+)"/)?.[1];
    assert.ok(version);
    assert.equal(versions.get(noShorts ? 'opml-noshorts' : 'opml'), 'v' + version);
  }
});

const channel = (id, title, extra = {}) => ({
  channelId: id,
  title: { simpleText: title },
  thumbnail: { thumbnails: [{ url: `https://yt3.example/${id}.jpg`, width: 88, height: 88 }] },
  ...extra,
});

const page1Data = {
  responseContext: { visitorData: 'visitor123' },
  contents: {
    twoColumnBrowseResultsRenderer: {
      tabs: [{
        tabRenderer: {
          selected: true,
          expandedText: { simpleText: '3 subscriptions' },
          content: {
            sectionListRenderer: {
              contents: [
                {
                  itemSectionRenderer: {
                    contents: [
                      {
                        channelRenderer: channel('UCaaa', 'Alpha Channel', {
                          title: { runs: [{ text: 'Alpha Channel' }] },
                          subscriberCountText: { simpleText: '3.3M subscribers' },
                          videoCountText: { simpleText: '123 videos' },
                          descriptionSnippet: { runs: [{ text: 'About alpha' }] },
                          navigationEndpoint: { browseEndpoint: { canonicalBaseUrl: '/@AlphaChannel' } },
                        }),
                      },
                      { channelRenderer: channel('UCbbb', 'beta') },
                    ],
                  },
                },
                { continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: 'TOKEN1' } } } },
              ],
            },
          },
        },
      }],
    },
  },
};

const page2Data = {
  responseContext: { visitorData: 'visitor456' },
  onResponseReceivedActions: [{
    appendContinuationItemsAction: {
      continuationItems: [
        {
          itemSectionRenderer: {
            contents: [
              { channelRenderer: channel('UCaaa', 'Alpha Channel') },
              { channelRenderer: channel('UCccc', 'Gamma') },
            ],
          },
        },
        { continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: 'TOKEN2' } } } },
      ],
    },
  }],
};

const guideData = {
  items: [{
    guideSectionRenderer: {
      items: [
        {
          guideEntryRenderer: {
            formattedTitle: { runs: [{ text: 'Home' }] },
            navigationEndpoint: { browseEndpoint: { browseId: 'FEwhat_to_watch' } },
          },
        },
        {
          guideCollapsibleSectionEntryRenderer: {
            headerEntry: {
              guideEntryRenderer: { formattedTitle: { runs: [{ text: 'Subscriptions' }] } },
            },
            sectionItems: [
              {
                guideEntryRenderer: {
                  formattedTitle: { runs: [{ text: 'Alpha Channel' }] },
                  navigationEndpoint: { browseEndpoint: { browseId: 'UCaaa' } },
                },
              },
              {
                guideCollapsibleEntryRenderer: {
                  expandableItems: [
                    {
                      guideEntryRenderer: {
                        formattedTitle: { runs: [{ text: 'beta' }] },
                        navigationEndpoint: { browseEndpoint: { browseId: 'UCbbb' } },
                      },
                    },
                    {
                      guideEntryRenderer: {
                        formattedTitle: { runs: [{ text: 'Gamma' }] },
                        navigationEndpoint: { commandMetadata: { webCommandMetadata: { url: '/channel/UCccc' } } },
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      ],
    },
  }],
};

const ytcfg = {
  INNERTUBE_API_KEY: 'test-key',
  INNERTUBE_CLIENT_VERSION: '2.20260101.00.00',
  INNERTUBE_CONTEXT: { client: { clientName: 'WEB', clientVersion: '2.20260101.00.00', visitorData: 'visitor123' } },
  VISITOR_DATA: 'visitor123',
  LOGGED_IN: true,
};

test('Unicode handles with digits are preserved without becoming subscriber counts', () => {
  const [first, second] = exporter.collectChannels([
    { channelRenderer: channel('UCfirst', 'First', {
      subscriberCountText: { simpleText: '@東京123' },
      videoCountText: { simpleText: '42K subscribers' },
    }) },
    { channelRenderer: channel('UCsecond', 'Second', {
      navigationEndpoint: { browseEndpoint: { canonicalBaseUrl: '/@caf%C3%A9' } },
    }) },
  ]);
  assert.equal(first.uploader_id, '@東京123');
  assert.equal(first.channel_follower_count, 42000);
  assert.equal(first.playlist_count, null);
  assert.equal(second.uploader_id, '@café');
});

test('parseCount', () => {
  assert.equal(exporter.parseCount('3.3M subscribers'), 3300000);
  assert.equal(exporter.parseCount('1,234 subscribers'), 1234);
  assert.equal(exporter.parseCount('12K videos'), 12000);
  assert.equal(exporter.parseCount(null), null);
  assert.equal(exporter.parseCount('no numbers'), null);
});

test('parseCount handles localized counts', () => {
  assert.equal(exporter.parseCount('3,3 Mio. Abonnenten'), 3300000); // de decimal comma + Mio.
  assert.equal(exporter.parseCount('147.000 Abonnenten'), 147000); // de thousands dot
  assert.equal(exporter.parseCount('1.2万 subscribers'), 12000); // ja 10^4
  assert.equal(exporter.parseCount('3億 subscribers'), 300000000); // ja 10^8
  assert.equal(exporter.parseCount('1,234 subscribers'), 1234);
  assert.equal(exporter.parseCount('12K videos'), 12000);
});

test('findTotalSubscriptions and guide counting work on localized payloads', () => {
  const deData = JSON.parse(JSON.stringify(page1Data));
  deData.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.expandedText =
    { simpleText: '454 Abonnements' };
  assert.equal(exporter.findTotalSubscriptions(deData), 454);

  const jaData = JSON.parse(JSON.stringify(page1Data));
  jaData.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.expandedText =
    { simpleText: '454 件の登録者' };
  assert.equal(exporter.findTotalSubscriptions(jaData), 454);

  // Localized guide header ('Abonnements'): single candidate is accepted.
  const guideDe = JSON.parse(JSON.stringify(guideData));
  guideDe.items[0].guideSectionRenderer.items[1]
    .guideCollapsibleSectionEntryRenderer.headerEntry.guideEntryRenderer.formattedTitle =
    { runs: [{ text: 'Abonnements' }] };
  assert.equal(exporter.countGuideSubscriptions(guideDe), 3);

  // Multiple unnamed candidates: ambiguous -> unknown (never invent a total).
  const guideMulti = JSON.parse(JSON.stringify(guideDe));
  guideMulti.items[0].guideSectionRenderer.items.push({
    guideCollapsibleSectionEntryRenderer: {
      headerEntry: { guideEntryRenderer: { formattedTitle: { runs: [{ text: 'Playlists' }] } } },
      sectionItems: [{
        guideEntryRenderer: {
          formattedTitle: { runs: [{ text: 'Someone' }] },
          navigationEndpoint: { browseEndpoint: { browseId: 'UCzzzzzzzzzzzzzzzzzzzzzz' } },
        },
      }],
    },
  });
  assert.equal(exporter.countGuideSubscriptions(guideMulti), null);
});

test('extractYtInitialData handles var form with braces inside strings', () => {
  const html = `<script>var ytInitialData = {"note":"} tricky {","x":1};</script>`;
  assert.deepEqual(exporter.extractYtInitialData(html), { note: '} tricky {', x: 1 });
});

test('extractYtcfg skips non-config ytcfg.set calls', () => {
  const html =
    `<script>ytcfg.set(function(){ return {not: "json"}; });</script>` +
    `<script>ytcfg.set({"INNERTUBE_API_KEY":"k","INNERTUBE_CONTEXT":{"client":{}}});</script>`;
  assert.equal(exporter.extractYtcfg(html).INNERTUBE_API_KEY, 'k');
});

test('exportSubscriptions pages, dedupes and normalizes channels', async () => {
  const calls = [];
  const html =
    `<script id="yt-initial-data">${JSON.stringify(page1Data)}</script>` +
    `<script>ytcfg.set(${JSON.stringify(ytcfg)});</script>`;
  const fetchFn = async (url, opts) => {
    calls.push({ url, opts });
    if (url.startsWith('https://www.youtube.com/feed/channels')) {
      return { ok: true, status: 200, text: async () => html };
    }
    return { ok: true, status: 200, json: async () => page2Data };
  };
  const cookies = [
    { name: 'LOGIN_INFO', value: 'login', domain: '.youtube.com' },
    { name: 'SAPISID', value: 'sapisid-value', domain: '.youtube.com' },
  ];
  const progress = [];
  const delays = [];
  const subs = await exporter.exportSubscriptions({
    cookies,
    fetchFn,
    sleepFn: async (ms) => { delays.push(ms); },
    onProgress: (p) => progress.push(p),
  });

  assert.deepEqual(subs.map((s) => s.id), ['UCaaa', 'UCbbb', 'UCccc']);
  assert.equal(subs[0].channel_follower_count, 3300000);
  assert.equal(subs[0].playlist_count, 123);
  assert.equal(subs[0].uploader_id, '@AlphaChannel');
  assert.equal(subs[0].uploader_url, 'https://www.youtube.com/@AlphaChannel');
  assert.equal(subs[0].channel_url, 'https://www.youtube.com/channel/UCaaa');
  assert.equal(subs[0].thumbnails[0].url, 'https://yt3.example/UCaaa.jpg');
  assert.equal(subs[1].channel_follower_count, null);

  // Tab metadata already supplied the total, so no guide pre-flight request was made.
  assert.match(calls[1].url, /youtubei\/v1\/browse\?key=test-key/);
  assert.equal(JSON.parse(calls[1].opts.body).continuation, 'TOKEN1');
  assert.equal(JSON.parse(calls[1].opts.body).context.client.visitorData, 'visitor123');
  assert.match(calls[1].opts.headers.Authorization, /^SAPISIDHASH \d+_[0-9a-f]{40}$/);
  assert.deepEqual(progress.map((p) => p.fetched), [2, 3, 3]);
  assert.deepEqual(progress.map((p) => p.totalSubscriptions), [3, 3, 3]);
  assert.equal(progress[2].etaMs, 0);
  assert.equal(exporter.findTotalSubscriptions(page1Data), 3);
  assert.deepEqual(delays, [750, 750]);

  assert.equal(
    exporter.formatSubscriptionsText(subs),
    [
      'Alpha Channel\thttps://www.youtube.com/channel/UCaaa',
      'beta\thttps://www.youtube.com/channel/UCbbb',
      'Gamma\thttps://www.youtube.com/channel/UCccc',
    ].join('\n'),
  );
});

test('retries transient failures with backoff and honours Retry-After', async () => {
  const html =
    `<script id="yt-initial-data">${JSON.stringify(page1Data)}</script>` +
    `<script>ytcfg.set(${JSON.stringify(ytcfg)});</script>`;
  const delays = [];
  let pageAttempts = 0;
  let contAttempts = 0;
  const fetchFn = async (url) => {
    if (url.startsWith('https://www.youtube.com/feed/channels')) {
      pageAttempts++;
      if (pageAttempts < 3) throw new Error('network down');
      return { ok: true, status: 200, text: async () => html };
    }
    contAttempts++;
    if (contAttempts === 1) {
      return {
        ok: false,
        status: 429,
        headers: { get: (n) => (n.toLowerCase() === 'retry-after' ? '2' : null) },
      };
    }
    return { ok: true, status: 200, json: async () => page2Data };
  };
  const subs = await exporter.exportSubscriptions({
    cookies: [
      { name: 'LOGIN_INFO', value: 'login', domain: '.youtube.com' },
      { name: 'SAPISID', value: 'sapisid-value', domain: '.youtube.com' },
    ],
    fetchFn,
    sleepFn: async (ms) => { delays.push(ms); },
  });
  assert.deepEqual(subs.map((s) => s.id), ['UCaaa', 'UCbbb', 'UCccc']);
  assert.equal(pageAttempts, 3);
  assert.equal(contAttempts, 3);
  // page retries: 750, 1500 · pacing before continuation: 750 · 429 Retry-After: 2000 · pacing: 750
  // (tab metadata supplies the total here, so no guide pre-flight request/delay occurs)
  assert.deepEqual(delays, [750, 1500, 750, 2000, 750]);
});

test('guide preflight supplies total when page has none', async () => {
  const dataNoTotal = JSON.parse(JSON.stringify(page1Data));
  delete dataNoTotal.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.expandedText;
  assert.equal(exporter.findTotalSubscriptions(dataNoTotal), null);
  assert.equal(exporter.countGuideSubscriptions(guideData), 3);

  const html =
    `<script id="yt-initial-data">${JSON.stringify(dataNoTotal)}</script>` +
    `<script>ytcfg.set(${JSON.stringify(ytcfg)});</script>`;
  const urls = [];
  const delays = [];
  const progress = [];
  const subs = await exporter.exportSubscriptions({
    cookies: [
      { name: 'LOGIN_INFO', value: 'login', domain: '.youtube.com' },
      { name: 'SAPISID', value: 'sapisid-value', domain: '.youtube.com' },
    ],
    fetchFn: async (url) => {
      urls.push(url);
      if (url.startsWith('https://www.youtube.com/feed/channels')) {
        return { ok: true, status: 200, text: async () => html };
      }
      if (url.includes('/youtubei/v1/guide')) {
        return { ok: true, status: 200, json: async () => guideData };
      }
      return { ok: true, status: 200, json: async () => page2Data };
    },
    sleepFn: async (ms) => { delays.push(ms); },
    onProgress: (p) => progress.push(p),
  });

  assert.deepEqual(subs.map((s) => s.id), ['UCaaa', 'UCbbb', 'UCccc']);
  assert.deepEqual(progress.map((p) => p.totalSubscriptions), [3, 3, 3]);
  assert.deepEqual(delays, [750, 750, 750]);
  assert.match(urls[1], /\/youtubei\/v1\/guide\?key=test-key/);
});

test('export formats: urls, csv, opml, newpipe, takeout', () => {
  const channels = [
    {
      id: 'UCccc',
      title: 'Gamma, "Quoted" & <Co>',
      channel: 'Gamma, "Quoted" & <Co>',
      channel_url: 'https://www.youtube.com/channel/UCccc',
      description: 'gamma desc',
      thumbnails: [{ url: 'https://img.example/g.jpg' }],
    },
    {
      id: 'UCaaa',
      title: 'Alpha Channel',
      channel: 'Alpha Channel',
      channel_url: 'https://www.youtube.com/channel/UCaaa',
      description: 'About alpha',
      thumbnails: [{ url: 'https://img.example/a.jpg', width: 88, height: 88 }],
    },
  ];

  assert.equal(
    exporter.formatSubscriptionsUrls(channels),
    'https://www.youtube.com/channel/UCaaa\nhttps://www.youtube.com/channel/UCccc',
  );

  const csvLines = exporter.formatSubscriptionsCsv(channels).split('\n');
  assert.equal(csvLines[0], 'Channel Id,Channel Url,Channel Title');
  assert.equal(csvLines[1], 'UCaaa,https://www.youtube.com/channel/UCaaa,Alpha Channel');
  assert.equal(csvLines[2], 'UCccc,https://www.youtube.com/channel/UCccc,"Gamma, ""Quoted"" & <Co>"');

  const opml = exporter.formatSubscriptionsOpml(channels);
  assert.match(opml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(opml, /<outline type="rss" text="Alpha Channel" title="Alpha Channel" xmlUrl="https:\/\/www\.youtube\.com\/feeds\/videos\.xml\?channel_id=UCaaa" htmlUrl="https:\/\/www\.youtube\.com\/channel\/UCaaa" \/>/);
  assert.ok(opml.includes('Gamma, &quot;Quoted&quot; &amp; &lt;Co&gt;'));
  assert.ok(opml.trimEnd().endsWith('</opml>'));

  const newPipe = JSON.parse(exporter.formatNewPipeJson(channels));
  assert.equal(newPipe.app_version, '0.29.3');
  assert.equal(newPipe.app_version_int, 1017);
  assert.deepEqual(newPipe.subscriptions[0], {
    service_id: 0,
    url: 'https://www.youtube.com/channel/UCaaa',
    name: 'Alpha Channel',
  });
  assert.equal(newPipe.subscriptions.length, 2);

  const takeout = JSON.parse(exporter.formatTakeoutJson(channels));
  assert.equal(takeout.length, 2);
  assert.equal(takeout[0].kind, 'youtube#subscription');
  assert.equal(takeout[0].snippet.channelId, 'UCaaa');
  assert.equal(takeout[0].snippet.resourceId.channelId, 'UCaaa');
  assert.equal(takeout[0].snippet.resourceId.kind, 'youtube#channel');
  assert.equal(takeout[0].snippet.title, 'Alpha Channel');
  assert.equal(takeout[0].snippet.description, 'About alpha');
  assert.equal(takeout[0].snippet.thumbnails.default.url, 'https://img.example/a.jpg');
  assert.equal(takeout[0].snippet.thumbnails.high.url, 'https://img.example/a.jpg');

  const freeTubeText = exporter.formatFreeTubeDb(channels);
  assert.ok(freeTubeText.endsWith('\n'));
  const freeTubeProfile = JSON.parse(freeTubeText.split('\n')[0]);
  assert.deepEqual(Object.keys(freeTubeProfile), ['_id', 'name', 'bgColor', 'textColor', 'subscriptions']);
  assert.equal(freeTubeProfile._id, 'allChannels');
  assert.equal(freeTubeProfile.name, 'All Channels');
  assert.deepEqual(freeTubeProfile.subscriptions[0], {
    id: 'UCaaa',
    name: 'Alpha Channel',
    thumbnail: 'https://img.example/a.jpg',
  });
  assert.equal(freeTubeProfile.subscriptions.length, 2);

  assert.deepEqual(JSON.parse(exporter.formatInvidiousJson(channels)), {
    subscriptions: ['UCaaa', 'UCccc'],
  });
});

test('tier1+tier2 serializers: downloads, hygiene and escaping', () => {
  const uc = (ch: string) => `UC${ch.repeat(22)}`;
  const mk = (id: string, title: string, extra: any = {}) => ({
    id,
    channel: title,
    title,
    channel_url: `https://www.youtube.com/channel/${id}`,
    uploader_id: null,
    uploader_url: null,
    channel_follower_count: null,
    playlist_count: null,
    description: null,
    thumbnails: [],
    channel_is_verified: null,
    ...extra,
  });
  const tricky: any[] = [
    mk(uc('a'), '=SUM(A1:A2) "Quoted", Inc.', {
      uploader_id: '@ada',
      uploader_url: 'https://www.youtube.com/@ada',
      channel_follower_count: 1234,
    }),
    mk(uc('b'), "Line1\nLine2 | pipe [bracket] & <Co> 'apos'"),
    mk(uc('c'), '@starts-with-at', { uploader_id: '@bob', channel_follower_count: 0 }),
  ];
  const fixedDate = new Date('2026-01-15T12:00:00Z');

  // Strict Takeout CSV: canonical header, RFC4180 quoting, formula guard on titles.
  const csv = exporter.formatSubscriptionsCsv(tricky);
  const csvLines = csv.split('\n');
  assert.equal(csvLines[0], 'Channel Id,Channel Url,Channel Title');
  assert.ok(csvLines.some((l) => l.includes(`"'=SUM(A1:A2) ""Quoted"", Inc."`)), csv);
  assert.ok(csvLines.some((l) => l.endsWith(`,'@starts-with-at`)), csv);

  // Extended CSV: BOM, extra columns, handle guarded.
  const ext = exporter.formatSubscriptionsCsvExtended(tricky);
  assert.ok(ext.startsWith('\uFEFFChannel Id,Channel Url,Channel Title,Handle,Subscribers\n'), ext.slice(0, 60));
  assert.ok(ext.includes(`'@ada,1234`) || ext.includes(`'@ada",1234`), ext);
  assert.ok(ext.includes(`'@bob,0`) || ext.includes(`'@bob",0`), ext);

  // OPML 2.0: wrapper, escaping incl. apos, newline-stripped titles, UC feed URLs.
  const opml = exporter.formatSubscriptionsOpml(tricky);
  assert.ok(opml.includes('<opml version="2.0">'));
  assert.ok(opml.includes('<outline text="YouTube Subscriptions" title="YouTube Subscriptions">'));
  assert.ok(opml.includes('&apos;apos&apos;'), opml);
  assert.ok(opml.includes(`xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=${uc('a')}"`));
  assert.ok(!opml.includes('Line1\nLine2'));
  assert.equal((opml.match(/<outline type="rss"/g) || []).length, 3);

  // OPML no-Shorts: UULF playlist feeds (undocumented convention, slice(2)).
  const opmlNs = exporter.formatSubscriptionsOpml(tricky, { noShorts: true });
  assert.ok(opmlNs.includes(`playlist_id=UULF${'a'.repeat(22)}`), opmlNs);

  // yt-dlp batch: dated header comment, per-channel comment + URL, titles sanitized.
  const batch = exporter.formatBatchTxt(tricky, fixedDate);
  const batchLines = batch.split('\n');
  assert.equal(batchLines[0], '# Exported by YouTube Subscriptions Exporter (2026-01-15)');
  assert.ok(batchLines.includes(`# =SUM(A1:A2) "Quoted", Inc. (@ada)`), batch);
  const urlLines = batchLines.filter((l) => l.startsWith('https://www.youtube.com/channel/'));
  assert.equal(urlLines.length, 3);
  assert.ok(!batchLines.includes('Line2 | pipe [bracket] & <Co> \'apos\''));

  // Rich JSON envelope + records.
  const rich = JSON.parse(exporter.formatRichJson(tricky, fixedDate));
  assert.equal(rich.exportedAt, '2026-01-15T12:00:00.000Z');
  assert.equal(rich.source, 'youtube-subscriptions-exporter');
  assert.equal(rich.count, 3);
  const recA = rich.channels.find((r: any) => r.channelId === uc('a'));
  assert.equal(recA.handle, '@ada');
  assert.equal(recA.handleUrl, 'https://www.youtube.com/@ada');
  assert.equal(recA.rssUrl, `https://www.youtube.com/feeds/videos.xml?channel_id=${uc('a')}`);
  assert.equal(recA.rssNoShortsUrl, `https://www.youtube.com/feeds/videos.xml?playlist_id=UULF${'a'.repeat(22)}`);
  assert.equal(recA.subscribers, 1234);
  const recB = rich.channels.find((r: any) => r.channelId === uc('b'));
  assert.equal(recB.handle, null);
  assert.equal(recB.subscribers, null);

  // NDJSON: one parseable object per channel.
  const jsonl = exporter.formatRichJsonl(tricky).trimEnd().split('\n');
  assert.equal(jsonl.length, 3);
  for (const line of jsonl) assert.equal(JSON.parse(line).channelId.length, 24);

  // Markdown list: bracket escaping, handle suffix, newline stripped.
  const mdList = exporter.formatMarkdownList(tricky);
  assert.ok(mdList.includes(`- [=SUM(A1:A2) "Quoted", Inc.](${`https://www.youtube.com/channel/${uc('a')}`}) — @ada`), mdList);
  assert.ok(mdList.includes('\\[bracket\\]'), mdList);
  assert.ok(!mdList.includes('Line1\nLine2'));

  // Markdown table: header/separator, pipe escaping in cells.
  const mdTable = exporter.formatMarkdownTable(tricky);
  assert.ok(mdTable.startsWith('| Channel | Handle | Subscribers | RSS Feed |\n|---|---|---:|---|\n'));
  assert.ok(mdTable.includes('\\|'), mdTable);

  // Netscape bookmarks: doctype, folder, HTML escaping incl. &#39;.
  const bookmarks = exporter.formatNetscapeBookmarks(tricky);
  assert.ok(bookmarks.startsWith('<!DOCTYPE NETSCAPE-Bookmark-file-1>'));
  assert.ok(bookmarks.includes('<H3>YouTube Subscriptions</H3>'));
  assert.ok(bookmarks.includes('&#39;apos&#39;'), bookmarks);
  assert.ok(bookmarks.includes('&amp; &lt;Co&gt;'), bookmarks);
  assert.ok(bookmarks.includes(`HREF="https://www.youtube.com/channel/${uc('b')}"`));
});

test('exports beyond the previous 20-page cap (2500 subscriptions over 25 pages)', async () => {
  const makePage = (pageIdx) => {
    const contents = [];
    for (let i = pageIdx * 100; i < (pageIdx + 1) * 100; i++) {
      contents.push({
        channelRenderer: {
          channelId: `UC${String(i).padStart(4, '0')}`,
          title: { simpleText: `Channel ${i}` },
        },
      });
    }
    if (pageIdx < 24) {
      contents.push({
        continuationItemRenderer: {
          continuationEndpoint: { continuationCommand: { token: `TOKEN${pageIdx + 1}` } },
        },
      });
    }
    return { responseContext: { visitorData: 'v' }, contents };
  };
  const html =
    `<script id="yt-initial-data">${JSON.stringify(makePage(0))}</script>` +
    `<script>ytcfg.set(${JSON.stringify(ytcfg)});</script>`;
  let fetches = 0;
  const subs = await exporter.exportSubscriptions({
    cookies: [
      { name: 'LOGIN_INFO', value: 'login', domain: '.youtube.com' },
      { name: 'SAPISID', value: 'sapisid-value', domain: '.youtube.com' },
    ],
    fetchFn: async (url, opts) => {
      fetches++;
      if (url.startsWith('https://www.youtube.com/feed/channels')) {
        return { ok: true, status: 200, text: async () => html };
      }
      if (url.includes('/youtubei/v1/guide')) {
        return { ok: false, status: 400, headers: { get: () => null } };
      }
      const pageIdx = Number(JSON.parse(opts.body).continuation.replace('TOKEN', ''));
      return { ok: true, status: 200, json: async () => makePage(pageIdx) };
    },
    sleepFn: async () => {},
  });
  assert.equal(subs.length, 2500);
  assert.equal(fetches, 26); // feed + guide attempt + 24 continuations
});

test('re-reads cookies before each API request (SAPISID rotation)', async () => {
  const html =
    `<script id="yt-initial-data">${JSON.stringify(page1Data)}</script>` +
    `<script>ytcfg.set(${JSON.stringify(ytcfg)});</script>`;
  const sapisidValues = ['first-value', 'second-value'];
  let cookieReads = 0;
  const calls = [];
  await exporter.exportSubscriptions({
    cookies: async () => {
      const value = sapisidValues[Math.min(cookieReads, sapisidValues.length - 1)];
      cookieReads++;
      return [
        { name: 'LOGIN_INFO', value: 'login', domain: '.youtube.com' },
        { name: 'SAPISID', value, domain: '.youtube.com' },
      ];
    },
    fetchFn: async (url, opts) => {
      calls.push({ url, opts });
      if (url.startsWith('https://www.youtube.com/feed/channels')) {
        return { ok: true, status: 200, text: async () => html };
      }
      return { ok: true, status: 200, json: async () => page2Data };
    },
    sleepFn: async () => {},
  });
  // Tab metadata supplies the total, so no guide request: reads are the
  // initial signed-in check plus one fresh read per continuation fetch
  // (TOKEN1, then the repeated TOKEN2 page that trips the stall guard).
  assert.equal(cookieReads, 3);
  const auth = calls[1].opts.headers.Authorization;
  const m = auth.match(/^SAPISIDHASH (\d+)_([0-9a-f]{40})$/);
  assert.ok(m, `unexpected Authorization header: ${auth}`);
  const expected = createHash('sha1').update(`${m[1]} second-value https://www.youtube.com`).digest('hex');
  assert.equal(m[2], expected);
});

test('exportInYouTubePage injects exporter into an existing youtube tab', async () => {
  const calls = [];
  const fakeChrome = {
    tabs: {
      query: async ({ url }) => {
        assert.deepEqual(url, ['https://www.youtube.com/*']);
        return [{ id: 7, active: true, url: 'https://www.youtube.com/feed/subscriptions' }];
      },
      create: async () => { throw new Error('should not create'); },
      remove: async () => { throw new Error('should not remove'); },
      onUpdated: { addListener: () => {}, removeListener: () => {} },
      get: async () => ({ status: 'complete' }),
    },
    scripting: {
      executeScript: async (opts) => {
        calls.push(opts);
        if (opts.files) return [{}];
        if (!opts.args) return [{ result: null }]; // progress poll
        assert.equal(opts.world, 'MAIN');
        assert.deepEqual(opts.args, [[{ name: 'SAPISID', value: 'v', domain: '.youtube.com' }]]);
        return [{ result: [{ id: 'UCaaa' }] }];
      },
    },
  };
  const result = await exporter.exportInYouTubePage(fakeChrome, [
    { name: 'SAPISID', value: 'v', domain: '.youtube.com' },
  ]);
  assert.deepEqual(result, [{ id: 'UCaaa' }]);
  const mainCalls = calls.filter((c) => c.files || c.args);
  assert.equal(mainCalls.length, 2);
  assert.deepEqual(mainCalls[0].files, ['exporter.js']);
  assert.equal(mainCalls[0].target.tabId, 7);
});

test('manifest is MV3 with cookies/host permissions and referenced files exist', () => {
  const rootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.default_locale, 'en');
  assert.equal(manifest.name, '__MSG_appName__');
  assert.equal(manifest.description, '__MSG_appDescription__');
  assert.equal(manifest.action.default_title, '__MSG_appName__');
  assert.equal(manifest.action.default_popup, 'index.html');
  assert.equal(manifest.icons['128'], 'icon128.png');
  // Firefox/AMO readiness (Chrome ignores browser_specific_settings).
  assert.equal(manifest.browser_specific_settings.gecko.id, 'subs-exporter-for-youtube@alexyorke.github.io');
  assert.deepEqual(
    manifest.browser_specific_settings.gecko.data_collection_permissions.required.sort(),
    ['authenticationInfo', 'websiteContent'],
  );
  assert.equal(manifest.action.default_icon['48'], 'icon48.png');
  assert.ok(manifest.permissions.includes('cookies'));
  assert.ok(manifest.permissions.includes('declarativeNetRequestWithHostAccess'));
  assert.ok(!manifest.permissions.includes('declarativeNetRequest'));
  assert.ok(!manifest.permissions.includes('alarms'));
  assert.ok(manifest.permissions.includes('scripting'));
  assert.ok(!manifest.permissions.includes('tabs'));
  assert.ok(!manifest.permissions.includes('storage'));
  assert.equal(manifest.background, undefined);
  assert.ok(!manifest.host_permissions.some((h: string) => h.includes('google.com')));
  assert.ok(!manifest.host_permissions.some((h: string) => h.includes('127.0.0.1')));
  assert.deepEqual(manifest.host_permissions, ['https://*.youtube.com/*']);
  assert.ok(fs.existsSync(path.join(rootDir, manifest.action.default_popup)));

  // English strings behind the __MSG__ placeholders keep the branding rules.
  const enMsgs = JSON.parse(fs.readFileSync(path.join(rootDir, 'public/_locales/en/messages.json'), 'utf8'));
  assert.match(enMsgs.appName.message, /Unofficial\)$/);
  assert.ok(!enMsgs.appName.message.startsWith('YouTube'));
  assert.ok(enMsgs.appName.message.length <= 45);
  assert.match(enMsgs.appDescription.message, /Unofficial\.$/);
  assert.ok(enMsgs.disclaimer.message.includes('Not affiliated with'));

  // Every Chrome-supported locale is present with full key parity.
  const expectedLocales = [
    'ar', 'am', 'bg', 'bn', 'ca', 'cs', 'da', 'de', 'el', 'en', 'en_AU', 'en_GB', 'en_US',
    'es', 'es_419', 'et', 'fa', 'fi', 'fil', 'fr', 'gu', 'he', 'hi', 'hr', 'hu', 'id',
    'it', 'ja', 'kn', 'ko', 'lt', 'lv', 'ml', 'mr', 'ms', 'nl', 'no', 'pl', 'pt_BR',
    'pt_PT', 'ro', 'ru', 'sk', 'sl', 'sr', 'sv', 'sw', 'ta', 'te', 'th', 'tr', 'uk',
    'vi', 'zh_CN', 'zh_TW',
  ];
  const localesDir = path.join(rootDir, 'public/_locales');
  assert.deepEqual(fs.readdirSync(localesDir).sort(), [...expectedLocales].sort());
  const enKeys = Object.keys(enMsgs).sort();
  assert.deepEqual(Object.keys(EN_FALLBACK).sort(), enKeys);
  for (const loc of expectedLocales) {
    const msgs = JSON.parse(fs.readFileSync(path.join(localesDir, loc, 'messages.json'), 'utf8'));
    assert.deepEqual(Object.keys(msgs).sort(), enKeys, loc);
    for (const k of enKeys) assert.ok(String(msgs[k].message).length > 0, `${loc}.${k}`);
    assert.ok(msgs.appName.message.length <= 45, `${loc}.appName too long`);
  }

  // Popup source wiring (React entry renders the progress bar / cancel states).
  const appTsx = fs.readFileSync(path.join(rootDir, 'src/popup/App.tsx'), 'utf8');
  assert.ok(appTsx.includes('progressbar'));
  assert.ok(appTsx.includes("'cancel'"));
  assert.ok(appTsx.includes('isSignedOutCookies'));
  assert.ok(appTsx.includes('shouldCancel'));

  assert.equal(manifest.declarative_net_request, undefined);
  const rulesPath = path.join(rootDir, 'src/fallback-rules.json');
  const rules = JSON.parse(fs.readFileSync(rulesPath, 'utf8'));
  assert.equal(rules[0].action.type, 'modifyHeaders');
  assert.ok(rules[0].action.requestHeaders.some((h: any) => h.header === 'Origin' && h.operation === 'set' && h.value === 'https://www.youtube.com'));
  assert.deepEqual(rules[0].condition.requestMethods, ['post']);
  const match = new RegExp(rules[0].condition.regexFilter);
  assert.ok(match.test('https://www.youtube.com/youtubei/v1/browse?key=test'));
  assert.ok(!match.test('https://www.youtube.com/youtubei/v1/player'));
  for (const f of ['index.html', 'src/exporter.ts', 'src/i18n.ts', 'src/popup/App.tsx', 'src/popup/main.tsx', 'public/icon.png', 'public/icon16.png', 'public/icon32.png', 'public/icon48.png', 'public/icon128.png']) {
    assert.ok(fs.existsSync(path.join(rootDir, f)), f);
  }
});

test('exportSubscriptions fails loudly on a partial export (stall guard, known total)', async () => {
  const html =
    `<script id="yt-initial-data">${JSON.stringify(page1Data)}</script>` +
    `<script>ytcfg.set(${JSON.stringify(ytcfg)});</script>`;
  // Continuation returns only an already-seen channel (added === 0 stall),
  // while the tab metadata total (3) has not been reached (fetched = 2).
  const dupPage = {
    responseContext: { visitorData: 'visitor456' },
    contents: [{
      itemSectionRenderer: {
        contents: [{ channelRenderer: channel('UCaaa', 'Alpha Channel') }],
      },
    }],
  };
  await assert.rejects(
    exporter.exportSubscriptions({
      cookies: [
        { name: 'LOGIN_INFO', value: 'login', domain: '.youtube.com' },
        { name: 'SAPISID', value: 'sapisid-value', domain: '.youtube.com' },
      ],
      fetchFn: async (url) => {
        if (url.startsWith('https://www.youtube.com/feed/channels')) {
          return { ok: true, status: 200, text: async () => html };
        }
        return { ok: true, status: 200, json: async () => dupPage };
      },
      sleepFn: async () => {},
    }),
    /Export incomplete: fetched 2 of 3/,
  );
});

test('exportSubscriptions fails loudly when continuations end before the known total', async () => {
  const dataNoContinuation = JSON.parse(JSON.stringify(page1Data));
  dataNoContinuation.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content
    .sectionListRenderer.contents.pop(); // drop continuationItemRenderer
  const html =
    `<script id="yt-initial-data">${JSON.stringify(dataNoContinuation)}</script>` +
    `<script>ytcfg.set(${JSON.stringify(ytcfg)});</script>`;
  await assert.rejects(
    exporter.exportSubscriptions({
      cookies: [
        { name: 'LOGIN_INFO', value: 'login', domain: '.youtube.com' },
        { name: 'SAPISID', value: 'sapisid-value', domain: '.youtube.com' },
      ],
      fetchFn: async (url) => {
        assert.ok(url.startsWith('https://www.youtube.com/feed/channels'));
        return { ok: true, status: 200, text: async () => html };
      },
      sleepFn: async () => {},
    }),
    /Export incomplete: fetched 2 of 3/,
  );
});

test('exportInYouTubePage prefers a www.youtube.com tab over other subdomains', async () => {
  const targets = [];
  const fakeChrome = {
    tabs: {
      query: async () => [
        { id: 8, active: true, url: 'https://music.youtube.com/' },
        { id: 9, active: false, url: 'https://www.youtube.com/watch?v=x' },
      ],
      create: async () => { throw new Error('should not create'); },
      remove: async () => { throw new Error('should not remove'); },
      onUpdated: { addListener: () => {}, removeListener: () => {} },
      get: async () => ({ status: 'complete' }),
    },
    scripting: {
      executeScript: async (opts) => {
        targets.push(opts.target.tabId);
        if (opts.files) return [{}];
        if (!opts.args) return [{ result: null }];
        return [{ result: [{ id: 'UCaaa' }] }];
      },
    },
  };
  const result = await exporter.exportInYouTubePage(fakeChrome, [
    { name: 'SAPISID', value: 'v', domain: '.youtube.com' },
  ]);
  assert.deepEqual(result, [{ id: 'UCaaa' }]);
  assert.ok(targets.length > 0 && targets.every((id) => id === 9), `expected only tab 9, got ${targets}`);
});

test('exportInYouTubePage skips discarded (unloaded) www tabs', async () => {
  const targets = [];
  const fakeChrome = {
    tabs: {
      query: async () => [
        { id: 8, active: true, status: 'unloaded', url: 'https://www.youtube.com/feed/subscriptions' },
        { id: 9, active: false, status: 'complete', url: 'https://www.youtube.com/watch?v=x' },
      ],
      create: async () => { throw new Error('should not create'); },
      remove: async () => { throw new Error('should not remove'); },
      onUpdated: { addListener: () => {}, removeListener: () => {} },
      get: async () => ({ status: 'complete' }),
    },
    scripting: {
      executeScript: async (opts) => {
        targets.push(opts.target.tabId);
        if (opts.files) return [{}];
        if (!opts.args) return [{ result: null }];
        return [{ result: [{ id: 'UCaaa' }] }];
      },
    },
  };
  const result = await exporter.exportInYouTubePage(fakeChrome, [
    { name: 'SAPISID', value: 'v', domain: '.youtube.com' },
  ]);
  assert.deepEqual(result, [{ id: 'UCaaa' }]);
  assert.ok(targets.length > 0 && targets.every((id) => id === 9), `expected only tab 9, got ${targets}`);
});

test('unreliable totals below the first page fetched count are ignored', async () => {
  const cookies = [
    { name: 'LOGIN_INFO', value: 'login', domain: '.youtube.com' },
    { name: 'SAPISID', value: 'sapisid-value', domain: '.youtube.com' },
  ];
  const fetchFor = (html, guide) => async (url) => {
    if (url.startsWith('https://www.youtube.com/feed/channels')) {
      return { ok: true, status: 200, text: async () => html };
    }
    if (url.includes('/youtubei/v1/guide')) {
      return { ok: true, status: 200, json: async () => guide };
    }
    return { ok: true, status: 200, json: async () => page2Data };
  };

  // (a) Feed tab metadata claims 1 subscription but page 1 fetched 2: the
  // bogus total is discarded and the guide count (3) takes over.
  const dataBogusFeedTotal = JSON.parse(JSON.stringify(page1Data));
  dataBogusFeedTotal.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.expandedText =
    { simpleText: '1 subscriptions' };
  const htmlA =
    `<script id="yt-initial-data">${JSON.stringify(dataBogusFeedTotal)}</script>` +
    `<script>ytcfg.set(${JSON.stringify(ytcfg)});</script>`;
  const progressA = [];
  const subsA = await exporter.exportSubscriptions({
    cookies,
    fetchFn: fetchFor(htmlA, guideData),
    sleepFn: async () => {},
    onProgress: (p) => progressA.push(p),
  });
  assert.equal(subsA.length, 3);
  assert.deepEqual(progressA.map((p) => p.totalSubscriptions), [3, 3, 3]);

  // (b) Guide counts only 1 (below page 1's fetched 2): ignored, total stays
  // unknown, and the complete continuation walk still succeeds.
  const dataNoTotal = JSON.parse(JSON.stringify(page1Data));
  delete dataNoTotal.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.expandedText;
  const guideBogus = {
    items: [{
      guideSectionRenderer: {
        items: [{
          guideCollapsibleSectionEntryRenderer: {
            headerEntry: { guideEntryRenderer: { formattedTitle: { runs: [{ text: 'Subscriptions' }] } } },
            sectionItems: [{
              guideEntryRenderer: {
                formattedTitle: { runs: [{ text: 'Alpha Channel' }] },
                navigationEndpoint: { browseEndpoint: { browseId: 'UCaaa' } },
              },
            }],
          },
        }],
      },
    }],
  };
  assert.equal(exporter.countGuideSubscriptions(guideBogus), 1);
  const htmlB =
    `<script id="yt-initial-data">${JSON.stringify(dataNoTotal)}</script>` +
    `<script>ytcfg.set(${JSON.stringify(ytcfg)});</script>`;
  const progressB = [];
  const subsB = await exporter.exportSubscriptions({
    cookies,
    fetchFn: fetchFor(htmlB, guideBogus),
    sleepFn: async () => {},
    onProgress: (p) => progressB.push(p),
  });
  assert.equal(subsB.length, 3);
  assert.deepEqual(progressB.map((p) => p.totalSubscriptions), [null, null, null]);
});

test('isSignedOutCookies mirrors the exporter signed-in check', () => {
  assert.equal(exporter.isSignedOutCookies([{ name: 'VISITOR_INFO1_LIVE', value: 'x' }]), true);
  assert.equal(exporter.isSignedOutCookies([{ name: 'LOGIN_INFO', value: 'x' }]), false);
  assert.equal(exporter.isSignedOutCookies([{ name: 'SAPISID', value: 'x' }]), false);
  assert.equal(exporter.isSignedOutCookies([{ name: '__Secure-3PAPISID', value: 'x' }]), false);
  assert.equal(exporter.isSignedOutCookies([]), true); // fresh profile: no cookies at all
  assert.equal(exporter.isSignedOutCookies(null), true);
});

test('exportSubscriptions honours shouldCancel between pages', async () => {
  const html =
    `<script id="yt-initial-data">${JSON.stringify(page1Data)}</script>` +
    `<script>ytcfg.set(${JSON.stringify(ytcfg)});</script>`;
  let cancelled = false;
  let continuationFetches = 0;
  await assert.rejects(
    exporter.exportSubscriptions({
      cookies: [
        { name: 'LOGIN_INFO', value: 'login', domain: '.youtube.com' },
        { name: 'SAPISID', value: 'sapisid-value', domain: '.youtube.com' },
      ],
      fetchFn: async (url) => {
        if (url.startsWith('https://www.youtube.com/feed/channels')) {
          return { ok: true, status: 200, text: async () => html };
        }
        continuationFetches++;
        return { ok: true, status: 200, json: async () => page2Data };
      },
      sleepFn: async () => {},
      onProgress: () => { cancelled = true; },
      shouldCancel: () => cancelled,
    }),
    (e) => e.code === 'EXPORT_CANCELLED',
  );
  assert.equal(continuationFetches, 0);
});

test('exportInYouTubePage forwards cancel requests to the page export', async () => {
  const html =
    `<script id="yt-initial-data">${JSON.stringify(page1Data)}</script>` +
    `<script>ytcfg.set(${JSON.stringify(ytcfg)});</script>`;
  const prevFetch = globalThis.fetch;
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  globalThis.window = {
    location: { origin: 'https://www.youtube.com' },
    YouTubeSubscriptionsExporter: exporter,
  };
  globalThis.document = { cookie: '' };
  let continuationFetches = 0;
  globalThis.fetch = async (url) => {
    if (url.startsWith('https://www.youtube.com/feed/channels')) {
      return { ok: true, status: 200, text: async () => html };
    }
    continuationFetches++;
    return { ok: true, status: 200, json: async () => page2Data };
  };
  let cancelRequested = false;
  const cancelTimer = setTimeout(() => { cancelRequested = true; }, 300);
  const fakeChrome = {
    tabs: {
      query: async () => [{ id: 7, active: true, url: 'https://www.youtube.com/feed/channels' }],
      create: async () => { throw new Error('should not create'); },
      remove: async () => { throw new Error('should not remove'); },
      onUpdated: { addListener: () => {}, removeListener: () => {} },
      get: async () => ({ status: 'complete' }),
    },
    scripting: {
      executeScript: async (opts) => {
        if (opts.files) return [{}];
        if (opts.args) return [{ result: await opts.func(opts.args[0]) }];
        return [{ result: opts.func() }]; // progress poll / cancel-set, run for real
      },
    },
  };
  try {
    await assert.rejects(
      exporter.exportInYouTubePage(
        fakeChrome,
        [{ name: 'SAPISID', value: 'v', domain: '.youtube.com' }],
        () => {},
        { shouldCancel: () => cancelRequested },
      ),
      /cancel/i,
    );
  } finally {
    clearTimeout(cancelTimer);
    globalThis.fetch = prevFetch;
    if (prevWindow === undefined) delete globalThis.window; else globalThis.window = prevWindow;
    if (prevDocument === undefined) delete globalThis.document; else globalThis.document = prevDocument;
  }
  assert.equal(continuationFetches, 0);
});

test('cancelling during the final response discards the completed list', async () => {
  let cancelled = false;
  const html = '<script id="yt-initial-data">' + JSON.stringify(page1Data) +
    '</script><script>ytcfg.set(' + JSON.stringify(ytcfg) + ');</script>';
  await assert.rejects(exporter.exportSubscriptions({
    cookies: [{ name: 'LOGIN_INFO', value: 'test' }],
    requestDelayMs: 0,
    shouldCancel: () => cancelled,
    fetchFn: async url => url.includes('/feed/channels')
      ? { ok: true, text: async () => html }
      : { ok: true, json: async () => {
          cancelled = true;
          return { channelRenderer: channel('UCccc', 'Gamma') };
        } },
  }), { code: 'EXPORT_CANCELLED' });
});

test('exportSubscriptions rejects signed-out cookies', async () => {
  await assert.rejects(
    exporter.exportSubscriptions({
      cookies: [{ name: 'VISITOR_INFO1_LIVE', value: 'x', domain: '.youtube.com' }],
      fetchFn: async () => { throw new Error('should not fetch'); },
    }),
    /Not signed in/,
  );
});
