const DEBUG_BUILD = 3;
const DEBUG_SERVER = 'http://127.0.0.1:17379';

function debugLog(event) {
    fetch(`${DEBUG_SERVER}/log`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(event),
    }).catch(() => {});
}

async function copyToClipboard(text) {
    try {
        await navigator.clipboard.writeText(text);
        return;
    } catch (e) {
        // Fallback for contexts where the async Clipboard API is unavailable.
    }
    const input = document.createElement('textarea');
    input.style.position = 'fixed';
    input.style.opacity = 0;
    input.value = text;
    document.body.appendChild(input);
    input.select();
    document.execCommand('Copy');
    document.body.removeChild(input);
}

const FORMATTERS = {
    text: 'formatSubscriptionsText',
    urls: 'formatSubscriptionsUrls',
    csv: 'formatSubscriptionsCsv',
    opml: 'formatSubscriptionsOpml',
    newpipe: 'formatNewPipeJson',
    takeout: 'formatTakeoutJson',
    freetube: 'formatFreeTubeDb',
    invidious: 'formatInvidiousJson',
};

async function findOrCreateYouTubeTab() {
    const tabs = await chrome.tabs.query({ url: ['*://*.youtube.com/*'] });
    const existing = tabs.find((t) => t.active) || tabs[0];
    if (existing?.id != null) return { tabId: existing.id, created: false };

    const tab = await chrome.tabs.create({ url: 'https://www.youtube.com/feed/channels', active: false });
    await new Promise((resolve) => {
        const timer = setTimeout(finish, 15000);
        function listener(id, info) {
            if (id === tab.id && info.status === 'complete') finish();
        }
        function finish() {
            clearTimeout(timer);
            chrome.tabs.onUpdated.removeListener(listener);
            resolve();
        }
        chrome.tabs.onUpdated.addListener(listener);
        chrome.tabs.get(tab.id).then((t) => { if (t.status === 'complete') finish(); }).catch(finish);
    });
    return { tabId: tab.id, created: true };
}

// Run the export inside a youtube.com page (MAIN world): same-origin fetches
// there carry the browser's cookies/Origin exactly like YouTube's own client,
// unlike popup fetches whose POSTs can come back signed-out/empty in Edge.
// Cookies are passed in as a snapshot fallback; document.cookie values are
// merged fresh on every read so SAPISIDHASH matches the cookie actually sent.
async function exportViaPageContext(snapshotCookies) {
    const { tabId, created } = await findOrCreateYouTubeTab();
    try {
        await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', files: ['exporter.js'] });
        const results = await chrome.scripting.executeScript({
            target: { tabId },
            world: 'MAIN',
            func: async (cookiesSnapshot) => {
                const freshCookies = () => {
                    const byName = new Map(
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
                const debugEvents = [];
                const subscriptions = await window.YouTubeSubscriptionsExporter.exportSubscriptions({
                    cookies: freshCookies,
                    onDebug: (e) => debugEvents.push(e),
                });
                return { subscriptions, debugEvents };
            },
            args: [snapshotCookies],
        });
        const result = results?.[0]?.result;
        if (!result?.subscriptions) throw new Error('Page-context export returned no result');
        for (const event of result.debugEvents || []) debugLog(event);
        return result.subscriptions;
    } finally {
        if (created) chrome.tabs.remove(tabId).catch(() => {});
    }
}

async function runExport(statusEl, copyEl, format) {
    const exporterApi = globalThis.YouTubeSubscriptionsExporter;
    copyEl.disabled = true;
    try {
        statusEl.textContent = 'Fetching subscriptions from YouTube…';
        const snapshotCookies = await chrome.cookies.getAll({ domain: 'youtube.com' });
        let subscriptions;
        try {
            subscriptions = await exportViaPageContext(snapshotCookies);
        } catch (pageErr) {
            debugLog({ type: 'page-context-failed', message: String(pageErr?.message || pageErr) });
            subscriptions = await exporterApi.exportSubscriptions({
                cookies: () => chrome.cookies.getAll({ domain: 'youtube.com' }),
                onDebug: debugLog,
                onProgress: ({ page, fetched, totalSubscriptions, etaMs }) => {
                    statusEl.textContent =
                        totalSubscriptions != null
                            ? `Fetching… page ${page}: ${fetched} / ${totalSubscriptions} subscriptions ` +
                              `(${Math.round((fetched / totalSubscriptions) * 100)}% · ETA ~${Math.ceil(etaMs / 1000)}s)`
                            : `Fetching… page ${page}: ${fetched} subscriptions`;
                },
            });
        }
        const formatName = FORMATTERS[format] ? format : 'text';
        const text = exporterApi[FORMATTERS[formatName]](subscriptions);
        await copyToClipboard(text);
        statusEl.textContent = `Copied ${subscriptions.length} subscriptions (${formatName}) to the clipboard.`;
    } catch (e) {
        debugLog({ type: 'error', message: String(e?.message || e) });
        statusEl.textContent = `Failed: ${e.message}`;
    } finally {
        copyEl.disabled = false;
    }
}

document.addEventListener('DOMContentLoaded', function () {
    const copyEl = document.getElementById('copy');
    const statusEl = document.getElementById('status');
    // Auto-reload into newer unpacked code when the debug server advertises it.
    fetch(`${DEBUG_SERVER}/state`)
        .then((r) => (r.ok ? r.json() : null))
        .then((state) => {
            if (state && typeof state.build === 'number' && state.build !== DEBUG_BUILD) {
                chrome.runtime.reload();
            }
        })
        .catch(() => {});
    copyEl.addEventListener('click', () => runExport(statusEl, copyEl, document.getElementById('format')?.value));
});
