/*
 * Local import/conversion for subscription lists.
 *
 * Parses the formats other tools produce — Google Takeout .zip / .csv
 * (any account language: parsing is positional, header text is never
 * trusted), NewPipe JSON, Takeout/API JSON, rich JSON, Invidious JSON,
 * OPML, Netscape HTML bookmarks, and plain URL/TSV lists — into the same
 * canonical Channel shape the exporter serializes. Everything is parsed
 * locally; importing never subscribes/unsubscribes anything.
 */
import { unzipSync } from 'fflate';
import type { Channel } from './exporter';
import { extractHandle } from './handle';

export class ImportError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'ImportError';
    this.code = code;
  }
}

const UC_ID_RE = /UC[\w-]{22}/;

function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function stripNewlines(text: string): string {
  return text.replace(/[\r\n]+/g, ' ');
}

function extractChannelId(text: string): string | null {
  const m = text.match(UC_ID_RE);
  return m ? m[0] : null;
}

function makeChannel(partial: {
  id?: string | null;
  title?: string | null;
  handle?: string | null;
  url?: string | null;
  subscribers?: number | null;
}): Channel {
  const id = partial.id && /^UC[\w-]{22}$/.test(partial.id) ? partial.id : null;
  const handle = partial.handle ? (partial.handle.startsWith('@') ? partial.handle : `@${partial.handle}`) : null;
  const title = stripNewlines(partial.title || '').trim();
  const channelUrl = id
    ? `https://www.youtube.com/channel/${id}`
    : handle
      ? `https://www.youtube.com/${handle}`
      : (partial.url || '').trim();
  return {
    id: id || '',
    channel: title,
    title,
    channel_url: channelUrl,
    uploader_id: handle,
    uploader_url: handle ? `https://www.youtube.com/${handle}` : null,
    channel_follower_count: partial.subscribers != null && Number.isSafeInteger(partial.subscribers)
      && partial.subscribers >= 0 ? partial.subscribers : null,
    playlist_count: null,
    description: null,
    thumbnails: [],
    channel_is_verified: null,
  };
}

function dedupeChannels(channels: Channel[]): Channel[] {
  const seen = new Set<string>();
  const out: Channel[] = [];
  for (const c of channels) {
    if (!c.id && !c.uploader_id) continue;
    const key = c.id || c.channel_url.toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(c);
  }
  return out;
}

/* RFC 4180 CSV parser (quoted cells, doubled quotes, CRLF/LF). */
function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  if (inQuotes) return []; // A truncated quoted row could swallow the rest of the list.
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export function parseTakeoutCsv(text: string): Channel[] {
  const rows = parseCsvRows(text).filter((r) => r.some((c) => c.trim() !== ''));
  const channels: Channel[] = [];
  const extended = rows[0]?.[3] === 'Handle' && rows[0]?.[4] === 'Subscribers';
  rows.forEach((cells) => {
    if (cells.length < 2) return;
    const id = extractChannelId(cells[0] || '') || extractChannelId(cells[1] || '');
    const handle = extractHandle(cells[1]) ||
      (extended ? extractHandle((cells[3] || '').replace(/^'@/, '@')) : null);
    if (!id && !handle) return;
    const subscribers = extended && /^\d+$/.test(cells[4]) ? Number(cells[4]) : null;
    channels.push(makeChannel({ id, title: cells[2], handle, subscribers }));
  });
  return dedupeChannels(channels);
}

export function parsePlainList(text: string): Channel[] {
  const channels: Channel[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || (!line.includes('\t') && /^[#;\]]/.test(line))) continue;
    // Our own TSV text format: Title<TAB>URL
    const tabIdx = line.indexOf('\t');
    let title = '';
    let rest = line;
    if (tabIdx > 0) {
      title = line.slice(0, tabIdx).trim();
      rest = line.slice(tabIdx + 1).trim();
    }
    // Markdown list item: - [Title](URL)
    const md = rest.match(/\[((?:\\.|[^\]\\])*)\]\(([^)\s]+)\)/);
    const trailingHandle = md ? extractHandle(rest.slice((md.index ?? 0) + md[0].length)) : null;
    if (md) {
      title = md[1].replace(/\\([\\[\]<>|])/g, '$1');
      rest = md[2];
    }
    const urlToken = rest.split(/\s+/).find((tok) => /youtube\.com|youtu\.be|^@|UC[\w-]{22}/.test(tok)) || rest;
    const url = urlToken.replace(/^[([{<]+|[)\]}>.,;]+$/g, '');
    const id = extractChannelId(url);
    const handle = extractHandle(url) || trailingHandle;
    if (!id && !handle) continue;
    channels.push(makeChannel({ id, title: title || handle || id || '', handle, url }));
  }
  return dedupeChannels(channels);
}

export function parseJsonText(text: string): Channel[] {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return [];
  }
  if (Array.isArray(data)) {
    // Takeout/API JSON array, bare ID strings, or mixed.
    const channels: Channel[] = [];
    for (const item of data as any[]) {
      if (typeof item === 'string') {
        const id = extractChannelId(item);
        if (id) channels.push(makeChannel({ id, title: '' }));
      } else if (item && typeof item === 'object') {
        const channelId = item.snippet?.resourceId?.channelId || item.channelId || item.id;
        const title = item.snippet?.title || item.title || item.name || '';
        const url = item.channelUrl || item.url || (channelId ? `https://www.youtube.com/channel/${channelId}` : '');
        channels.push(makeChannel({ id: channelId || extractChannelId(url), title, handle: item.handle || extractHandle(url), url }));
      }
    }
    return dedupeChannels(channels);
  }

  if (data && typeof data === 'object') {
    const obj = data as any;
    if (Array.isArray(obj.subscriptions)) {
      // NewPipe previous-export shape or Invidious {subscriptions:[ids]}.
      const channels: Channel[] = [];
      for (const entry of obj.subscriptions) {
        if (typeof entry === 'string') {
          const id = extractChannelId(entry);
          if (id) channels.push(makeChannel({ id, title: '' }));
        } else if (entry && typeof entry === 'object') {
          const url = entry.url || entry.channelUrl || '';
          channels.push(
            makeChannel({
              id: entry.channelId || entry.id || extractChannelId(url),
              title: entry.name || entry.title || '',
              handle: entry.handle || extractHandle(url),
              url,
            }),
          );
        }
      }
      return dedupeChannels(channels);
    }
    if (Array.isArray(obj.channels)) {
      // Rich JSON envelope (this extension's own format).
      return dedupeChannels(
        obj.channels.map((c: any) =>
          makeChannel({ id: c.channelId, title: c.title, handle: c.handle, url: c.channelUrl, subscribers: c.subscribers }),
        ),
      );
    }
  }
  return [];
}

function parseAttrs(tagInner: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([\w-]+)\s*=\s*"([^"]*)"|([\w-]+)\s*=\s*'([^']*)'/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tagInner))) {
    const name = (m[1] || m[3]).toLowerCase();
    attrs[name] = decodeEntities(m[2] ?? m[4] ?? '');
  }
  return attrs;
}

export function parseOpmlText(text: string): Channel[] {
  const channels: Channel[] = [];
  const re = /<outline\b([^>]*)>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const attrs = parseAttrs(m[1]);
    if (!attrs.xmlurl && !attrs.htmlurl) continue;
    let id = extractChannelId(attrs.xmlurl || '');
    if (!id) {
      const uulf = (attrs.xmlurl || '').match(/playlist_id=UULF([\w-]{22})/);
      if (uulf) id = `UC${uulf[1]}`;
    }
    if (!id) id = extractChannelId(attrs.htmlurl || '');
    channels.push(
      makeChannel({
        id,
        title: attrs.text || attrs.title || '',
        handle: extractHandle(attrs.htmlurl || ''),
        url: attrs.htmlurl,
      }),
    );
  }
  return dedupeChannels(channels);
}

export function parseBookmarksText(text: string): Channel[] {
  const channels: Channel[] = [];
  const re = /<A\s[^>]*HREF="([^"]*)"[^>]*>([\s\S]*?)<\/A>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const url = decodeEntities(m[1]);
    const title = decodeEntities(m[2].replace(/<[^>]*>/g, ''));
    const id = extractChannelId(url);
    const handle = extractHandle(url);
    if (!id && !handle) continue;
    channels.push(makeChannel({ id, title, handle, url }));
  }
  return dedupeChannels(channels);
}

export function unzipTakeoutCsv(bytes: Uint8Array): string {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: file => /\.csv$/i.test(file.name) && file.originalSize <= MAX_IMPORT_BYTES });
  } catch {
    throw new ImportError('IMPORT_UNSUPPORTED', 'That archive could not be read.');
  }
  const names = Object.keys(files);
  if (!names.length) {
    throw new ImportError('IMPORT_NO_CSV_IN_ZIP', 'That archive has no subscriptions.csv in it.');
  }
  const decoder = new TextDecoder();
  const preferred = names.find(n => /(^|\/)subscriptions\.csv$/i.test(n));
  if (preferred) return decoder.decode(files[preferred]);
  // Takeout localizes both folder and file names. Other CSVs can precede subscriptions.
  for (const name of names) {
    const text = decoder.decode(files[name]);
    if (parseTakeoutCsv(text).length) return text;
  }
  throw new ImportError('IMPORT_EMPTY', 'No channels were found in that file.');
}

export interface ImportResult {
  channels: Channel[];
  source: string;
}

const MAX_IMPORT_BYTES = 20 * 1024 * 1024;

/**
 * Sniff and parse an imported file. Accepts raw bytes (preferred; handles
 * .zip) or decoded text. Throws ImportError with a stable code
 * (IMPORT_NO_CSV_IN_ZIP / IMPORT_UNSUPPORTED / IMPORT_EMPTY) for the
 * popup to localize.
 */
export function importChannels(input: { filename?: string; bytes?: Uint8Array; text?: string }): ImportResult {
  let bytes = input.bytes;
  let text = input.text;
  if (bytes && bytes.length > MAX_IMPORT_BYTES) {
    throw new ImportError('IMPORT_UNSUPPORTED', 'That file is too large to import.');
  }
  if (!text && bytes) {
    const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
    if (isZip) {
      text = unzipTakeoutCsv(bytes);
      const channels = parseTakeoutCsv(text);
      if (!channels.length) throw new ImportError('IMPORT_EMPTY', 'No channels were found in that file.');
      return { channels, source: 'zip' };
    }
    text = new TextDecoder().decode(bytes);
  }
  if (text == null) throw new ImportError('IMPORT_UNSUPPORTED', "That file type isn't supported yet.");

  const head = text.slice(0, 4000).trimStart().toLowerCase();
  let channels: Channel[] = [];
  let source = 'list';
  const isTsv = /^[^\r\n]*\t(?:https?:\/\/|@|UC[\w-]{22})/i.test(head);
  if (isTsv || /^\[[^\r\n]*\]\(https?:\/\//.test(head)) {
    channels = parsePlainList(text);
  } else if (head.startsWith('<')) {
    if (head.includes('<opml') || head.includes('<outline')) {
      channels = parseOpmlText(text);
      source = 'opml';
    } else {
      channels = parseBookmarksText(text);
      source = 'bookmarks';
    }
  } else if (head.startsWith('{') || head.startsWith('[')) {
    channels = parseJsonText(text);
    source = 'json';
  } else {
    const firstDataLine = text.split(/\r?\n/).find(l => l.trim() && !/^\s*[#;\]]/.test(l)) || '';
    const columns = firstDataLine.split(',');
    const looksCsv = !firstDataLine.includes('\t') &&
      (columns.length >= 3 || (columns.length === 2 && UC_ID_RE.test(columns[0])));
    if (looksCsv) {
      channels = parseTakeoutCsv(text);
      source = 'csv';
    } else {
      channels = parsePlainList(text);
      source = 'list';
    }
  }
  if (!channels.length) throw new ImportError('IMPORT_EMPTY', 'No channels were found in that file.');
  return { channels, source };
}

/* ---------------- snapshot diff + filtering (popup helpers) ---------------- */

export interface SnapshotChannel {
  id: string;
  title: string;
}

export function makeSnapshot(channels: Channel[]): SnapshotChannel[] {
  return channels.map((c) => ({ id: c.id || c.channel_url, title: c.title }));
}

export function channelKey(c: { id: string; title?: string }): string {
  return c.id;
}

export function diffChannels(
  previous: SnapshotChannel[],
  current: Array<Pick<Channel, 'id' | 'channel_url'> & { id: string }>,
): { added: number; removed: number } {
  const prevKeys = new Set(previous.map((c) => c.id));
  const curKeys = new Set(current.map((c) => c.id || c.channel_url));
  let added = 0;
  for (const k of curKeys) if (!prevKeys.has(k)) added++;
  let removed = 0;
  for (const k of prevKeys) if (!curKeys.has(k)) removed++;
  return { added, removed };
}

export function filterChannels(channels: Channel[], query: string): Channel[] {
  const q = query.trim().toLowerCase();
  if (!q) return channels;
  return channels.filter(
    (c) =>
      c.title.toLowerCase().includes(q) ||
      (c.uploader_id || '').toLowerCase().includes(q) ||
      c.id.toLowerCase().includes(q),
  );
}
