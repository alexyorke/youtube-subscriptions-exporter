const DEBUG_BUILD = 1;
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

async function runExport(statusEl, copyEl, format) {
    const exporterApi = globalThis.YouTubeSubscriptionsExporter;
    copyEl.style.pointerEvents = 'none';
    try {
        statusEl.textContent = 'Fetching subscriptions from YouTube…';
        const subscriptions = await exporterApi.exportSubscriptions({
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
        const formatName = FORMATTERS[format] ? format : 'text';
        const text = exporterApi[FORMATTERS[formatName]](subscriptions);
        await copyToClipboard(text);
        statusEl.textContent = `Copied ${subscriptions.length} subscriptions (${formatName}) to the clipboard.`;
    } catch (e) {
        debugLog({ type: 'error', message: String(e?.message || e) });
        statusEl.textContent = `Failed: ${e.message}`;
    } finally {
        copyEl.style.pointerEvents = '';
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
