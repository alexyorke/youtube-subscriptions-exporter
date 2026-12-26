import { listing } from './listing.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const puppeteer = createRequire(path.join(root, 'tools/verification/e2e/package.json'))('puppeteer-core');
const build = path.join(root, 'build');
const out = path.join(root, 'docs/marketing');
const read = f => fs.readFileSync(f, 'utf8');
const write = (f, value) => fs.writeFileSync(f, value + '\n');
const languages = fs.readdirSync(path.join(build, '_locales')).sort();
const shots = ['popup','popup-formats','popup-running','popup-done','popup-import'];
const tiles = [['small-promo-tile',440,280],['edge-large-promo-tile-1400x560',1400,560],['large-promo-tile',920,680]];

function demo(dir) {
  const args = shots.flatMap(s => ['-i', s + '.png']);
  const filter = '[0:v][1:v][2:v][3:v][4:v]concat=n=5:v=1:a=0,scale=800:500:flags=lanczos,' +
    'settb=1/100,setpts=N*200,split[a][b];[a]palettegen=stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=4';
  execFileSync('ffmpeg', ['-hide_banner','-loglevel','error','-y', ...args, '-filter_complex',filter,
    '-fps_mode','passthrough','-enc_time_base','1:100','-loop','0','-final_delay','200','popup-demo.gif'],
    { cwd:dir, windowsHide:true });
}

async function createPage(browser) {
  const page = await browser.newPage();
  await page.setRequestInterception(true);
  page.on('pageerror', err => console.error(err.message));
  page.on('console', m => { if (m.type() === 'error') console.error(m.text()); });
  page.on('request', r => {
    const url = new URL(r.url());
    const file = url.pathname.slice(1);
    if (file === 'favicon.ico') return r.respond({status:204});
    if (url.origin !== 'https://capture.invalid' || !/^(?:index\.html|stage\.html|fixture\.js|icon\.png|assets\/[\w.-]+)$/.test(file))
      return r.abort();
    const type = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css','.png':'image/png'};
    const source = path.join(['stage.html','fixture.js'].includes(file) ? here : build, file);
    const body = file === 'index.html' ? read(source).replace('<head>','<head><script src="/fixture.js"></script>') : fs.readFileSync(source);
    return r.respond({ contentType:type[path.extname(file)], body });
  });
  return page;
}

async function render(page, data, dir) {
  const {locale, captions, messages} = data;
  const theme = value => page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'},
    {name:'prefers-color-scheme',value}]);
  await theme('light');
  const size = (width,height) => page.setViewport({width,height,deviceScaleFactor:1});
  const snap = async (name, kind, title, note) => {
    await page.evaluate((...args) => window.compose(...args), kind, title, note);
    await page.screenshot({ path:path.join(dir,name + '.png'), type:'png', optimizeForSpeed:false });
  };
  await size(1280,800);
  await page.goto('https://capture.invalid/stage.html',{waitUntil:'load'});
  await page.evaluate(data => {
    window.campaign = data;
    document.documentElement.dir = data.dir;
    document.documentElement.lang = data.locale.replace('_','-');
    document.querySelector('iframe').src = '/index.html';
  }, data);
  await page.waitForFunction(() => !!document.querySelector('iframe').contentDocument?.querySelector('#format'), {timeout:30000,polling:100})
    .catch(async err => { console.error(await page.evaluate(() => document.querySelector('iframe').contentDocument?.body?.outerHTML.slice(0,500))); throw err; });
  const popup = page.frames().find(f => f.url().endsWith('/index.html'));
  const label = await popup.$eval('h1', h => h.textContent);
  assert.equal(label, messages.heading);
  const labels = await popup.$$eval('#format option', els => els.map(el => el.label));
  assert.equal(labels.length, 16);
  const clipped = await popup.$eval('#format', select => {
    const style = getComputedStyle(select);
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = style.font;
    // Reserve room for the native dropdown arrow and both sides of padding.
    const available = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 22;
    return [...select.options].map(opt => opt.label).filter(label => ctx.measureText(label).width > available);
  });
  assert.deepEqual(clipped, [], 'Format label overflow ' + locale + ' ' + clipped.join(', '));
  assert.deepEqual(labels, data.metadata.description.split('\n').filter(line => line.startsWith('• ')).map(line => line.slice(2)));
  const photo = (i, note) => snap(shots[i], '', captions[i], note);
  await popup.select('#format','csv');
  await snap(shots[0], 'overview', captions[0], captions[1]);
  assert.deepEqual(await page.$$eval('ol li', items => items.map(item => item.innerText)), labels);
  if (overviewOnly) return demo(dir);
  await size(1200,630);
  await snap('social-preview','',captions[0],'CSV · OPML · JSON · Markdown');
  await size(1280,800);
  // Native select popovers are outside page screenshots. Expose the same
  // options as a listbox for one frame, then restore the popup.
  await popup.$eval('#format', select => {
    select.size = select.options.length;
    const style = document.createElement('style');
    style.id = 'listbox';
    style.textContent = 'select ~ *{display:none!important} select{margin:0;padding:4px} option{padding:3px 8px}';
    document.head.append(style);
  });
  await photo(1, 'NewPipe · FreeTube · RSS');
  await popup.$eval('#format', select => { select.removeAttribute('size'); document.querySelector('#listbox').remove(); });
  await theme('dark');
  await popup.select('#format','text');
  await popup.$eval('#copy', b => b.click());
  await popup.waitForSelector('[aria-valuenow="64"]');
  await photo(2, messages.srDeterminate.replace('$1','64').replace('$2','100').replace('$3','64'));
  await popup.evaluate(() => window.finishExport());
  await popup.waitForSelector('#filter:not(:disabled)');
  await photo(3, messages.diffSummary.replace('$1','3').replace('$2','0'));
  await popup.select('#format','newpipe');
  await popup.evaluate(() => window.importList());
  await popup.waitForFunction(s => document.querySelector('#status').textContent.includes(s),{polling:100},
    messages.importedSummary.replace('$1','100'));
  await popup.type('#filter','Studio');
  await popup.$eval('#filter', f => f.blur());
  assert.ok((await popup.$eval('.filter-count', e => e.textContent)).includes('12'));
  await photo(4, messages.importButton);
  for (const [name,w,h] of tiles) {
    await size(w,h);
    await snap(name,'tile',messages.appName,'CSV · OPML · JSON');
    if (locale === 'en' && w !== 920) await snap('../shared/' + name,'tile universal','','');
  }
  demo(dir);
}

const overviewOnly = process.argv[2] === '--overview-only';
const selected = process.argv.slice(overviewOnly ? 3 : 2);
const locales = selected.length ? selected : languages;
const jobs = locales.map(l => { assert.ok(languages.includes(l)); return listing(l, build); });
fs.mkdirSync(path.join(out,'shared'), {recursive:true});
const browser = await puppeteer.launch({executablePath:process.env.CHROME_BIN,headless:true,
  args:['--disable-background-networking','--disable-gpu','--no-first-run']});
try {
  const page = await createPage(browser);
  await page.goto('https://capture.invalid/stage.html');
  const logo = await page.evaluate(async () => {
    const icon = document.querySelector('img');
    await icon.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 300;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(icon, 0, 0, 300, 300);
    return canvas.toDataURL().split(',')[1];
  });
  fs.writeFileSync(path.join(out,'shared/icon-300.png'),Buffer.from(logo,'base64'));
  fs.copyFileSync(path.join(build,'icon128.png'),path.join(out,'shared/icon-128.png'));
  for (const data of jobs) {
    const dir = path.join(out,data.locale);
    fs.mkdirSync(dir,{recursive:true});
    if (!overviewOnly) {
      write(path.join(dir,'listing.json'), JSON.stringify(data.metadata,null,2));
      write(path.join(dir,'description.txt'), data.metadata.description);
    }
    try {
      await render(page,data,dir);
      console.log('Rendered',data.locale);
    } catch (e) {
      process.exitCode = 1;
      console.error('Failed',data.locale,e.message);
    }
  }
} finally { await browser.close(); }
