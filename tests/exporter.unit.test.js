'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const exporter = require('../youtube-subscriptions-exporter/exporter.js');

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

const ytcfg = {
  INNERTUBE_API_KEY: 'test-key',
  INNERTUBE_CLIENT_VERSION: '2.20260101.00.00',
  INNERTUBE_CONTEXT: { client: { clientName: 'WEB', clientVersion: '2.20260101.00.00', visitorData: 'visitor123' } },
  VISITOR_DATA: 'visitor123',
  LOGGED_IN: true,
};

test('parseCount', () => {
  assert.equal(exporter.parseCount('3.3M subscribers'), 3300000);
  assert.equal(exporter.parseCount('1,234 subscribers'), 1234);
  assert.equal(exporter.parseCount('12K videos'), 12000);
  assert.equal(exporter.parseCount(null), null);
  assert.equal(exporter.parseCount('no numbers'), null);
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
    if (url === 'https://www.youtube.com/feed/channels') {
      return { ok: true, status: 200, text: async () => html };
    }
    return { ok: true, status: 200, json: async () => page2Data };
  };
  const cookies = [
    { name: 'LOGIN_INFO', value: 'login', domain: '.youtube.com' },
    { name: 'SAPISID', value: 'sapisid-value', domain: '.youtube.com' },
  ];
  const progress = [];
  const subs = await exporter.exportSubscriptions({
    cookies,
    fetchFn,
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

  assert.match(calls[1].url, /youtubei\/v1\/browse\?key=test-key/);
  assert.equal(JSON.parse(calls[1].opts.body).continuation, 'TOKEN1');
  assert.equal(JSON.parse(calls[1].opts.body).context.client.visitorData, 'visitor123');
  assert.match(calls[1].opts.headers.Authorization, /^SAPISIDHASH \d+_[0-9a-f]{40}$/);
  assert.deepEqual(progress.map((p) => p.total), [2, 3, 3]);

  assert.equal(
    exporter.formatSubscriptionsText(subs),
    [
      'Alpha Channel\thttps://www.youtube.com/channel/UCaaa',
      'beta\thttps://www.youtube.com/channel/UCbbb',
      'Gamma\thttps://www.youtube.com/channel/UCccc',
    ].join('\n'),
  );
});

test('manifest is MV3 with cookies/host permissions and referenced files exist', () => {
  const fs = require('fs');
  const path = require('path');
  const extDir = path.join(__dirname, '..', 'youtube-subscriptions-exporter');
  const manifest = JSON.parse(fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.permissions.includes('cookies'));
  assert.ok(manifest.host_permissions.some((h) => h.includes('youtube.com')));
  assert.ok(fs.existsSync(path.join(extDir, manifest.action.default_popup)));
  for (const f of ['exporter.js', 'popup.js', 'popup.html', 'icon.png']) {
    assert.ok(fs.existsSync(path.join(extDir, f)), f);
  }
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
