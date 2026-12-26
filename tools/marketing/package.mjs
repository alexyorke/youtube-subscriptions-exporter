// Validate before refreshing README assets and packaging the marketing kit.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';
import { listing } from './listing.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = path.join(root,'docs/marketing');
const read = name => fs.readFileSync(path.join(dir,name));
const version = JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8')).version;
const locales = fs.readdirSync(path.join(root,'public/_locales')).sort();
const screenshots = ['popup','popup-formats','popup-running','popup-done','popup-import'];
const sizes = {
  ...Object.fromEntries(screenshots.map(name => [name + '.png',[1280,800]])),
  'small-promo-tile.png':[440,280],
  'edge-large-promo-tile-1400x560.png':[1400,560],
  'large-promo-tile.png':[920,680],
  'social-preview.png':[1200,630],
};
const files = {};
// Compressed pixels may contain the same bytes as a control extension.
// Count image descriptors at block boundaries and skip length-prefixed data.
function gifFrames(bytes, locale) {
  const paletteSize = flags => flags & 0x80 ? 3 * (2 << (flags & 7)) : 0;
  let pos = 13 + paletteSize(bytes[10]);
  let count = 0;
  while (pos < bytes.length - 1) {
    const type = bytes[pos++];
    if (type === 0x2c) {
      count++;
      pos += 9 + paletteSize(bytes[pos + 8]) + 1; // descriptor, palette, LZW code size
    } else {
      assert.equal(type, 0x21, locale);
      pos++; // extension label
    }
    while (bytes[pos]) pos += 1 + bytes[pos];
    assert.equal(bytes[pos++], 0, locale);
  }
  assert.equal(pos, bytes.length - 1, locale);
  return count;
}

function png(name, dimensions) {
  const bytes = read(name);
  assert.equal(bytes.subarray(0,8).toString('hex'), '89504e470d0a1a0a', name);
  assert.deepEqual([bytes.readUInt32BE(16),bytes.readUInt32BE(20)], dimensions, name);
  assert.equal(bytes[24],8,name);
  if (!name.includes('icon-')) assert.equal(bytes[25],2,name + ' must be opaque RGB');
  assert.equal(bytes.subarray(-8,-4).toString(),'IEND',name);
  files[name] = bytes;
}
for (const px of [128,300]) png('shared/icon-' + px + '.png',[px,px]);
for (const name of ['small-promo-tile.png','edge-large-promo-tile-1400x560.png']) png('shared/'+name,sizes[name]);

const csv = [['Locale','Language','Name','Summary','Description','Search terms',...screenshots]];
const index = [
  '# Marketing kit · ' + version, '',
  'Each language folder contains a plain-text description, listing metadata, five screenshots, three promotional tiles, a social preview and a looping demo. The popup uses sample data. The format selector is expanded as a listbox for capture.', '',
  '[All listings and captions (CSV)](listings.csv) · [128 px icon](shared/icon-128.png) · [300 px logo](shared/icon-300.png)', '',
  '## Upload guide', '',
  '1. Match the store language to a folder below. Use the name and summary from the package, the long description from `description.txt` and the search terms from `listing.json` where supported.',
  '2. Upload the five 1280 × 800 PNGs in the order shown. The captions in `listing.json` use that same order.',
  '3. Chrome shares promotional images across languages. Use the [small tile](shared/small-promo-tile.png) and [marquee](shared/edge-large-promo-tile-1400x560.png) without text. For Edge use the 300 px logo and the localized 440 × 280 and 1400 × 560 tiles.',
  '4. Use `social-preview.png` (1200 × 630), `large-promo-tile.png` (920 × 680) and `popup-demo.gif` (800 × 500) for social posts and documentation. Keep these separate from the extension ZIP.', '',
  'The Chrome and Edge listings use the same copy. For Firefox, use the matching language where available. Reviewer notes and privacy disclosures are separate from public marketing copy.', '',
  '## Languages', '',
  '| Locale | Language | Listing | Screenshots | Demo | Social |',
  '|---|---|---|---|---|---|',
];
for (const locale of locales) {
  const expected = listing(locale, path.join(root, 'public')).metadata;
  const file = name => locale + '/' + name;
  for (const [name,size] of Object.entries(sizes)) png(file(name),size);
  for (const name of ['listing.json','description.txt','popup-demo.gif']) files[file(name)] = read(file(name));
  const gif = files[file('popup-demo.gif')];
  assert.equal(gif.subarray(0,6).toString(),'GIF89a', locale);
  assert.deepEqual([gif.readUInt16LE(6),gif.readUInt16LE(8),gif.at(-1)],[800,500,59],locale);
  assert.equal(gifFrames(gif, locale), screenshots.length, locale);
  const m = JSON.parse(files[file('listing.json')]);
  assert.deepEqual(m, expected, 'Regenerate stale listing for ' + locale);
  assert.equal(m.description,files[file('description.txt')].toString().replaceAll('\r\n','\n').trim(),locale);
  assert.equal(m.description.split('\n• ').length - 1,16,locale);
  assert.equal(m.captions.length,5,locale);
  const tag = locale.replace('_','-');
  const language = new Intl.DisplayNames([tag],{type:'language'}).of(tag);
  csv.push([locale,language,m.name,m.summary,m.description,m.terms.join(', '),...m.captions]);
  const shotLinks = screenshots.map((s,i) => '[' + (i+1) + '](' + file(s+'.png') + ')').join(' · ');
  index.push('| ['+locale+']('+locale+'/) | '+language+' | [Text]('+file('description.txt')+') · [JSON]('+file('listing.json')+') | '+shotLinks+' | [GIF]('+file('popup-demo.gif')+') | [PNG]('+file('social-preview.png')+') |');
}
files['README.md'] = Buffer.from(index.join('\n')+'\n');
files['listings.csv'] = Buffer.from('\uFEFF'+csv.map(row=>row.map(cell=>'"'+cell.replaceAll('"','""')+'"').join(',')).join('\r\n')+'\r\n');
for (const name of ['README.md','listings.csv']) fs.writeFileSync(path.join(dir,name),files[name]);

// Keep the public paths used in existing READMEs and store instructions.
const legacy = path.join(root,'docs/screenshots');
for (const name of [...Object.keys(sizes),'popup-demo.gif']) {
  const dest = name === 'social-preview.png' ? path.join(root,'docs',name) : path.join(legacy,name);
  fs.writeFileSync(dest,files['en/'+name]);
}
fs.writeFileSync(path.join(legacy,'icon-128.png'),files['shared/icon-128.png']);
for (const locale of ['ar','de','es','pt_BR','ru','zh_CN'])
  fs.writeFileSync(path.join(legacy,'popup-'+locale+'.png'),files[locale+'/popup.png']);
const dest = path.join(root,'dist','marketing-'+version+'.zip');
fs.mkdirSync(path.dirname(dest),{recursive:true});
fs.writeFileSync(dest,zipSync(files,{level:1}));
console.log('Verified',locales.length,'locales and packaged',Object.keys(files).length,'files at',dest);
