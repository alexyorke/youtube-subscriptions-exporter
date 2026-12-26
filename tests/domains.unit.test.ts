import assert from 'node:assert/strict';
import { test } from 'vitest';
import { exportInYouTubePage, type ChromeApiLike } from '../src/exporter';
import { importChannels } from '../src/importer';

// Regression data from https://stackoverflow.com/a/65375894 (alexyorke).
// Historical redirects are test inputs only, never a host permission list.
const suffixes = `
ae at az ba be bg bh bo by ca cat ch cl co co.ae co.at co.cr co.hu co.id co.il
co.in co.jp co.ke co.kr co.ma co.nz co.th co.tz co.ug co.uk co.ve co.za co.zw
com com.ar com.au com.az com.bd com.bh com.bo com.br com.by com.co com.do
com.ec com.ee com.eg com.es com.gh com.gr com.gt com.hk com.hn com.hr com.jm
com.jo com.kw com.lb com.lv com.ly com.mk com.mt com.mx com.my com.ng com.ni
com.om com.pa com.pe com.ph com.pk com.pt com.py com.qa com.ro com.sa com.sg
com.sv com.tn com.tr com.tw com.ua com.uy com.ve cr cz de dk ee es fi fr ge gr
gt hk hr hu ie in iq is it jo jp kr kz lk lt lu lv ly ma me mk mx my net.in ng
ni nl no pa pe ph pk pl pr pt qa ro rs ru sa se sg si sk sn sv tn tv ua ug uy
vn voto
`.trim().split(/\s+/);

test('regional and mobile links normalize locally across the 147 listed domains', () => {
  assert.equal(new Set(suffixes).size, 147);
  for (const suffix of suffixes) {
    const id = 'UC0123456789abcdefghijkl';
    const text = [
      'https://www.youtube.' + suffix + '/channel/' + id + '/videos?gl=CA',
      'https://m.youtube.' + suffix + '/@caf%C3%A9/featured',
      'https://youtube.' + suffix + './@Other',
    ].join('\n');
    assert.deepEqual(importChannels({ text }).channels.map(c => c.channel_url), [
      'https://www.youtube.com/channel/' + id,
      'https://www.youtube.com/@café',
      'https://www.youtube.com/@Other',
    ], suffix);
  }
});

const feed = 'https://www.youtube.com/feed/channels';

function fixture(finalUrl = feed) {
  const removed: number[] = [];
  const targets: unknown[] = [];
  const opened: unknown[] = [];
  const urls = [
    ...suffixes.filter(s => s !== 'com').map(s => 'https://www.youtube.' + s + '/'),
    'https://youtube.com/', 'https://youtube.com./', 'https://www.youtube.com./',
    'https://m.youtube.com/', 'https://music.youtube.com/', 'https://studio.youtube.com/',
    'https://jp.youtube.com/', 'https://tv.youtube.com/', 'https://www.youtube-nocookie.com/',
    'https://youtu.be/short', 'https://youtu.be./short', 'https://blog.youtube/',
    'https://www.youtube.com.example.org/', 'http://www.youtube.com/', 'https://www.youtube.com:8443/',
  ];
  const api: ChromeApiLike = {
    tabs: {
      query: async () => [
        ...urls.map((url, id) => ({ id, url, active: true })),
        { id: 901, url: feed, status: 'loading' },
        { id: 902, url: feed, discarded: true },
        { id: 903, url: feed, pendingUrl: 'https://music.youtube.com/' },
      ],
      create: async props => { opened.push(props); return { id: 999 }; },
      get: async () => ({ status: 'complete', url: finalUrl }),
      remove: async id => { removed.push(id); },
      onUpdated: { addListener() {}, removeListener() {} },
    },
    scripting: {
      executeScript: async opts => {
        targets.push(opts.target);
        if (opts.files) return [{ documentId: 'feed-document' }];
        return [{ result: [{ id: 'UC0123456789abcdefghijkl' }] }];
      },
    },
  };
  return { api, opened, removed, targets };
}

test('only a temporary HTTPS feed tab receives the export when aliases are open', async () => {
  const { api, opened, removed, targets } = fixture();
  const result = await exportInYouTubePage(api, []);
  assert.equal(result.length, 1);
  assert.deepEqual(opened, [{ url: feed, active: false }]);
  assert.deepEqual(targets, [{ tabId: 999 }, { tabId: 999, documentIds: ['feed-document'] }]);
  assert.deepEqual(removed, [999]);
});

test('redirects away from the feed origin stop injection and close only the temporary tab', async () => {
  for (const destination of ['https://consent.youtube.com/', 'https://www.youtube.co.uk/', 'https://example.org/']) {
    const { api, removed, targets } = fixture(destination);
    await assert.rejects(exportInYouTubePage(api, []), /did not finish loading/);
    assert.deepEqual(targets, []);
    assert.deepEqual(removed, [999]);
  }
});
