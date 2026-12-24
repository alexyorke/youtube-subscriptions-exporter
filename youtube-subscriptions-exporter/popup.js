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

const COPY_LABEL = 'Copy subscriptions to clipboard';
const CANCEL_CONSEQUENCE = 'Cancelling discards the partial list — nothing is copied.';

function isCancelledError(e) {
    return !!e && (e.code === 'EXPORT_CANCELLED' || /cancel/i.test(e.message || ''));
}

function exporterApi() {
    return globalThis.YouTubeSubscriptionsExporter;
}

/* ---- UI states (primary design: ready / running / done / signed-out) ---- */

function hideProgress(ui) {
    ui.bar.hidden = true;
    ui.statusRow.hidden = true;
    ui.statusDetail.hidden = true;
    ui.status.classList.remove('is-progress');
    ui.srProgress.textContent = '';
    ui.statusEta.textContent = '';
}

function restoreControls(ui) {
    ui.copyBtn.textContent = COPY_LABEL;
    ui.copyBtn.classList.remove('cancel');
    ui.copyBtn.disabled = false;
    ui.formatSel.disabled = false;
}

function showPlain(ui, text) {
    hideProgress(ui);
    ui.plainStatus.textContent = text;
}

function showSignedOut(ui) {
    restoreControls(ui);
    ui.copyBtn.disabled = true;
    hideProgress(ui);
    // Static strings only (no user data), safe to set as HTML for the red lead-in.
    ui.plainStatus.innerHTML =
        '<span class="error-lead">Not signed in to YouTube.</span> ' +
        'Sign in to youtube.com in this browser, then try again.';
}

function updateProgress(ui, { fetched, totalSubscriptions, etaMs }) {
    ui.plainStatus.textContent = '';
    ui.bar.hidden = false;
    ui.statusRow.hidden = false;
    ui.statusDetail.hidden = false;
    ui.statusDetail.textContent = CANCEL_CONSEQUENCE;
    ui.status.classList.add('is-progress');
    ui.statusMain.textContent = 'Copying subscriptions…';
    // The bar replaces the visible count (never both); counts remain
    // available to assistive tech via aria-valuenow + the hidden text.
    if (totalSubscriptions != null && totalSubscriptions > 0) {
        const pct = Math.min(100, Math.round((fetched / totalSubscriptions) * 100));
        ui.bar.classList.remove('indeterminate');
        ui.barFill.style.width = `${pct}%`;
        ui.bar.setAttribute('aria-valuemin', '0');
        ui.bar.setAttribute('aria-valuemax', '100');
        ui.bar.setAttribute('aria-valuenow', String(pct));
        ui.srProgress.textContent = `${fetched} of ${totalSubscriptions} subscriptions, ${pct} percent.`;
        ui.statusEta.textContent = etaMs != null ? `~${Math.ceil(etaMs / 1000)}s left` : '';
    } else {
        // Total unknown (guide count failed): indeterminate bar, no ETA stated.
        ui.bar.classList.add('indeterminate');
        ui.barFill.style.width = '';
        ui.bar.removeAttribute('aria-valuenow');
        ui.srProgress.textContent = `${fetched} subscriptions fetched so far.`;
        ui.statusEta.textContent = '';
    }
}

async function runExport(ui, format) {
    let cancelRequested = false;
    ui.requestCancel = () => {
        cancelRequested = true;
        ui.copyBtn.disabled = true;
        ui.statusMain.textContent = 'Cancelling…';
    };

    // Running state: the filled Copy button becomes the quiet red Cancel,
    // and the format can no longer be changed mid-export.
    ui.copyBtn.textContent = 'Cancel';
    ui.copyBtn.classList.add('cancel');
    ui.formatSel.disabled = true;
    updateProgress(ui, { fetched: 0, totalSubscriptions: null, etaMs: null });

    try {
        const api = exporterApi();
        const snapshotCookies = await chrome.cookies.getAll({ url: 'https://www.youtube.com/' });
        let subscriptions;
        try {
            subscriptions = await api.exportInYouTubePage(
                chrome,
                snapshotCookies,
                (p) => updateProgress(ui, p),
                { shouldCancel: () => cancelRequested },
            );
        } catch (pageErr) {
            // A user-requested cancel must not fall back to a fresh export.
            if (cancelRequested || isCancelledError(pageErr)) throw pageErr;
            console.warn('Page-context export failed, falling back to direct fetch:', pageErr);
            subscriptions = await api.exportSubscriptions({
                cookies: () => chrome.cookies.getAll({ url: 'https://www.youtube.com/' }),
                onProgress: (p) => updateProgress(ui, p),
                shouldCancel: () => cancelRequested,
            });
        }
        const formatName = FORMATTERS[format] ? format : 'text';
        const text = api[FORMATTERS[formatName]](subscriptions);
        await copyToClipboard(text);
        restoreControls(ui);
        showPlain(ui, `Copied ${subscriptions.length} subscriptions to the clipboard.`);
    } catch (e) {
        restoreControls(ui);
        if (isCancelledError(e) || cancelRequested) {
            showPlain(ui, 'Cancelled — nothing was copied.');
        } else if (/Not signed in/.test(e.message || '')) {
            showSignedOut(ui);
        } else {
            showPlain(ui, `Failed: ${e.message}`);
        }
    }
}

async function checkSignedIn(ui) {
    try {
        if (!globalThis.chrome?.cookies?.getAll) return;
        const cookies = await chrome.cookies.getAll({ url: 'https://www.youtube.com/' });
        if (exporterApi().isSignedOutCookies(cookies)) showSignedOut(ui);
    } catch { /* on any doubt, leave Copy enabled; the export itself re-checks */ }
}

document.addEventListener('DOMContentLoaded', function () {
    const ui = {
        copyBtn: document.getElementById('copy'),
        formatSel: document.getElementById('format'),
        status: document.getElementById('status'),
        bar: document.getElementById('bar'),
        barFill: document.getElementById('barFill'),
        srProgress: document.getElementById('srProgress'),
        statusRow: document.getElementById('statusRow'),
        statusMain: document.getElementById('statusMain'),
        statusEta: document.getElementById('statusEta'),
        statusDetail: document.getElementById('statusDetail'),
        plainStatus: document.getElementById('plainStatus'),
        running: false,
        requestCancel: null,
    };
    ui.copyBtn.addEventListener('click', () => {
        if (ui.running) {
            ui.requestCancel?.();
            return;
        }
        ui.running = true;
        runExport(ui, ui.formatSel?.value).finally(() => { ui.running = false; });
    });
    checkSignedIn(ui);
});
