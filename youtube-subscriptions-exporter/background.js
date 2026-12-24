'use strict';
/*
 * Local debug/control service worker (see tools/debug-server.mjs).
 * Polls the loopback debug server: streams exporter debug events there,
 * runs a remotely-triggered export on request, posts the result back,
 * and self-reloads when the server advertises a newer DEBUG_BUILD than
 * the code currently loaded (unpacked installs read fresh files on disk).
 */
const DEBUG_BUILD = 5;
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
  try {
    let subscriptions;
    try {
      const snapshotCookies = await chrome.cookies.getAll({ domain: 'youtube.com' });
      const result = await api.exportInYouTubePage(chrome, snapshotCookies);
      for (const event of result.debugEvents || []) debugLog(event);
      subscriptions = result.subscriptions;
    } catch (pageErr) {
      debugLog({ type: 'page-context-failed', message: String(pageErr?.message || pageErr) });
      subscriptions = await api.exportSubscriptions({
        cookies: () => chrome.cookies.getAll({ domain: 'youtube.com' }),
        onDebug: debugLog,
      });
    }
    const formats = [
      ['text', 'formatSubscriptionsText'],
      ['urls', 'formatSubscriptionsUrls'],
      ['csv', 'formatSubscriptionsCsv'],
      ['opml', 'formatSubscriptionsOpml'],
      ['newpipe', 'formatNewPipeJson'],
      ['takeout', 'formatTakeoutJson'],
      ['freetube', 'formatFreeTubeDb'],
      ['invidious', 'formatInvidiousJson'],
    ];
    for (const [format, fn] of formats) {
      const text = api[fn](subscriptions);
      await fetch(`${DEBUG_SERVER}/result`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ format, count: subscriptions.length, text }),
      });
      debugLog({ type: 'format-done', format, chars: text.length });
    }
    debugLog({ type: 'remote-export-done', count: subscriptions.length });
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
