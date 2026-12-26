import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { zipSync, strToU8 } from 'fflate';

const ids = ['UCabcdefghijklmnopqrstuv', 'UCABCDEFGHIJKLMNOPQRSTUV', 'UC0123456789abcdefghijkl'];
const urls = ids.map(id => 'https://www.youtube.com/channel/' + id);
const titles = ['Alpha Cooking Channel', 'Beta, The Gardener', 'Gamma Tech Reviews'];
const text = titles.map((title, i) => title + '\t' + urls[i]).join('\n');

async function status(page, message) {
  try {
    await page.waitForFunction(expected =>
      document.querySelector('#status')?.textContent.includes(expected) && !document.querySelector('.quiet').disabled,
      { timeout: 10000 }, message);
  } catch {
    assert.fail('Expected "' + message + '", saw "' + await page.$eval('#status', el => el.innerText) + '"');
  }
}

async function upload(page, file, expected) {
  const [chooser] = await Promise.all([page.waitForFileChooser(), page.click('.quiet')]);
  await chooser.accept([file]);
  await status(page, expected);
}

// Capture only the extension's writes. Never read or replace the user's clipboard.
async function captureClipboard(page) {
  await page.evaluate(() => {
    window.writes = [];
    navigator.clipboard.writeText = async value => { window.writes.push(value); };
  });
}

async function copy(page, format, expected) {
  await page.select('#format', format);
  await page.click('#copy');
  await status(page, 'Copied ');
  assert.equal(await page.evaluate(() => window.writes.pop()), expected, format);
}

async function download(page, dir, format, filename, count = 3) {
  const file = path.join(dir, filename);
  // This is the harness's private temporary downloads directory.
  if (fs.existsSync(file)) fs.unlinkSync(file);
  await page.select('#format', format);
  // Avoid Chromium's burst limit when exercising the entire menu. Two
  // OPML files have already been downloaded by the popup smoke test.
  await sleep(300);
  await page.click('#copy');
  await status(page, 'Saved ' + count + ' subscriptions to ' + filename);
  for (let i = 0; i < 100; i++) {
    if (fs.existsSync(file) && fs.statSync(file).size) return fs.readFileSync(file, 'utf8');
    await sleep(100);
  }
  assert.fail('Missing download for ' + format + ' in ' + fs.readdirSync(dir));
}

export async function checkFormats(page, dir, temp, csvPath) {
  await captureClipboard(page);
  await page.click('#filter');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('#filter').value === '');
  await copy(page, 'text', text);
  await copy(page, 'urls', urls.join('\n'));
  const read = (format, filename) => download(page, dir, format, filename);
  const batch = await read('batch', 'yt-dlp-batch.txt');
  assert.deepEqual(batch.trim().split('\n').filter(row => !row.startsWith('#')), urls);
  const csv = await read('csv', 'subscriptions.csv');
  assert.equal(csv.split('\n').length, 4);
  assert.ok(csv.includes(ids[1] + ',' + urls[1] + ',"Beta, The Gardener"'));
  const extended = await read('csv-extended', 'subscriptions-extended.csv');
  assert.ok(extended.startsWith('\uFEFFChannel Id,Channel Url,Channel Title,Handle,Subscribers'));
  assert.ok(extended.includes("'@BetaGardener,"));
  for (const suffix of ['', '-noshorts']) {
    const xml = await read('opml' + suffix, 'youtube-subscriptions' + suffix + '.opml');
    const feeds = [...xml.matchAll(/xmlUrl="([^"]+)"/g)].map(m => m[1]);
    assert.deepEqual(feeds, ids.map(id => 'https://www.youtube.com/feeds/videos.xml?' +
      (suffix ? 'playlist_id=UULF' + id.slice(2) : 'channel_id=' + id)));
  }
  const newpipe = JSON.parse(await read('newpipe', 'newpipe-subscriptions.json'));
  assert.deepEqual(newpipe.subscriptions.map(s => s.url), urls);
  const rich = JSON.parse(await read('richjson', 'youtube-subscriptions.json'));
  assert.deepEqual(rich.channels.map(c => c.channelId), ids);
  assert.deepEqual(rich.channels.map(c => c.title), titles);
  const jsonl = await read('jsonl', 'youtube-subscriptions.jsonl');
  assert.deepEqual(jsonl.trim().split('\n').map(line => JSON.parse(line)), rich.channels);
  for (const variant of ['list', 'table']) {
    const md = await read('markdown-' + variant, 'youtube-subscriptions.md');
    assert.equal(md.startsWith('| Channel |'), variant === 'table');
    titles.forEach((title, i) => assert.ok(md.includes('[' + title + '](' + urls[i] + ')')));
  }
  const html = await read('bookmarks', 'youtube-subscriptions.html');
  assert.deepEqual([...html.matchAll(/HREF="([^"]+)"/g)].map(m => m[1]), urls);
  const takeout = JSON.parse(await read('takeout', 'youtube-takeout-subscriptions.json'));
  assert.deepEqual(takeout.map(row => row.snippet.resourceId.channelId), ids);
  const db = JSON.parse(await read('freetube', 'freetube-subscriptions.db'));
  assert.deepEqual(db.subscriptions.map(c => c.id), ids);
  assert.deepEqual(JSON.parse(await read('invidious', 'invidious-subscriptions.json')).subscriptions, ids);

  // Round-trip the downloaded files through the actual file picker.
  for (const file of ['subscriptions.csv', 'subscriptions-extended.csv', 'youtube-subscriptions.opml',
    'youtube-subscriptions-noshorts.opml', 'newpipe-subscriptions.json', 'youtube-subscriptions.json',
    'youtube-subscriptions.html', 'youtube-takeout-subscriptions.json']) {
    await upload(page, path.join(dir, file), 'Imported 3 channels');
    await copy(page, 'text', text);
  }
  const large = path.join(temp, 'large.txt');
  fs.writeFileSync(large, Array.from({ length: 1201 }, (_, i) => 'UC' + String(i).padStart(22, '0')).join('\n'));
  await upload(page, large, 'Imported 1201 channels');
  const opml = await download(page, dir, 'opml', 'youtube-subscriptions.opml', 1201);
  assert.equal(opml.match(/type="rss"/g).length, 1201);
  await status(page, '100 feeds');
  const largeCsv = await download(page, dir, 'csv', 'subscriptions.csv', 1201);
  assert.equal(largeCsv.split('\n').length, 1202);
  await status(page, '1,200 CSV rows');
  await upload(page, csvPath, 'Imported 3 channels');
  await copy(page, 'text', text);
}

export async function checkRecovery(page, temp, csvPath) {
  await page.type('#filter', 'unknown channel');
  assert.equal(await page.$eval('#copy', el => el.ariaDisabled), 'true');
  await page.click('#copy');
  await page.reload();
  await status(page, 'Not signed in');
  assert.equal(await page.$('#filter'), null, 'Reload should clear imported results');
  const file = path.join(temp, 'takeout.zip');
  fs.writeFileSync(file, zipSync({ 'README.txt': strToU8('empty') }));
  await upload(page, file, 'no subscriptions.csv');
  assert.equal(await page.$eval('#copy', el => el.ariaDisabled), 'true');
  fs.writeFileSync(file, zipSync({ 'Takeout/subscriptions.csv': fs.readFileSync(csvPath) }));
  await upload(page, file, 'Imported 3 channels');
  const bad = path.join(temp, 'bad.json');
  fs.writeFileSync(bad, '{"invalid":"' + ids[0]);
  await upload(page, bad, 'No channels were found');
  await page.type('#filter', '@betagardener');
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => { throw new Error('unavailable'); };
    document.execCommand = () => false;
  });
  await page.click('#copy');
  await status(page, 'Failed:');
  assert.equal(await page.$('textarea'), null);
  await captureClipboard(page);
  await copy(page, 'urls', urls[1]);
  const handles = path.join(temp, 'handles.txt');
  fs.writeFileSync(handles, '@日本語\n@café');
  await upload(page, handles, 'Imported 2 channels');
  await page.select('#format', 'opml');
  await page.click('#copy');
  await status(page, 'requires channel IDs');
}

// Exercise real chrome.scripting injection in an intercepted, offline tab.
// The synthetic sign-in flag exists only in the popup's test context.
export async function checkFeed(page, browser) {
  const tab = await browser.newPage();
  const channel = i => ({ channelRenderer: { channelId: ids[i], title: { simpleText: titles[i] } } });
  const initial = {
    contents: { twoColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: {
      selected: true, title: { simpleText: '3 subscriptions' },
      content: [channel(0), channel(1), {
        continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: 'next' } } },
      }],
    } }] } },
  };
  const html = '<script id="yt-initial-data">' + JSON.stringify(initial) +
    '</script><script>ytcfg.set({"INNERTUBE_API_KEY":"fixture"});</script>';
  let pending;
  let pages = 0;
  await tab.setRequestInterception(true);
  tab.on('request', async request => {
    const url = new URL(request.url());
    if (request.isNavigationRequest()) return request.respond({ contentType: 'text/html', body: '<title>Fixture</title>' });
    if (url.pathname === '/feed/channels') return request.respond({ contentType: 'text/html', body: html });
    if (url.pathname === '/youtubei/v1/browse' && JSON.parse(request.postData()).continuation === 'next') {
      pages++;
      if (pages === 1) {
        pending = request;
        return;
      }
      return request.respond({ contentType: 'application/json', body: JSON.stringify([channel(0), channel(2)]) });
    }
    return request.abort();
  });
  await tab.goto('https://www.youtube.com/');
  await page.bringToFront();
  await page.evaluateOnNewDocument(() => {
    chrome.cookies.getAll = async () => [{ name: 'LOGIN_INFO', value: 'fixture' }];
    window.fetch = async () => { throw new Error('Unexpected direct fetch'); };
  });
  await page.reload();
  await page.waitForSelector('#copy');
  await captureClipboard(page);
  // The popup runs in a separate harness page. Keep the actual site active
  // while clicking so the extension sees the same tab as a toolbar popup.
  const github = await browser.newPage();
  await github.setRequestInterception(true);
  github.on('request', request => request.respond({ contentType: 'text/html', body: '<title>GitHub</title>' }));
  await github.goto('https://github.com/');
  await github.bringToFront();
  for (const format of ['text', 'opml']) {
    await page.select('#format', format);
    await page.evaluate(() => document.querySelector('#copy').click());
    await page.waitForFunction(() =>
      document.querySelector('#status').textContent.includes('Please open youtube.com') &&
      !document.querySelector('#format').disabled, { timeout: 3000, polling: 50 });
    assert.equal(await page.$('[role="progressbar"]'), null);
    assert.deepEqual(await page.evaluate(() => window.writes), []);
  }
  console.log('  PASS GitHub blocks live copy and download with YouTube in the background');
  await github.close();
  await page.select('#format', 'text');
  await tab.bringToFront();
  await page.evaluate(() => document.querySelector('#copy').click());
  await page.bringToFront();
  await page.waitForSelector('[role="progressbar"][aria-valuenow="67"]');
  assert.ok(await page.$eval('#format', el => el.disabled));
  for (let i = 0; i < 100 && !pending; i++) await sleep(50);
  assert.ok(pending, 'Expected a continuation while the export was running');
  await page.click('#copy');
  await pending.respond({ contentType: 'application/json', body: JSON.stringify([channel(2)]) });
  await status(page, 'Cancelled');
  assert.equal(await page.$('#filter'), null);
  assert.deepEqual(await page.evaluate(() => window.writes), []);
  await tab.bringToFront();
  await page.evaluate(() => document.querySelector('#copy').click());
  await page.bringToFront();
  await status(page, 'Copied ');
  assert.equal(await page.evaluate(() => window.writes.pop()), text);
  assert.equal(pages, 2);
  await copy(page, 'urls', urls.join('\n'));
  assert.equal(pages, 2, 'retained results must not trigger another fetch');
  await tab.close();

  await checkDomainRouting(page, browser, html);
  assert.deepEqual(await page.evaluate(() => chrome.declarativeNetRequest.getSessionRules()), []);

  // Simulate unavailable page injection and a short direct response.
  await page.reload();
  await page.waitForSelector('#copy');
  await captureClipboard(page);
  await page.evaluate(body => {
    chrome.tabs.query = async options => {
      if (options.active) return [{ url: 'https://www.youtube.com/' }];
      throw new Error('Tab unavailable');
    };
    window.fetch = async url => url.includes('/feed/channels') ? new Response(body) : Response.json({});
  }, html);
  await page.click('#copy');
  await status(page, 'Export incomplete: fetched 2 of 3');
  const matches = await page.evaluate(async () => {
    const dnr = chrome.declarativeNetRequest;
    const request = {
      initiator: location.origin, type: 'xmlhttprequest', method: 'post',
      url: 'https://www.youtube.com/youtubei/v1/browse?prettyPrint=false',
    };
    const variants = [{}, {url:'https://www.youtube.com/youtubei/v1/guide'},
      {initiator:'https://www.youtube.com'}, {initiator:'https://example.org'},
      {method:'get'}, {url:'https://www.youtube.com/youtubei/v1/player'},
      {url:'https://www.youtube.com/youtubei/v1/browseExtra'}];
    return Promise.all(variants.map(async v =>
      (await dnr.testMatchOutcome({ ...request, ...v })).matchedRules.length));
  });
  assert.deepEqual(matches, [1, 1, 0, 0, 0, 0, 0], 'Only extension fallback POSTs should match');
  assert.deepEqual(await page.evaluate(() => window.writes), []);
  await page.evaluate(id => {
    const previous = window.fetch;
    window.fetch = async url => url.includes('/feed/channels') ? previous(url)
      : Response.json({ channelRenderer: { channelId: id, title: { simpleText: 'Gamma Tech Reviews' } } });
  }, ids[2]);
  await copy(page, 'urls', urls.join('\n'));
}

// Start from real tabs at different origins without contacting those hosts.
// Pause each new background tab on a local asset until interception is ready.
async function checkDomainRouting(page, browser, html) {
  const alias = await browser.newPage();
  await alias.setRequestInterception(true);
  alias.on('request', request => request.respond({ contentType: 'text/html', body: '<title>Alias</title>' }));
  const opened = [];
  await page.exposeFunction('prepareFeed', async (asset, props) => {
    assert.deepEqual(props, { active: false, url: 'https://www.youtube.com/feed/channels' });
    const target = await browser.waitForTarget(t => t.url() === asset, { timeout: 5000 });
    const feed = await target.page();
    opened.push(feed);
    await feed.setRequestInterception(true);
    feed.on('request', request => {
      const url = new URL(request.url());
      if (url.origin !== 'https://www.youtube.com') return request.abort();
      if (request.isNavigationRequest()) return request.respond({ contentType: 'text/html', body: '<title>Feed</title>' });
      if (url.pathname === '/feed/channels') return request.respond({ contentType: 'text/html', body: html });
      if (url.pathname === '/youtubei/v1/browse') return request.respond({
        contentType: 'application/json',
        body: JSON.stringify({ channelRenderer: { channelId: ids[2], title: { simpleText: titles[2] } } }),
      });
      return request.abort();
    });
    await feed.goto(props.url);
  });
  for (const host of ['www.youtube.co.uk', 'm.youtube.com.br', 'music.youtube.com',
    'studio.youtube.com', 'youtu.be', 'www.youtube-nocookie.com']) {
    await alias.goto('https://' + host + '/');
    await page.reload();
    await page.waitForSelector('#copy');
    await captureClipboard(page);
    await page.evaluate(() => {
      const create = chrome.tabs.create.bind(chrome.tabs);
      chrome.tabs.create = async props => {
        const asset = chrome.runtime.getURL('icon16.png');
        const tab = await create({ ...props, url: asset });
        await window.prepareFeed(asset, props);
        return tab;
      };
    });
    const count = opened.length;
    await alias.bringToFront();
    // Check the active alias from the harness, without requesting access to unrelated tab URLs.
    assert.equal(await alias.evaluate(() => document.visibilityState), 'visible', host);
    assert.equal(new URL(alias.url()).hostname, host);
    await page.evaluate(() => document.querySelector('#copy').click());
    if (!host.endsWith('.youtube.com')) {
      await page.bringToFront();
      await status(page, 'Please open youtube.com');
      assert.equal(opened.length, count, host);
      assert.deepEqual(await page.evaluate(() => window.writes), []);
      console.log('  PASS guidance on ' + host);
      continue;
    }
    await page.bringToFront();
    await status(page, 'Copied 3 subscriptions');
    assert.equal(await page.evaluate(() => window.writes.pop()), text, host);
    assert.equal(opened.length, count + 1, host);
    assert.ok(opened.at(-1).isClosed(), 'Temporary tab left open for ' + host);
    assert.equal(await alias.evaluate(() => typeof window.YouTubeSubscriptionsExporter), 'undefined');
    assert.equal(new URL(alias.url()).hostname, host);
    console.log('  PASS active domain ' + host);
  }
  await alias.close();
}
