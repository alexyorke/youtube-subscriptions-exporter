import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const read = f => fs.readFileSync(f, 'utf8');
const copy = new Map(read(new URL('./copy.psv', import.meta.url)).trim().split(/\r?\n/).slice(1).map(line => {
  const [locale, ...fields] = line.split('|');
  assert.equal(fields.length, 5, locale);
  return [locale, fields];
}));
const formats = JSON.parse(read(new URL('../../src/format-options.json', import.meta.url)));

export function listing(locale, source) {
  const messages = Object.fromEntries(Object.entries(JSON.parse(read(path.join(source,'_locales',locale,'messages.json'))))
    .map(([key, value]) => [key, value.message]));
  const [backup, formatCount, instructions, keywords, versionNote] = copy.get(locale) ||
    (locale.startsWith('en_') && copy.get('en')) || [];
  assert.ok(keywords && versionNote?.trim(), 'Missing copy for ' + locale);
  const { appName: name, appDescription: summary, disclaimer, importHint, noShortsHint } = messages;
  const options = formats.map(({labelKey, version}) => {
    assert.ok(messages[labelKey], labelKey);
    return version ? `${messages[labelKey]} · ${version}` : messages[labelKey];
  });
  const description = [disclaimer, backup, instructions, formatCount + '\n' + versionNote,
    options.map(o => '• ' + o).join('\n'),
    messages.importButton + '\n' + importHint, messages.fmtOpmlNoShorts + '\n' + noShortsHint].join('\n\n');
  const terms = [...keywords.split(','), 'CSV', 'OPML', 'NewPipe', 'FreeTube'];
  const captions = [backup, formatCount, messages.copying, messages.copiedOther.replace('$1', '100'), messages.searchPlaceholder.replace(/…$/, '')];
  assert.ok(summary.length <= 132 && name.length <= 45 && description.length >= 250 && description.length <= 10000, locale);
  assert.ok(terms.length <= 7 && terms.every(t => t && t.length <= 30) && terms.join(' ').split(/\s+/).length <= 21, locale);
  assert.ok(!/\$\d|undefined|__MSG_/.test(description + captions.join('')), locale);
  const dir = ['ar','fa','he'].includes(locale) ? 'rtl' : 'ltr';
  return { locale, dir, messages, captions, metadata:{locale, name, summary, description, terms, captions} };
}
