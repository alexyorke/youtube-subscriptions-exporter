'use strict';
/*
 * Local debug/control service worker — included in build/ ONLY by
 * `npm run build:debug` (VITE_DEBUG_RIG=1 via .env.debug; see the
 * copyManifest plugin in vite.config.ts). Normal/release builds never
 * contain it. Polls the loopback debug server (npm run debug:server),
 * streams export progress there, and runs a remotely-triggered export
 * against the built extension files (build/exporter.js via
 * importScripts). Keep DEBUG_BUILD in sync with "build" in
 * tools/debug-state.json.
 */
const DEBUG_BUILD = 7;
const DEBUG_SERVER = 'http://127.0.0.1:17379';

importScripts('exporter.js');

function debugLog(event) {
  fetch(`${DEBUG_SERVER}/log`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(event),
  }).catch(() => {});
}

async function ack(id) {
  if (id == null) return;
  try {
    await fetch(`${DEBUG_SERVER}/ack`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
  } catch { /* server may be down; action will simply be re-offered */ }
}

async function runRemoteExport() {
  const api = globalThis.YouTubeSubscriptionsExporter;
  const onProgress = (p) => debugLog({ type: 'progress', ...p });
  try {
    const snapshotCookies = await chrome.cookies.getAll({ url: 'https://www.youtube.com/' });
    const tabs = await chrome.tabs.query({ url: ['*://*.youtube.com/*'] });
    debugLog({
      type: 'remote-export-start',
      cookieNames: snapshotCookies.map((c) => c.name).sort(),
      i18nLocale: chrome.i18n.getMessage('@@ui_locale'),
      tabs: tabs.map((t) => {
        let host = null;
        try { host = new URL(t.url).hostname; } catch {}
        return { id: t.id, host, active: t.active, status: t.status };
      }),
    });
    let subscriptions;
    let pathUsed;
    try {
      subscriptions = await api.exportInYouTubePage(chrome, snapshotCookies, onProgress, {
        shouldCancel: () => false,
      });
      pathUsed = 'page-context';
    } catch (pageErr) {
      debugLog({ type: 'page-context-failed', message: String(pageErr?.message || pageErr) });
      await api.prepareDirectFallback();
      subscriptions = await api.exportSubscriptions({
        cookies: () => chrome.cookies.getAll({ url: 'https://www.youtube.com/' }),
        onProgress,
      });
      pathUsed = 'direct-fallback';
    }
    debugLog({ type: 'remote-export-done', pathUsed, count: subscriptions.length });
    await fetch(`${DEBUG_SERVER}/result`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ format: 'text', count: subscriptions.length, text: '' }),
    });
  } catch (e) {
    debugLog({ type: 'remote-export-error', message: String(e?.message || e) });
  }
}

async function pollState() {
  let state;
  try {
    const res = await fetch(`${DEBUG_SERVER}/state`);
    state = res.ok ? await res.json() : null;
  } catch {
    return; // debug server not running
  }
  if (!state) return;
  debugLog({ type: 'poll', build: DEBUG_BUILD });
  if (typeof state.build === 'number' && state.build !== DEBUG_BUILD) {
    debugLog({ type: 'build-mismatch', serverBuild: state.build, localBuild: DEBUG_BUILD });
    chrome.runtime.reload();
    return;
  }
  const action = state.action;
  if (!action) return;
  if (action.type === 'reload') {
    await ack(action.id);
    chrome.runtime.reload();
  } else if (action.type === 'export') {
    await runRemoteExport();
    await ack(action.id);
  }
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create('debug-poll', { periodInMinutes: 0.5 });
  pollState();
});
chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create('debug-poll', { periodInMinutes: 0.5 });
  pollState();
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'debug-poll') pollState();
});
