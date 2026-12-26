/*
 * YouTube subscriptions exporter — clean port of yt-dlp's `feed/channels` logic
 * (yt_dlp/extractor/youtube/_tab.py `YoutubeTabIE` + `_extract_channel_renderer`),
 * simplified for this one job. Deliberately drops yt-dlp's multi-client matrices,
 * PO-token policies and delegated-session handling.
 *
 * How it works:
 *  1. GET https://www.youtube.com/feed/channels (browser sends the user's cookies
 *     with `credentials: 'include'`; in tests the caller injects them instead).
 *  2. Parse the embedded `ytInitialData` JSON (and `ytcfg` for the API key/context).
 *  3. Walk the JSON for `channelRenderer` objects -> one subscription each.
 *  4. Follow `continuationItemRenderer` tokens against the InnerTube `browse`
 *     endpoint (SAPISIDHASH auth from the SAPISID cookie, as yt-dlp does in
 *     `_base.py` `_get_sid_authorization_header`), de-duping by channel ID.
 * One extra paced request to the InnerTube `guide` endpoint (the sidebar
 * payload) yields a verified subscription total up front for ETA progress;
 * it is best-effort only and never blocks the export.
 *
 * This module is built twice: bundled into the React popup, and as a classic
 * IIFE script (build/exporter.js) injected into youtube.com pages (MAIN world),
 * where it exposes `globalThis.YouTubeSubscriptionsExporter`. Cookie retrieval
 * is the caller's job (`chrome.cookies` in the popup), which keeps this core
 * testable without a browser.
 */

import { extractHandle } from './handle';
import fallbackRules from './fallback-rules.json';

// The installed ID varies between unpacked, Chrome and Edge builds. Scope
// the rule at runtime, only when falling back from the normal page export.
async function prepareDirectFallback(): Promise<void> {
  const rules = fallbackRules.map(rule => ({
    ...rule,
    condition: { ...rule.condition, initiatorDomains: [chrome.runtime.id] },
  })) as chrome.declarativeNetRequest.Rule[];
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: rules.map(rule => rule.id),
    addRules: rules,
  });
}

const FEED_URL = 'https://www.youtube.com/feed/channels';
const API_URL = 'https://www.youtube.com/youtubei/v1/browse';
const GUIDE_URL = 'https://www.youtube.com/youtubei/v1/guide';
const ORIGIN = 'https://www.youtube.com';
// Fallback only, mirroring yt-dlp's web-client default (_base.py INNERTUBE_CLIENTS.web);
// normally the page's own ytcfg provides the current client version.
const DEFAULT_CLIENT_VERSION = '2.20260708.00.00';
const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';

export interface CookieLike {
  name: string;
  value: string;
  domain?: string;
}

export interface Channel {
  id: string;
  channel: string;
  title: string;
  channel_url: string;
  uploader_id: string | null;
  uploader_url: string | null;
  channel_follower_count: number | null;
  playlist_count: number | null;
  description: string | null;
  thumbnails: Array<{ url: string; width: number | null; height: number | null }>;
  channel_is_verified: boolean | null;
}

export interface ProgressPayload {
  page: number;
  fetched: number;
  totalSubscriptions: number | null;
  elapsedMs: number;
  etaMs: number | null;
}

export type FetchFn = (url: string, options?: Record<string, unknown>) => Promise<any>;

export interface ExportOptions {
  cookies?: CookieLike[] | (() => Promise<CookieLike[]>);
  fetchFn?: FetchFn;
  onProgress?: (p: ProgressPayload) => void;
  maxPages?: number | null;
  requestDelayMs?: number;
  maxRetries?: number;
  sleepFn?: (ms: number) => Promise<void>;
  fetchGuideTotal?: boolean;
  shouldCancel?: () => boolean;
}

/** Minimal structural subset of chrome.tabs/chrome.scripting used below. */
interface ExportTab {
  id?: number;
  active?: boolean;
  url?: string;
  status?: string;
  discarded?: boolean;
  pendingUrl?: string;
}

export interface ChromeApiLike {
  tabs: {
    query: (query: { url: string[] }) => Promise<ExportTab[]>;
    create: (props: { url: string; active: boolean }) => Promise<{ id?: number }>;
    remove: (tabId: number) => Promise<void>;
    get: (tabId: number) => Promise<ExportTab>;
    onUpdated: {
      addListener: (fn: (id: number, info: { status?: string }) => void) => void;
      removeListener: (fn: (id: number, info: { status?: string }) => void) => void;
    };
  };
  scripting: {
    executeScript: (opts: Record<string, unknown>) => Promise<Array<{ result?: unknown; documentId?: string }>>;
  };
}

/* ---------------- pure helpers ---------------- */

function textOf(node: any): string | null {
  if (!node || typeof node !== 'object') return null;
  if (typeof node.simpleText === 'string') return node.simpleText;
  if (Array.isArray(node.runs)) {
    const text = node.runs.map((r: any) => r.text || '').join('');
    return text === '' ? null : text;
  }
  return null;
}

/* Locale-aware count parsing for subscriber/video counts, which YouTube
 * localizes ("3,3 Mio." in German, "147.000 Abonnenten", 1.2万 in Japanese).
 * Metadata only — channel IDs/titles are unaffected. */
function parseLocalizedNumber(numStr: string, hasSuffixMult: boolean): number {
  let s = numStr.trim();
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    const dec = Math.max(lastDot, lastComma);
    s = s.slice(0, dec).replace(/[.,]/g, '') + '.' + s.slice(dec + 1);
  } else if (lastComma >= 0) {
    const parts = s.split(',');
    if (parts.length > 2 || (parts[1].length === 3 && !hasSuffixMult)) s = s.replace(/,/g, '');
    else s = s.replace(',', '.');
  } else if (lastDot >= 0) {
    const parts = s.split('.');
    if (parts.length > 2 || (parts[1].length === 3 && !hasSuffixMult && parts[0].length <= 3)) {
      s = s.replace(/\./g, '');
    }
  }
  return parseFloat(s);
}

function parseCount(text: unknown): number | null {
  if (!text) return null;
  const m = String(text).replace(/\u00a0/g, ' ').match(/([\d][\d.,]*)\s*(.*)/);
  if (!m) return null;
  const suffix = (m[2] || '').toLowerCase();
  let mult = 1;
  if (/億|亿|억/.test(suffix)) mult = 1e8;
  else if (/billion|mrd|milliard/.test(suffix)) mult = 1e9;
  else if (/百万|million|mio|millones|milhões|miljoen|مليون/.test(suffix)) mult = 1e6;
  else if (/万|만/.test(suffix)) mult = 1e4;
  else if (/千|천|ألف|thousand|tausend/.test(suffix)) mult = 1e3;
  else if (/^[k]/.test(suffix)) mult = 1e3;
  else if (/^[m]/.test(suffix)) mult = 1e6;
  else if (/^[b]/.test(suffix)) mult = 1e9;
  const value = parseLocalizedNumber(m[1], mult > 1);
  return Number.isFinite(value) ? Math.round(value * mult) : null;
}

function channelTitle(channel: Pick<Channel, 'title' | 'channel'>): string {
  return channel.title || channel.channel || '';
}

function extractChannel(renderer: any): Channel | null {
  const channelId = renderer && renderer.channelId;
  if (typeof channelId !== 'string' || !channelId) return null;
  const title = textOf(renderer.title) || '';
  const endpoint = renderer.navigationEndpoint;
  const subscriberText = textOf(renderer.subscriberCountText);
  const videoText = textOf(renderer.videoCountText);
  // Some feed layouts put the handle in subscriberCountText and the
  // subscriber count in videoCountText. Digits in a handle are not a count.
  const handleInCount = subscriberText?.startsWith('@') ? extractHandle(subscriberText) : null;
  const handle = extractHandle(endpoint?.browseEndpoint?.canonicalBaseUrl || '')
    || extractHandle(endpoint?.commandMetadata?.webCommandMetadata?.url || '') || handleInCount;
  const badges = renderer.ownerBadges || renderer.badges || [];
  return {
    id: channelId,
    channel: title,
    title,
    channel_url: `${ORIGIN}/channel/${channelId}`,
    uploader_id: handle,
    uploader_url: handle ? `${ORIGIN}/${handle}` : null,
    channel_follower_count: handleInCount ? parseCount(videoText) : parseCount(subscriberText) ?? parseCount(videoText),
    playlist_count: subscriberText && !handleInCount ? parseCount(videoText) : null,
    description: textOf(renderer.descriptionSnippet),
    thumbnails: (renderer.thumbnail?.thumbnails || [])
      .filter((t: any) => t && t.url)
      .map((t: any) => ({ url: t.url, width: t.width || null, height: t.height || null })),
    channel_is_verified: Array.isArray(badges) && /verified/i.test(JSON.stringify(badges)) ? true : null,
  };
}

function walk(node: any, seen: Set<unknown>, visit: (node: any) => void): void {
  if (!node || typeof node !== 'object' || seen.has(node)) return;
  seen.add(node);
  visit(node);
  for (const child of Array.isArray(node) ? node : Object.values(node)) walk(child, seen, visit);
}

function collectChannels(payload: unknown): Channel[] {
  const channels: Channel[] = [];
  walk(payload, new Set(), (node: any) => {
    if (node.channelRenderer) {
      const channel = extractChannel(node.channelRenderer);
      if (channel) channels.push(channel);
    }
  });
  return channels;
}

function findContinuationToken(node: any, seen: Set<unknown> = new Set()): string | null {
  if (!node || typeof node !== 'object' || seen.has(node)) return null;
  seen.add(node);
  const token = node.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token;
  if (typeof token === 'string' && token) return token;
  for (const child of Array.isArray(node) ? node : Object.values(node)) {
    const found = findContinuationToken(child, seen);
    if (found) return found;
  }
  return null;
}

/* Balanced-brace JSON extraction (string/escape aware) — more robust than a
 * single regex over a multi-KB script blob. */
function balancedJsonFrom(text: string, fromIndex: number): any | null {
  const start = text.indexOf('{', fromIndex);
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) {
      try { return JSON.parse(text.slice(start, i + 1)); } catch { return null; }
    }
  }
  return null;
}

function extractYtInitialData(html: string | null | undefined): any | null {
  if (!html) return null;
  const dedicated = html.match(/<script\b[^>]*\bid=["']yt-initial-data["'][^>]*>([\s\S]*?)<\/script>/i);
  if (dedicated) {
    try { return JSON.parse(dedicated[1].trim()); } catch { /* fall through */ }
  }
  const marker = html.search(/(?:window\s*\[\s*["']ytInitialData["']\s*\]|ytInitialData)\s*=/);
  return marker >= 0 ? balancedJsonFrom(html, marker) : null;
}

function extractYtcfg(html: string | null | undefined): any {
  if (!html) return {};
  // Pages contain several `ytcfg.set(...)` calls; only one is the config object.
  // Try each candidate (plus `ytConfigData = {...}`) and keep the first that parses
  // and actually carries Innertube config keys.
  const markers = [
    ...html.matchAll(/ytcfg\.set\s*\(\s*/g),
    ...html.matchAll(/ytConfigData\s*=\s*/g),
  ].map((m) => m.index ?? 0);
  let fallback: any = {};
  for (const idx of markers) {
    const obj = balancedJsonFrom(html, idx);
    if (!obj) continue;
    if (obj.INNERTUBE_API_KEY || obj.INNERTUBE_CONTEXT) return obj;
    if (!Object.keys(fallback).length) fallback = obj;
  }
  if (Object.keys(fallback).length) return fallback;
  const key = html.match(/"INNERTUBE_API_KEY"\s*:\s*"([^"]+)"/)?.[1];
  return key ? { INNERTUBE_API_KEY: key } : {};
}

/* ---------------- InnerTube auth (SAPISIDHASH) ---------------- */

function pickCookie(cookies: CookieLike[] | null | undefined, name: string): string | null {
  const matches = (cookies || []).filter((c) => c.name === name && c.value);
  return (matches.find((c) => String(c.domain || '').includes('youtube')) || matches[0])?.value || null;
}

/* Signed-out iff there are no sign-in cookies at all. An empty list means
 * the browser has no youtube.com cookies (fresh/never-signed-in profile),
 * which is definitively signed out in browser contexts; the page-path
 * cookie merge still supplies document.cookie values before this check
 * runs there. */
function isSignedOutCookies(cookies: CookieLike[] | null | undefined): boolean {
  const list = cookies || [];
  return (
    !list.some((c) => c.name === 'LOGIN_INFO') &&
    !pickCookie(list, 'SAPISID') &&
    !pickCookie(list, '__Secure-3PAPISID')
  );
}

async function sha1Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function buildSidAuthorizationHeader(cookies: CookieLike[] | null | undefined): Promise<string | null> {
  const threePSapisid = pickCookie(cookies, '__Secure-3PAPISID');
  const sidValues: Array<[string, string | null]> = [
    ['SAPISIDHASH', pickCookie(cookies, 'SAPISID') || threePSapisid],
    ['SAPISID1PHASH', pickCookie(cookies, '__Secure-1PAPISID')],
    ['SAPISID3PHASH', threePSapisid],
  ].filter((entry): entry is [string, string] => !!entry[1]);
  if (!sidValues.length) return null;
  const ts = String(Math.round(Date.now() / 1000));
  const parts: string[] = [];
  for (const [scheme, sid] of sidValues) {
    parts.push(`${scheme} ${ts}_${await sha1Hex(`${ts} ${sid} ${ORIGIN}`)}`);
  }
  return parts.join(' ');
}

function buildContext(ytcfg: any, visitorData?: string | null): any {
  const raw = ytcfg && typeof ytcfg === 'object' ? ytcfg.INNERTUBE_CONTEXT : null;
  const ctx = raw && typeof raw === 'object' ? JSON.parse(JSON.stringify(raw)) : { client: {} };
  ctx.client = { clientName: 'WEB', ...(ctx.client || {}) };
  ctx.client.clientVersion ||= ytcfg?.INNERTUBE_CLIENT_VERSION || DEFAULT_CLIENT_VERSION;
  if (visitorData) ctx.client.visitorData = visitorData;
  Object.assign(ctx.client, { hl: 'en', timeZone: 'UTC', utcOffsetMinutes: 0 });
  return ctx;
}

/* ---------------- main export ---------------- */

function cancelledError(): Error & { code?: string } {
  const err = new Error('Export cancelled.') as Error & { code?: string };
  err.name = 'ExportCancelledError';
  err.code = 'EXPORT_CANCELLED';
  return err;
}

function throwIfCancelled(shouldCancel?: () => boolean): void {
  if (typeof shouldCancel === 'function' && shouldCancel()) throw cancelledError();
}

const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
const defaultSleepFn = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function parseRetryAfterMs(headers: any): number | null {
  try {
    const value = headers?.get?.('retry-after');
    if (!value) return null;
    const seconds = Number(value);
    if (Number.isFinite(seconds)) return Math.min(Math.max(seconds, 0) * 1000, 30000);
    const date = Date.parse(value);
    return Number.isFinite(date) ? Math.min(Math.max(date - Date.now(), 0), 30000) : null;
  } catch {
    return null;
  }
}

interface RetryOptions {
  what: string;
  requestDelayMs: number;
  maxRetries: number;
  sleepFn: (ms: number) => Promise<void>;
  shouldCancel?: () => boolean;
}

async function fetchWithRetries(fetchFn: FetchFn, url: string, options: Record<string, unknown>, { what, requestDelayMs, maxRetries, sleepFn, shouldCancel }: RetryOptions): Promise<any> {
  let lastError: any = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    throwIfCancelled(shouldCancel);
    if (attempt > 0) {
      await sleepFn(lastError.retryAfterMs ?? Math.min(requestDelayMs * 2 ** (attempt - 1), 30000));
      throwIfCancelled(shouldCancel);
    }
    let res: any;
    try {
      res = await fetchFn(url, options);
    } catch (e) {
      lastError = e;
      if (attempt === maxRetries) throw e;
      continue;
    }
    if (res.ok) return res;
    const err = new Error(`${what} failed: HTTP ${res.status}`) as Error & { status?: number; retryAfterMs?: number | null };
    err.status = res.status;
    err.retryAfterMs = parseRetryAfterMs(res.headers);
    if (!RETRYABLE_STATUSES.has(res.status) || attempt === maxRetries) throw err;
    lastError = err;
  }
  throw lastError;
}

function findTotalSubscriptions(data: any): number | null {
  const tabs = data?.contents?.twoColumnBrowseResultsRenderer?.tabs || [];
  const selected: any[] = [];
  for (const tab of tabs) {
    const r = tab.tabRenderer || tab.expandableTabRenderer;
    if (r && r.selected) selected.push(r);
  }
  // Pass 1: English wording (the feed is also fetched with hl=en).
  for (const r of selected) {
    for (const key of ['expandedText', 'expandedTitle', 'title']) {
      const m = (textOf(r[key]) || '').match(/([\d][\d,]*)\s*(?:subscriptions|channels)\b/i);
      if (m) return parseInt(m[1].replace(/,/g, ''), 10);
    }
  }
  // Pass 2: locale-agnostic — first localized number on the selected
  // subscriptions tab (e.g. "454 Abonnements", "454 件の登録者").
  for (const r of selected) {
    for (const key of ['expandedText', 'expandedTitle', 'title']) {
      const text = textOf(r[key]) || '';
      const m = text.match(/([\d][\d.,]*)/);
      if (m) {
        const value = parseLocalizedNumber(m[1], false);
        if (Number.isFinite(value) && value > 0) return Math.round(value);
      }
    }
  }
  return null;
}

function channelIdFromGuideEntry(entry: any): string | null {
  const ep = entry?.navigationEndpoint || entry?.endpoint || {};
  const bid = ep.browseEndpoint?.browseId;
  if (typeof bid === 'string' && bid.startsWith('UC')) return bid;
  const m = String(ep.commandMetadata?.webCommandMetadata?.url || '').match(/\/channel\/(UC[\w-]+)/);
  return m ? m[1] : null;
}

/* The guide (`POST /youtubei/v1/guide`, the same call the web sidebar makes)
 * contains every subscription in one response: a "Subscriptions" collapsible
 * whose sectionItems are the first few channels plus a collapsible entry
 * holding the rest in `expandableItems`. Counting those unique channel IDs
 * gives a verified total before paging — YouTube exposes no numeric total
 * field on feed/channels or in continuation tokens. */
function countGuideSubscriptions(guide: any): number | null {
  if (!guide || typeof guide !== 'object') return null;
  const candidates: Array<{ title: string; count: number }> = [];
  walk(guide, new Set(), (node: any) => {
    const col = node.guideCollapsibleSectionEntryRenderer;
    if (!col || !Array.isArray(col.sectionItems)) return;
    const ids = new Set<string>();
    for (const item of col.sectionItems) {
      const direct = channelIdFromGuideEntry(item.guideEntryRenderer);
      if (direct) {
        ids.add(direct);
        continue;
      }
      for (const ex of item.guideCollapsibleEntryRenderer?.expandableItems || []) {
        const cid = channelIdFromGuideEntry(ex.guideEntryRenderer);
        if (cid) ids.add(cid);
      }
    }
    if (!ids.size) return;
    const header = col.headerEntry?.guideEntryRenderer;
    const title = (textOf(header?.formattedTitle) || textOf(header?.title) || '').trim().toLowerCase();
    candidates.push({ title, count: ids.size });
  });
  const named = candidates.find((c) => c.title === 'subscriptions');
  if (named) return named.count;
  // Localized guide headers won't match 'subscriptions'. Accept the count
  // only when exactly one collapsible holds channel IDs (unambiguous);
  // with several candidates a max-count guess can invent a bogus total
  // that later masks a partial export — return unknown instead.
  return candidates.length === 1 ? candidates[0].count : null;
}

async function exportSubscriptions({
  cookies = [],
  fetchFn = ((url: string, options?: Record<string, unknown>) => fetch(url, options as RequestInit)) as FetchFn,
  onProgress = () => {},
  maxPages = null, // null = follow continuations until the feed ends; token/stall guards below terminate loops
  requestDelayMs = 750,
  maxRetries = 3,
  sleepFn = defaultSleepFn,
  fetchGuideTotal = true,
  shouldCancel = () => false,
}: ExportOptions = {}): Promise<Channel[]> {
  if (typeof fetchFn !== 'function') throw new Error('exportSubscriptions requires a fetchFn');
  const userAgent =
    (typeof navigator !== 'undefined' && navigator.userAgent) || DEFAULT_USER_AGENT;

  // Cookies may be a snapshot array or an async getter. A getter is re-read
  // before every API request (see buildApiHeaders) because YouTube rotates
  // SAPISID-family cookies on responses; a stale snapshot hash no longer
  // matches the cookie the browser actually sends, and continuations then
  // come back as empty 200 responses.
  const resolveCookies: () => Promise<CookieLike[]> =
    typeof cookies === 'function' ? (cookies as () => Promise<CookieLike[]>) : async () => cookies as CookieLike[];
  const initialCookies = (await resolveCookies()) || [];
  if (isSignedOutCookies(initialCookies)) {
    throw new Error('Not signed in to YouTube in this browser (no LOGIN_INFO/SAPISID cookie). Sign in at youtube.com and try again.');
  }
  throwIfCancelled(shouldCancel);

  const startTime = Date.now();
  const pageRes = await fetchWithRetries(
    fetchFn,
    // hl=en keeps tab/guide chrome in English regardless of account locale,
    // so total parsing stays deterministic (fallbacks handle the rest).
    `${FEED_URL}?hl=en`,
    { credentials: 'include', headers: { 'User-Agent': userAgent, 'Accept-Language': 'en-US,en;q=0.9' } },
    { what: `Fetching ${FEED_URL}`, requestDelayMs, maxRetries, sleepFn, shouldCancel },
  );
  const html = await pageRes.text();
  throwIfCancelled(shouldCancel);
  const data = extractYtInitialData(html);
  if (!data) throw new Error('Could not find ytInitialData in the YouTube response (incomplete or signed-out page).');

  const ytcfg = extractYtcfg(html);
  const apiKey = ytcfg.INNERTUBE_API_KEY;
  if (!apiKey) throw new Error('Could not find INNERTUBE_API_KEY in the YouTube page config.');
  let visitorData =
    ytcfg.VISITOR_DATA || ytcfg.INNERTUBE_CONTEXT?.client?.visitorData || data.responseContext?.visitorData || null;

  let totalSubscriptions = findTotalSubscriptions(data);
  const byId = new Map<string, Channel>();
  const addFrom = (payload: unknown): number => {
    let added = 0;
    for (const ch of collectChannels(payload)) {
      if (!byId.has(ch.id)) { byId.set(ch.id, ch); added++; }
    }
    return added;
  };

  const emitProgress = (pageNum: number): void => {
    const fetched = byId.size;
    const elapsedMs = Date.now() - startTime;
    const etaMs =
      totalSubscriptions != null && fetched > 0
        ? Math.round((Math.max(totalSubscriptions - fetched, 0) / fetched) * elapsedMs)
        : null;
    onProgress({ page: pageNum, fetched, totalSubscriptions, elapsedMs, etaMs });
  };

  const buildApiHeaders = async (context: any): Promise<Record<string, string>> => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': userAgent,
      'X-YouTube-Client-Name': '1',
      'X-YouTube-Client-Version': context.client.clientVersion,
      'X-Origin': ORIGIN,
      ...(visitorData ? { 'X-Goog-Visitor-Id': visitorData } : {}),
      ...(ytcfg.LOGGED_IN ? { 'X-Youtube-Bootstrap-Logged-In': 'true' } : {}),
    };
    const auth = await buildSidAuthorizationHeader((await resolveCookies()) || []);
    if (auth) headers.Authorization = auth;
    return headers;
  };

  const fetchGuideTotalCount = async (): Promise<void> => {
    if (!fetchGuideTotal || totalSubscriptions != null) return;
    try {
      if (requestDelayMs > 0) await sleepFn(requestDelayMs);
      throwIfCancelled(shouldCancel);
      const context = buildContext(ytcfg, visitorData);
      const guideRes = await fetchWithRetries(
        fetchFn,
        `${GUIDE_URL}?key=${encodeURIComponent(apiKey)}&prettyPrint=false`,
        {
          method: 'POST',
          credentials: 'include',
          headers: await buildApiHeaders(context),
          body: JSON.stringify({ context }),
        },
        { what: 'Fetching subscription guide (for total count)', requestDelayMs, maxRetries, sleepFn, shouldCancel },
      );
      const counted = countGuideSubscriptions(await guideRes.json().catch(() => null));
      // A count below what page 1 already fetched is a miscount (e.g. a
      // signed-out-style guide response); ignore it rather than letting a
      // bogus small total mask a partial export.
      if (counted != null && counted >= byId.size) totalSubscriptions = counted;
    } catch (e: any) {
      if (e && e.code === 'EXPORT_CANCELLED') throw e;
      // Guide total is a progress nicety only; the export continues without it.
    }
  };

  let page = 1;
  const fetchContinuationPage = async (token: string): Promise<any> => {
    const context = buildContext(ytcfg, visitorData);
    const res = await fetchWithRetries(
      fetchFn,
      `${API_URL}?key=${encodeURIComponent(apiKey)}&prettyPrint=false`,
      {
        method: 'POST',
        credentials: 'include',
        headers: await buildApiHeaders(context),
        body: JSON.stringify({ context, continuation: token }),
      },
      { what: `Continuation request (page ${page + 1})`, requestDelayMs, maxRetries, sleepFn, shouldCancel },
    );
    return res.json();
  };

  addFrom(data);
  if (totalSubscriptions != null && totalSubscriptions < byId.size) totalSubscriptions = null;

  await fetchGuideTotalCount();
  emitProgress(page);
  let token = findContinuationToken(data);
  const seenTokens = new Set<string>();

  while (token && (maxPages == null || page < maxPages)) {
    throwIfCancelled(shouldCancel);
    if (seenTokens.has(token)) break;
    seenTokens.add(token);
    if (requestDelayMs > 0) await sleepFn(requestDelayMs);
    throwIfCancelled(shouldCancel);
    const payload = await fetchContinuationPage(token);
    throwIfCancelled(shouldCancel);
    visitorData = payload.responseContext?.visitorData || visitorData;
    page++;
    const added = addFrom(payload);
    emitProgress(page);
    if (added === 0) break; // stall guard: server repeating a page under fresh tokens
    token = findContinuationToken(payload);
  }

  throwIfCancelled(shouldCancel);
  if (!byId.size) {
    throw new Error('No subscriptions found — sign in to YouTube in this browser and try again.');
  }
  // Never silently return a partial list: if a verified total is known and
  // paging stopped short of it (stall guard, missing continuation, or an
  // empty page from a signed-out-style response), fail loudly instead of
  // copying first-page-only content over the user's clipboard.
  if (totalSubscriptions != null && byId.size < totalSubscriptions) {
    throw new Error(
      `Export incomplete: fetched ${byId.size} of ${totalSubscriptions} subscriptions before the feed ended. Nothing was copied — please retry.`,
    );
  }
  return [...byId.values()];
}

/* ---------------- export formatters (all title-sorted) ---------------- */

function sortChannels(channels: Channel[]): Channel[] {
  return [...channels].sort((a, b) =>
    channelTitle(a).localeCompare(channelTitle(b), undefined, { sensitivity: 'base' }),
  );
}

function formatSubscriptionsText(channels: Channel[]): string {
  return sortChannels(channels)
    .map((c) => `${stripNewlines(channelTitle(c)).replace(/\t/g, ' ')}\t${c.channel_url}`)
    .join('\n');
}

function formatSubscriptionsUrls(channels: Channel[]): string {
  return sortChannels(channels)
    .map((c) => c.channel_url)
    .join('\n');
}

function csvCell(value: unknown): string {
  const s = String(value ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/* Spreadsheet formula-injection guard (CWE-1236): a cell beginning with
 * =, +, -, @, tab or CR can be executed as a formula by Excel/Sheets.
 * Neutralize with a leading apostrophe, which spreadsheet apps display
 * invisibly but treat as text. Channel titles are untrusted strings. */
function guardFormulaCell(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

/* Google Takeout subscriptions.csv layout: header row plus
 * `Channel Id,Channel Url,Channel Title` per row (importable by
 * NewPipe/FreeTube and spreadsheets). Importers read the channel ID
 * positionally from column 0, so the canonical English header is kept in
 * every locale. Title cells are formula-guarded; IDs/URLs cannot start
 * with a formula trigger. */
function formatSubscriptionsCsv(channels: Channel[]): string {
  const rows = sortChannels(channels).map((c) =>
    [c.id, c.channel_url, guardFormulaCell(stripNewlines(channelTitle(c)))].map(csvCell).join(','),
  );
  return ['Channel Id,Channel Url,Channel Title', ...rows].join('\n');
}

/* Extended analytics CSV for spreadsheets: same leading columns as strict
 * Takeout CSV plus Handle/Subscribers, prefixed with a UTF-8 BOM so Excel
 * detects the encoding. Title and handle cells are formula-guarded. */
function formatSubscriptionsCsvExtended(channels: Channel[]): string {
  const rows = sortChannels(channels).map((c) =>
    [
      c.id,
      c.channel_url,
      guardFormulaCell(stripNewlines(channelTitle(c))),
      guardFormulaCell(c.uploader_id || ''),
      c.channel_follower_count ?? '',
    ].map(csvCell).join(','),
  );
  return ['\uFEFFChannel Id,Channel Url,Channel Title,Handle,Subscribers', ...rows].join('\n');
}

function rssUrlForChannelId(channelId: string, noShorts = false): string {
  // UULF<rest> is YouTube's undocumented long-form-only playlist feed
  // (the channel_id=UC<rest> rewritten as playlist_id=UULF<rest>).
  return noShorts
    ? `${ORIGIN}/feeds/videos.xml?playlist_id=UULF${channelId.slice(2)}`
    : `${ORIGIN}/feeds/videos.xml?channel_id=${channelId}`;
}

function stripNewlines(text: string): string {
  return text.replace(/[\r\n]+/g, ' ');
}

function xmlEscapeAttr(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/* OPML 2.0 for RSS readers and feed-importing clients: every feed outline
 * carries text + title + type="rss" + xmlUrl + htmlUrl, wrapped in one
 * top-level folder (single-level aggregators still import everything).
 * Titles are newline-stripped before escaping — raw newlines inside
 * attribute values have caused parser vulnerabilities downstream. With
 * noShorts, the feed URL uses the undocumented UULF long-form playlist
 * convention instead of the standard channel_id feed. */
function formatSubscriptionsOpml(channels: Channel[], options: { noShorts?: boolean } = {}): string {
  const outlines = sortChannels(channels).map((c) => {
    const title = xmlEscapeAttr(stripNewlines(channelTitle(c)));
    const feed = rssUrlForChannelId(c.id, options.noShorts === true);
    return `<outline type="rss" text="${title}" title="${title}" xmlUrl="${xmlEscapeAttr(feed)}" htmlUrl="${xmlEscapeAttr(c.channel_url)}" />`;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    '<head><title>YouTube Subscriptions</title></head>',
    '<body>',
    '<outline text="YouTube Subscriptions" title="YouTube Subscriptions">',
    ...outlines,
    '</outline>',
    '</body>',
    '</opml>',
  ].join('\n');
}

/* NewPipe/FreeTube "previous export" JSON schema, matching the format
 * this repo's newpipe-export branch already produced. */
function formatNewPipeJson(channels: Channel[]): string {
  return JSON.stringify({
    app_version: '0.29.3',
    app_version_int: 1017,
    subscriptions: sortChannels(channels).map((c) => ({
      service_id: 0,
      url: c.channel_url,
      name: channelTitle(c),
    })),
  });
}

function thumbnailUrl(channel: Channel, index: number): string {
  const thumbs = channel.thumbnails || [];
  if (!thumbs.length) return '';
  return thumbs[index < 0 ? thumbs.length - 1 : Math.min(index, thumbs.length - 1)]?.url || '';
}

/* Google Takeout / YouTube Data API-like subscription resources,
 * following this repo's newpipe-export branch template (with
 * snippet.channelId populated, unlike the branch template). */
function formatTakeoutJson(channels: Channel[]): string {
  return JSON.stringify(
    sortChannels(channels).map((c) => ({
      kind: 'youtube#subscription',
      etag: '',
      id: '',
      contentDetails: { activityType: 'all', newItemCount: 0, totalItemCount: 0 },
      snippet: {
        channelId: c.id,
        title: channelTitle(c),
        description: c.description || '',
        publishedAt: '',
        thumbnails: {
          default: { url: thumbnailUrl(c, 0) },
          medium: { url: thumbnailUrl(c, -1) },
          high: { url: thumbnailUrl(c, -1) },
        },
        resourceId: { kind: 'youtube#channel', channelId: c.id },
      },
    })),
  );
}

/* FreeTube subscriptions export (.db): a single-line NeDB profile record
 * (plus the trailing newline FreeTube's importer expects), holding every
 * channel as {id, name, thumbnail} in the "All Channels" profile. Colours
 * are fixed to FreeTube's own example profile values. */
function formatFreeTubeDb(channels: Channel[]): string {
  const profile = {
    _id: 'allChannels',
    name: 'All Channels',
    bgColor: '#BD93F9',
    textColor: '#000000',
    subscriptions: sortChannels(channels).map((c) => ({
      id: c.id,
      name: channelTitle(c),
      thumbnail: thumbnailUrl(c, -1),
    })),
  };
  return JSON.stringify(profile) + '\n';
}

/* Invidious subscription_manager.json shape (subscriptions subset):
 * a bare array of channel IDs, which Invidious's importer reads directly. */
function formatInvidiousJson(channels: Channel[]): string {
  return JSON.stringify({ subscriptions: sortChannels(channels).map((c) => c.id) });
}

/* yt-dlp --batch-file format: one canonical channel URL per line, each
 * preceded by a `# Title (@handle)` comment so the file doubles as a
 * human-auditable archive manifest. Lines starting with #, ; or ] are
 * comments to yt-dlp, so titles are newline-stripped. */
function formatBatchTxt(channels: Channel[], exportedAt: Date = new Date()): string {
  const date = exportedAt.toISOString().slice(0, 10);
  const lines = [`# Exported by YouTube Subscriptions Exporter (${date})`];
  for (const c of sortChannels(channels)) {
    const handle = c.uploader_id ? ` (@${c.uploader_id.replace(/^@/, '')})` : '';
    lines.push(`# ${stripNewlines(channelTitle(c))}${handle}`, c.channel_url);
  }
  return lines.join('\n') + '\n';
}

function richChannelRecord(c: Channel): Record<string, unknown> {
  return {
    channelId: c.id,
    title: channelTitle(c),
    handle: c.uploader_id,
    channelUrl: c.channel_url,
    handleUrl: c.uploader_url,
    rssUrl: c.id ? rssUrlForChannelId(c.id) : null,
    rssNoShortsUrl: c.id ? rssUrlForChannelId(c.id, true) : null,
    subscribers: c.channel_follower_count,
  };
}

/* Rich structured JSON: structured snapshot (envelope with export metadata
 * plus titles, handles, URLs, subscriber counts and RSS feed URLs) for
 * jq/Python/diff workflows. */
function formatRichJson(channels: Channel[], exportedAt: Date = new Date()): string {
  const sorted = sortChannels(channels);
  return JSON.stringify(
    {
      exportedAt: exportedAt.toISOString(),
      source: 'youtube-subscriptions-exporter',
      count: sorted.length,
      channels: sorted.map(richChannelRecord),
    },
    null,
    2,
  );
}

/* NDJSON twin of the rich JSON records, one object per line for
 * line-oriented Unix tooling (grep/jq). */
function formatRichJsonl(channels: Channel[]): string {
  const lines = sortChannels(channels).map((c) => JSON.stringify(richChannelRecord(c)));
  return lines.length ? lines.join('\n') + '\n' : '';
}

function escapeMarkdownLinkText(text: string): string {
  return stripNewlines(text)
    .replace(/\\/g, '\\\\')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/</g, '\\<')
    .replace(/>/g, '\\>');
}

function escapeMarkdownCell(text: string): string {
  return escapeMarkdownLinkText(text).replace(/\|/g, '\\|');
}

/* Markdown bulleted list for notes/PKM vaults and documentation. */
function formatMarkdownList(channels: Channel[]): string {
  const lines = sortChannels(channels).map((c) => {
    const handle = c.uploader_id ? ` — ${c.uploader_id}` : '';
    return `- [${escapeMarkdownLinkText(channelTitle(c))}](${c.channel_url})${handle}`;
  });
  return lines.join('\n') + (lines.length ? '\n' : '');
}

/* Markdown table variant (Channel / Handle / Subscribers / RSS Feed). */
function formatMarkdownTable(channels: Channel[]): string {
  const lines = [
    '| Channel | Handle | Subscribers | RSS Feed |',
    '|---|---|---:|---|',
    ...sortChannels(channels).map(
      (c) =>
        `| [${escapeMarkdownCell(channelTitle(c))}](${c.channel_url}) | ${escapeMarkdownCell(c.uploader_id || '')} | ${c.channel_follower_count ?? ''} | ${c.id ? rssUrlForChannelId(c.id) : ''} |`,
    ),
  ];
  return lines.join('\n') + '\n';
}

function escapeHtml(text: string): string {
  return stripNewlines(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* Netscape HTML bookmark file (the format Chrome/Firefox/Safari/Edge
 * import natively): all channels in one "YouTube Subscriptions" folder. */
function formatNetscapeBookmarks(channels: Channel[]): string {
  const items = sortChannels(channels).map(
    (c) => `    <DT><A HREF="${escapeHtml(c.channel_url)}">${escapeHtml(channelTitle(c))}</A>`,
  );
  return [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>YouTube Subscriptions</TITLE>',
    '<H1>YouTube Subscriptions</H1>',
    '<DL><p>',
    '    <DT><H3>YouTube Subscriptions</H3>',
    '    <DL><p>',
    ...items,
    '    </DL><p>',
    '</DL><p>',
    '',
  ].join('\n');
}

/* Run the export inside a youtube.com page (MAIN world): same-origin fetches
 * there carry cookies/Origin/Sec-Fetch exactly like YouTube's own client,
 * unlike popup/service-worker fetches whose POSTs can come back
 * signed-out/empty in Edge. `chromeApi` is the extension's chrome.* API
 * surface (tabs + scripting); cookies are passed in as a snapshot fallback
 * and merged with fresh document.cookie values per request so the
 * SAPISIDHASH matches the cookie actually sent. */
async function waitForTabComplete(chromeApi: ChromeApiLike, tabId: number): Promise<void> {
  await new Promise<void>((resolve) => {
    const timer = setTimeout(finish, 15000);
    function listener(id: number, info: { status?: string }): void {
      if (id === tabId && info.status === 'complete') finish();
    }
    function finish(): void {
      clearTimeout(timer);
      chromeApi.tabs.onUpdated.removeListener(listener);
      resolve();
    }
    chromeApi.tabs.onUpdated.addListener(listener);
    chromeApi.tabs.get(tabId).then((t) => { if (t.status === 'complete') finish(); }).catch(finish);
  });
}

function isFeedTab(tab: ExportTab): boolean {
  if (tab.discarded || tab.pendingUrl || tab.status === 'unloaded' || tab.status === 'loading') return false;
  try {
    const url = new URL(tab.url || '');
    return url.protocol === 'https:' && url.origin === ORIGIN;
  } catch {
    return false;
  }
}

async function exportInYouTubePage(
  chromeApi: ChromeApiLike,
  snapshotCookies: CookieLike[],
  onProgress: (p: ProgressPayload) => void = () => {},
  { shouldCancel = () => false }: { shouldCancel?: () => boolean } = {},
): Promise<Channel[]> {
  // A country-domain redirect, short link or Music tab may be active.
  // The signed-in feed always runs at its own HTTPS origin.
  const tabs = await chromeApi.tabs.query({ url: [ORIGIN + '/*'] });
  const usableTabs = tabs.filter(t => t.id != null && isFeedTab(t));
  const existing = usableTabs.find((t) => t.active) || usableTabs[0];
  let createdId: number | undefined;
  const openFeed = async () => {
    const tab = await chromeApi.tabs.create({ url: FEED_URL, active: false });
    if (tab.id == null) throw new Error('Could not open the subscriptions tab.');
    createdId = tab.id;
    await waitForTabComplete(chromeApi, tab.id);
    if (!isFeedTab(await chromeApi.tabs.get(tab.id))) {
      throw new Error('The subscriptions tab did not finish loading on YouTube.');
    }
    return tab.id;
  };
  const inject = (tabId: number) => chromeApi.scripting.executeScript({
    target: { tabId }, world: 'MAIN', files: ['exporter.js'],
  });
  try {
    let tabId = existing?.id ?? await openFeed();
    throwIfCancelled(shouldCancel);
    let injected;
    try {
      injected = await inject(tabId);
    } catch (injectErr) {
      if (createdId != null) throw injectErr;
      // The chosen tab may have been discarded or navigated since it was
      // picked; retry once in a fresh www tab instead of failing outright.
      tabId = await openFeed();
      throwIfCancelled(shouldCancel);
      injected = await inject(tabId);
    }
    // Keep progress, cancellation and the export on the same document
    // even if a redirect replaces the page in this tab.
    const documentId = injected[0]?.documentId;
    const target = documentId ? { tabId, documentIds: [documentId] } : { tabId };
    let settled = false;
    // Only the cookies the export actually needs cross into the page
    // context (MAIN world): sign-in check + SAPISIDHASH family. Session
    // cookies from the snapshot stay in the extension side only.
    const pageCookies = (snapshotCookies || []).filter((c) =>
      ['SAPISID', '__Secure-1PAPISID', '__Secure-3PAPISID', 'LOGIN_INFO'].includes(c.name),
    );
    const exportPromise = chromeApi.scripting.executeScript({
      target,
      world: 'MAIN',
      func: async (cookiesSnapshot: CookieLike[]) => {
        if (window.location.origin !== 'https://www.youtube.com') {
          throw new Error('The subscriptions tab navigated away from YouTube.');
        }
        const freshCookies = (): CookieLike[] => {
          const byName = new Map<string, CookieLike>(
            (cookiesSnapshot || []).map((c) => [c.name, { name: c.name, value: c.value, domain: c.domain || '.youtube.com' }]),
          );
          for (const pair of document.cookie.split('; ')) {
            if (!pair) continue;
            const i = pair.indexOf('=');
            if (i > 0) {
              byName.set(pair.slice(0, i), { name: pair.slice(0, i), value: pair.slice(i + 1), domain: '.youtube.com' });
            }
          }
          return [...byName.values()];
        };
        const win = window as unknown as Record<string, any>;
        win.__yseProgress = null;
        win.__yseCancelRequested = false;
        return win.YouTubeSubscriptionsExporter.exportSubscriptions({
          cookies: freshCookies,
          onProgress: (p: ProgressPayload) => { win.__yseProgress = p; },
          shouldCancel: () => win.__yseCancelRequested === true,
        });
      },
      args: [pageCookies],
    });
    // Poll progress published by the in-page export (page callbacks cannot
    // reach this context directly) and forward new pages to onProgress.
    const pollProgress = (async () => {
      let lastPage = 0;
      let cancelSent = false;
      while (!settled) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        if (settled) break;
        try {
          if (!cancelSent && shouldCancel()) {
            cancelSent = true;
            await chromeApi.scripting.executeScript({
              target,
              world: 'MAIN',
              func: () => { (window as unknown as Record<string, any>).__yseCancelRequested = true; },
            });
          }
          const polled = await chromeApi.scripting.executeScript({
            target,
            world: 'MAIN',
            func: () => (window as unknown as Record<string, any>).__yseProgress || null,
          });
          const p = polled?.[0]?.result as ProgressPayload | undefined;
          if (p && p.page !== lastPage) {
            lastPage = p.page;
            onProgress(p);
          }
        } catch { /* tab navigating/closed: keep polling until the export settles */ }
      }
    })();
    let results: Array<{ result?: unknown }>;
    try {
      results = await exportPromise;
    } finally {
      settled = true;
      await pollProgress.catch(() => {});
    }
    throwIfCancelled(shouldCancel);
    const subscriptions = results?.[0]?.result as Channel[] | undefined;
    if (!Array.isArray(subscriptions)) throw new Error('Page-context export returned no result');
    return subscriptions;
  } finally {
    if (createdId != null) await chromeApi.tabs.remove(createdId).catch(() => {});
  }
}

const api = {
  prepareDirectFallback,
  exportSubscriptions,
  formatSubscriptionsText,
  formatSubscriptionsUrls,
  formatSubscriptionsCsv,
  formatSubscriptionsOpml,
  formatNewPipeJson,
  formatTakeoutJson,
  formatFreeTubeDb,
  formatInvidiousJson,
  formatBatchTxt,
  formatRichJson,
  formatRichJsonl,
  formatMarkdownList,
  formatMarkdownTable,
  formatNetscapeBookmarks,
  formatSubscriptionsCsvExtended,
  extractYtInitialData,
  extractYtcfg,
  collectChannels,
  findContinuationToken,
  parseCount,
  buildContext,
  buildSidAuthorizationHeader,
  findTotalSubscriptions,
  countGuideSubscriptions,
  exportInYouTubePage,
  isSignedOutCookies,
};

export {
  api,
  prepareDirectFallback,
  exportSubscriptions,
  buildContext,
  buildSidAuthorizationHeader,
  collectChannels,
  countGuideSubscriptions,
  exportInYouTubePage,
  extractYtInitialData,
  extractYtcfg,
  findContinuationToken,
  findTotalSubscriptions,
  formatBatchTxt,
  formatFreeTubeDb,
  formatInvidiousJson,
  formatMarkdownList,
  formatMarkdownTable,
  formatNetscapeBookmarks,
  formatNewPipeJson,
  formatRichJson,
  formatRichJsonl,
  formatSubscriptionsCsv,
  formatSubscriptionsCsvExtended,
  formatSubscriptionsOpml,
  formatSubscriptionsText,
  formatSubscriptionsUrls,
  formatTakeoutJson,
  isSignedOutCookies,
  parseCount,
};

// Classic-script builds (MAIN-world injection) read the API off the global,
// exactly as the pre-TypeScript exporter.js did.
(globalThis as unknown as Record<string, unknown>).YouTubeSubscriptionsExporter = api;
