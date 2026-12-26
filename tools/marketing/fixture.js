// Loaded only by the screenshot renderer, never shipped in the extension.
const { messages, locale, dir } = parent.campaign;
const meta = { '@@ui_locale': locale, '@@bidi_dir': dir };
chrome.i18n = {
  getMessage(key, args = []) {
    const message = meta[key] || messages[key];
    if (!message) throw new Error('Missing message ' + key);
    return message.replace(/\$(\d)/g, (_, n) => args[n - 1]);
  },
};
chrome.cookies = { getAll: async () => [{ name: 'LOGIN_INFO', value: 'fixture' }] };
chrome.tabs = { query: async () => { throw new Error('Local preview'); } };
chrome.runtime = { id: 'fixture' };
chrome.declarativeNetRequest = { updateSessionRules: async () => {} };
const id = n => 'UC' + String(n).padStart(22, '0');
const previous = Array.from({ length: 97 }, (_, n) => ({ id: id(n), title: 'Studio ' + n }));
chrome.storage = { local: {
  get: async key => ({ [key]: { channels: previous } }),
  set: async () => {},
} };
navigator.clipboard.writeText = async () => {};
const rows = Array.from({ length: 100 }, (_, n) => ({
  channelRenderer: { channelId: id(n), title: { simpleText: 'Studio ' + n } },
}));
const first = { contents: { twoColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: {
  selected: true, title: { simpleText: '100 subscriptions' },
  content: [...rows.slice(0, 64), { continuationItemRenderer: {
    continuationEndpoint: { continuationCommand: { token: 'fixture' } },
  } }],
} }] } } };
const continuation = new Promise(resolve => { window.finishExport = resolve; });
const start = Date.now();
let elapsed = 0;
Date.now = () => start + elapsed;
window.fetch = async url => {
  if (url.includes('/feed/channels')) {
    elapsed = 7000;
    return new Response('<script id="yt-initial-data">' + JSON.stringify(first) +
      '</script><script>ytcfg.set({"INNERTUBE_API_KEY":"fixture"});</script>');
  }
  if (!url.includes('/youtubei/v1/browse')) throw new Error('Unexpected fixture request');
  await continuation;
  return Response.json(rows.slice(64));
};
window.importList = () => {
  const list = rows.map((_, n) => id(n) + ',https://www.youtube.com/channel/' + id(n) +
    ',' + (n < 12 ? 'Studio' : 'Workshop') + ' ' + n).join('\n');
  const file = new File([list], 'subscriptions.csv', { type: 'text/csv' });
  const transfer = new DataTransfer();
  transfer.items.add(file);
  const input = document.querySelector('input[type=file]');
  input.files = transfer.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
};
