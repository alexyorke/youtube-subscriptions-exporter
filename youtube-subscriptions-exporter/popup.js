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

function formatProgress({ page, fetched, totalSubscriptions, etaMs }) {
    return totalSubscriptions != null
        ? `Fetching… page ${page}: ${fetched} / ${totalSubscriptions} subscriptions ` +
          `(${Math.round((fetched / totalSubscriptions) * 100)}% · ETA ~${Math.ceil(etaMs / 1000)}s)`
        : `Fetching… page ${page}: ${fetched} subscriptions`;
}

async function runExport(statusEl, copyEl, format) {
    const exporterApi = globalThis.YouTubeSubscriptionsExporter;
    copyEl.disabled = true;
    try {
        statusEl.textContent = 'Fetching subscriptions from YouTube…';
        const snapshotCookies = await chrome.cookies.getAll({ domain: 'youtube.com' });
        let subscriptions;
        try {
            subscriptions = await exporterApi.exportInYouTubePage(chrome, snapshotCookies, (p) => {
                statusEl.textContent = formatProgress(p);
            });
        } catch (pageErr) {
            subscriptions = await exporterApi.exportSubscriptions({
                cookies: () => chrome.cookies.getAll({ domain: 'youtube.com' }),
                onProgress: (p) => {
                    statusEl.textContent = formatProgress(p);
                },
            });
        }
        const formatName = FORMATTERS[format] ? format : 'text';
        const text = exporterApi[FORMATTERS[formatName]](subscriptions);
        await copyToClipboard(text);
        statusEl.textContent = `Copied ${subscriptions.length} subscriptions (${formatName}) to the clipboard.`;
    } catch (e) {
        statusEl.textContent = `Failed: ${e.message}`;
    } finally {
        copyEl.disabled = false;
    }
}

document.addEventListener('DOMContentLoaded', function () {
    const copyEl = document.getElementById('copy');
    const statusEl = document.getElementById('status');
    copyEl.addEventListener('click', () => runExport(statusEl, copyEl, document.getElementById('format')?.value));
});
