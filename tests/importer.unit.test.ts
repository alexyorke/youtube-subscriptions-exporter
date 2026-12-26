import assert from 'node:assert/strict';
import { test } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import {
  formatRichJson, formatSubscriptionsCsvExtended, formatSubscriptionsText,
  formatSubscriptionsOpml, formatNetscapeBookmarks,
} from '../src/exporter';
import {
  diffChannels,
  filterChannels,
  importChannels,
  parseBookmarksText,
  parseJsonText,
  parseOpmlText,
  parsePlainList,
  parseTakeoutCsv,
  unzipTakeoutCsv,
  ImportError,
} from '../src/importer';

const UC_A = 'UCaaaaaaaaaaaaaaaaaaaaaa';
const UC_B = 'UCbbbbbbbbbbbbbbbbbbbbbb';
const UC_C = 'UCcccccccccccccccccccccc';

test('clipboard TSV keeps all titles and IDs even with commas, quotes and comment prefixes', () => {
  const rows = [UC_A, UC_B, UC_C].map((id, i) => ({
    channelId: id, title: ['#A, "B", C', 'Alpha &amp; Beta', 'Zed'][i],
  }));
  const text = formatSubscriptionsText(parseJsonText(JSON.stringify(rows)));
  const result = importChannels({ filename: 'list.txt', text });
  assert.equal(result.source, 'list');
  assert.deepEqual(result.channels.map(c => [c.id, c.title]), rows.map(c => [c.channelId, c.title]));
});

test('plain URL lists preserve mixed IDs, handles and Unicode', () => {
  const text = ['https://www.youtube.com/channel/' + UC_A, '@café', 'https://www.youtube.com/@日本語'].join('\n');
  const { channels } = importChannels({ text });
  assert.deepEqual(channels.map(c => c.id || c.uploader_id), [UC_A, '@café', '@日本語']);
});

test('rich JSON and extended CSV retain handles and subscriber counts including zero', () => {
  const channels = parseTakeoutCsv(UC_A + ',https://www.youtube.com/@alpha,Alpha');
  channels[0].channel_follower_count = 0;
  for (const format of [formatRichJson, formatSubscriptionsCsvExtended]) {
    const result = importChannels({ text: format(channels) }).channels;
    assert.equal(result[0].uploader_id, '@alpha');
    assert.equal(result[0].channel_follower_count, 0);
  }
});

test('decode markup once and leave literal entities in CSV and JSON unchanged', () => {
  const title = 'A &amp; B &#39;';
  const list = parseTakeoutCsv(UC_A + ',https://www.youtube.com/@alpha,' + title);
  assert.equal(list[0].title, title);
  for (const format of [formatRichJson, formatSubscriptionsOpml, formatNetscapeBookmarks]) {
    assert.equal(importChannels({ text: format(list) }).channels[0].title, title);
  }
});

test('localized Takeout ZIP locates subscriptions among unrelated CSVs', () => {
  const zip = zipSync({
    'Takeout/other.csv': strToU8('Date,Video\n01,hello'),
    'Takeout/Abos/Abos.csv': strToU8('Kanal-ID,Kanal-URL,Kanaltitel\n' + UC_B + ',https://www.youtube.com/@beta,Beta'),
  });
  assert.equal(importChannels({ bytes: zip }).channels[0].id, UC_B);
});

test('unrelated structured files and malformed JSON are not imported as plain text', () => {
  for (const text of ['{"broken":"' + UC_A, '[{"id":"abc","title":"video"}]',
    '<opml><outline htmlUrl="https://example.org/news" /></opml>', 'Title\tURL\nfoo\tbar']) {
    assert.throws(() => importChannels({ text }), (e: ImportError) => e.code === 'IMPORT_EMPTY');
  }
});

test('an unterminated CSV field cannot swallow the following subscriptions', () => {
  const text = [UC_A + ',url,"Alpha', UC_B + ',url,Beta'].join('\n');
  assert.throws(() => importChannels({ text }), (e: ImportError) => e.code === 'IMPORT_EMPTY');
});

test('a leading Markdown link with escaped brackets is a list, not a JSON array', () => {
  const text = '[A \\[Test\\]](https://www.youtube.com/channel/' + UC_A + ') — @alpha';
  const [channel] = importChannels({ text }).channels;
  assert.equal(channel.title, 'A [Test]');
  assert.equal(channel.uploader_id, '@alpha');
});

test('parseTakeoutCsv: positional, quoted commas, dedupe, localized header skipped', () => {
  const csv = [
    'Kanal-ID,Kanal-URL,Kanaltitel',
    `${UC_A},https://www.youtube.com/channel/${UC_A},"Doe, John Channel"`,
    `${UC_A},https://www.youtube.com/channel/${UC_A},"Doe, John Channel"`,
    `${UC_C},https://www.youtube.com/@cee,"Cee ""Live"""`,
    'garbage,row,here',
  ].join('\r\n');
  const channels = parseTakeoutCsv(csv);
  assert.equal(channels.length, 2);
  const a = channels.find((c) => c.id === UC_A);
  assert.equal(a?.title, 'Doe, John Channel');
  assert.equal(a?.channel_url, `https://www.youtube.com/channel/${UC_A}`);
  const c = channels.find((c) => c.id === UC_C);
  assert.equal(c?.title, 'Cee "Live"');
  assert.equal(c?.uploader_id, '@cee');
});

test('unzipTakeoutCsv finds subscriptions.csv nested in a Takeout zip', () => {
  const csv = `Channel Id,Channel Url,Channel Title\n${UC_B},https://www.youtube.com/channel/${UC_B},Beta`;
  const zipped = zipSync({
    'Takeout/YouTube and YouTube Music/subscriptions/subscriptions.csv': strToU8(csv),
    'Takeout/other.txt': strToU8('ignore me'),
  });
  const text = unzipTakeoutCsv(zipped);
  assert.ok(text.includes('Beta'));
  const result = importChannels({ filename: 'takeout.zip', bytes: zipped });
  assert.equal(result.source, 'zip');
  assert.deepEqual(result.channels.map((c) => c.id), [UC_B]);

  const noCsv = zipSync({ 'readme.txt': strToU8('hello') });
  assert.throws(
    () => unzipTakeoutCsv(noCsv),
    (e: any) => e instanceof ImportError && e.code === 'IMPORT_NO_CSV_IN_ZIP',
  );
});

test('parseJsonText handles NewPipe, Takeout array, rich envelope and Invidious shapes', () => {
  const newpipe = parseJsonText(JSON.stringify({
    app_version: '0.29.3',
    app_version_int: 1017,
    subscriptions: [
      { service_id: 0, url: `https://www.youtube.com/channel/${UC_A}`, name: 'Alpha' },
      { service_id: 0, url: 'https://www.youtube.com/@bee', name: 'Bee' },
    ],
  }));
  assert.equal(newpipe.length, 2);
  assert.equal(newpipe[0].id, UC_A);
  assert.equal(newpipe[0].title, 'Alpha');
  assert.equal(newpipe[1].uploader_id, '@bee');

  const takeout = parseJsonText(JSON.stringify([
    { snippet: { resourceId: { channelId: UC_B }, title: 'Beta' } },
  ]));
  assert.equal(takeout[0].id, UC_B);
  assert.equal(takeout[0].title, 'Beta');

  const rich = parseJsonText(JSON.stringify({
    exportedAt: '2026-01-15T12:00:00.000Z',
    count: 1,
    channels: [{ channelId: UC_C, title: 'Cee', handle: '@cee', channelUrl: `https://www.youtube.com/channel/${UC_C}` }],
  }));
  assert.equal(rich[0].id, UC_C);
  assert.equal(rich[0].uploader_id, '@cee');

  const invidious = parseJsonText(JSON.stringify({ subscriptions: [UC_A, UC_B] }));
  assert.deepEqual(invidious.map((c) => c.id), [UC_A, UC_B]);
});

test('parseOpmlText handles entities, wrappers and UULF playlist ids', () => {
  const opml = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>YouTube Subscriptions</title></head><body>
<outline text="YouTube Subscriptions" title="YouTube Subscriptions">
<outline type="rss" text="Adam &amp; Co&apos;s" title="Adam &amp; Co&apos;s" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=${UC_A}" htmlUrl="https://www.youtube.com/channel/${UC_A}" />
<outline type="rss" text="Longform" title="Longform" xmlUrl="https://www.youtube.com/feeds/videos.xml?playlist_id=UULF${'b'.repeat(22)}" htmlUrl="https://www.youtube.com/channel/${UC_B}" />
</outline></body></opml>`;
  const channels = parseOpmlText(opml);
  assert.equal(channels.length, 2);
  assert.equal(channels[0].title, "Adam & Co's");
  assert.equal(channels[0].id, UC_A);
  assert.equal(channels[1].id, UC_B); // UULF<rest> normalized back to UC<rest>

  const viaImport = importChannels({ text: opml });
  assert.equal(viaImport.source, 'opml');
  assert.equal(viaImport.channels.length, 2);
});

test('parsePlainList handles TSV, markdown links, bare handles/ids and comments', () => {
  const text = [
    '# a comment',
    `Alpha\thttps://www.youtube.com/channel/${UC_A}`,
    `- [Beta](https://www.youtube.com/channel/${UC_B}) — @beta`,
    '@cee',
    UC_C,
    '',
  ].join('\n');
  const channels = parsePlainList(text);
  assert.equal(channels.length, 4);
  assert.equal(channels[0].title, 'Alpha');
  assert.equal(channels[0].id, UC_A);
  assert.equal(channels[1].title, 'Beta');
  assert.equal(channels[1].uploader_id, '@beta');
  assert.equal(channels[2].uploader_id, '@cee');
  assert.equal(channels[3].id, UC_C);
});

test('parseBookmarksText extracts folder entries with entity decoding', () => {
  const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p><DT><H3>YouTube Subscriptions</H3><DL><p>
<DT><A HREF="https://www.youtube.com/channel/${UC_A}">Adam &amp; Co&#39;s</A>
<DT><A HREF="https://www.youtube.com/@bee">Bee</A>
</DL><p></DL><p>`;
  const channels = parseBookmarksText(html);
  assert.equal(channels.length, 2);
  assert.equal(channels[0].title, "Adam & Co's");
  assert.equal(channels[1].uploader_id, '@bee');
});

test('importChannels sniffs content and rejects empty/unsupported input', () => {
  assert.equal(importChannels({ text: `Channel Id,Channel Url,Channel Title\n${UC_A},https://www.youtube.com/channel/${UC_A},Alpha` }).source, 'csv');
  assert.equal(importChannels({ text: `{"subscriptions":[{"service_id":0,"url":"https://www.youtube.com/channel/${UC_A}","name":"Alpha"}]}` }).source, 'json');
  assert.throws(() => importChannels({ text: 'nothing here\njust words' }), (e: any) => e.code === 'IMPORT_EMPTY');
  assert.throws(() => importChannels({ text: '{"nope":true}' }), (e: any) => e.code === 'IMPORT_EMPTY');
});

test('diffChannels and filterChannels', () => {
  const prev = [
    { id: UC_A, title: 'Alpha' },
    { id: UC_B, title: 'Beta' },
  ];
  const current: any[] = [
    { id: UC_B, channel_url: `https://www.youtube.com/channel/${UC_B}` },
    { id: UC_C, channel_url: `https://www.youtube.com/channel/${UC_C}` },
  ];
  assert.deepEqual(diffChannels(prev, current), { added: 1, removed: 1 });
  assert.deepEqual(diffChannels(prev, prev.map((p) => ({ id: p.id, channel_url: '' }))), { added: 0, removed: 0 });

  const list: any[] = [
    { id: UC_A, title: 'Alpha Channel', uploader_id: '@alpha' },
    { id: UC_B, title: 'Beta', uploader_id: null },
  ];
  assert.deepEqual(filterChannels(list, '').length, 2);
  assert.deepEqual(filterChannels(list, 'ALPH').map((c) => c.id), [UC_A]);
  assert.deepEqual(filterChannels(list, '@alpha').map((c) => c.id), [UC_A]);
  assert.deepEqual(filterChannels(list, UC_B.toLowerCase()).map((c) => c.id), [UC_B]);
  assert.deepEqual(filterChannels(list, 'zzz'), []);
});
