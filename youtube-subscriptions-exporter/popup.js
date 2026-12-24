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

async function runExport(statusEl, copyEl, formatEl) {
    copyEl.style.pointerEvents = 'none';
    try {
        statusEl.textContent = 'Fetching subscriptions from YouTube…';
        const cookies = await chrome.cookies.getAll({ domain: 'youtube.com' });
        const subscriptions = await globalThis.YouTubeSubscriptionsExporter.exportSubscriptions({
            cookies,
            onProgress: ({ page, fetched, totalSubscriptions, etaMs }) => {
                statusEl.textContent =
                    totalSubscriptions != null
                        ? `Fetching… page ${page}: ${fetched} / ${totalSubscriptions} subscriptions ` +
                          `(${Math.round((fetched / totalSubscriptions) * 100)}% · ETA ~${Math.ceil(etaMs / 1000)}s)`
                        : `Fetching… page ${page}: ${fetched} subscriptions`;
            },
        });
        const format = formatEl?.value || 'text';
        const formatterName = FORMATTERS[format] || FORMATTERS.text;
        const text = globalThis.YouTubeSubscriptionsExporter[formatterName](subscriptions);
        await copyToClipboard(text);
        statusEl.textContent = `Copied ${subscriptions.length} subscriptions (${format}) to the clipboard.`;
    } catch (e) {
        statusEl.textContent = `Failed: ${e.message}`;
    } finally {
        copyEl.style.pointerEvents = '';
    }
}

document.addEventListener('DOMContentLoaded', function () {
    const copyEl = document.getElementById('copy');
    const statusEl = document.getElementById('status');
    copyEl.addEventListener('click', () => runExport(statusEl, copyEl, document.getElementById('format')));
});
