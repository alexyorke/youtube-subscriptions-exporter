import { useEffect, useRef, useState } from 'react';
import {
  exportInYouTubePage,
  exportSubscriptions,
  formatFreeTubeDb,
  formatInvidiousJson,
  formatNewPipeJson,
  formatSubscriptionsCsv,
  formatSubscriptionsOpml,
  formatSubscriptionsText,
  formatSubscriptionsUrls,
  formatTakeoutJson,
  isSignedOutCookies,
  type Channel,
  type ChromeApiLike,
  type CookieLike,
  type ProgressPayload,
} from '../exporter';
import { initI18n, t } from '../i18n';

const FORMATTERS: Record<string, (channels: Channel[]) => string> = {
  text: formatSubscriptionsText,
  urls: formatSubscriptionsUrls,
  csv: formatSubscriptionsCsv,
  opml: formatSubscriptionsOpml,
  newpipe: formatNewPipeJson,
  takeout: formatTakeoutJson,
  freetube: formatFreeTubeDb,
  invidious: formatInvidiousJson,
};

const FORMAT_OPTIONS: Array<{ value: string; labelKey: string }> = [
  { value: 'text', labelKey: 'fmtText' },
  { value: 'urls', labelKey: 'fmtUrls' },
  { value: 'csv', labelKey: 'fmtCsv' },
  { value: 'opml', labelKey: 'fmtOpml' },
  { value: 'newpipe', labelKey: 'fmtNewPipe' },
  { value: 'takeout', labelKey: 'fmtTakeout' },
  { value: 'freetube', labelKey: 'fmtFreeTube' },
  { value: 'invidious', labelKey: 'fmtInvidious' },
];

async function copyToClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // Fallback for contexts where the async Clipboard API is unavailable.
  }
  const input = document.createElement('textarea');
  input.style.position = 'fixed';
  input.style.opacity = '0';
  input.value = text;
  document.body.appendChild(input);
  input.select();
  document.execCommand('Copy');
  document.body.removeChild(input);
}

function isCancelledError(e: unknown): boolean {
  const err = e as { code?: string; message?: string } | null;
  return !!err && (err.code === 'EXPORT_CANCELLED' || /cancel/i.test(err.message || ''));
}

interface ProgressView {
  determinate: boolean;
  pct: number;
  etaText: string;
  srText: string;
}

export default function App() {
  const [format, setFormat] = useState('text');
  const [signedOut, setSignedOut] = useState(false);
  const [running, setRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [progress, setProgress] = useState<ProgressView | null>(null);
  const [plainText, setPlainText] = useState<string | null>(null);
  const cancelRequestedRef = useRef(false);
  const runningRef = useRef(false);

  const updateProgress = (p: ProgressPayload) => {
    if (p.totalSubscriptions != null && p.totalSubscriptions > 0) {
      const pct = Math.min(100, Math.round((p.fetched / p.totalSubscriptions) * 100));
      setProgress({
        determinate: true,
        pct,
        etaText: p.etaMs != null ? t('etaLeft', [String(Math.ceil(p.etaMs / 1000))]) : '',
        srText: t('srDeterminate', [String(p.fetched), String(p.totalSubscriptions), String(pct)]),
      });
    } else {
      setProgress({
        determinate: false,
        pct: 0,
        etaText: '',
        srText: t('srIndeterminate', [String(p.fetched)]),
      });
    }
  };

  useEffect(() => {
    initI18n();
    let cancelled = false;
    (async () => {
      try {
        if (typeof chrome === 'undefined' || !chrome.cookies?.getAll) return;
        const cookies = (await chrome.cookies.getAll({
          url: 'https://www.youtube.com/',
        })) as unknown as CookieLike[];
        if (!cancelled && isSignedOutCookies(cookies)) setSignedOut(true);
      } catch {
        /* on any doubt, leave Copy enabled; the export itself re-checks */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const runExport = async () => {
    cancelRequestedRef.current = false;
    setSignedOut(false);
    setPlainText(null);
    setRunning(true);
    runningRef.current = true;
    setCancelling(false);
    setProgress({ determinate: false, pct: 0, etaText: '', srText: t('srIndeterminate', ['0']) });

    try {
      const snapshotCookies = (await chrome.cookies.getAll({
        url: 'https://www.youtube.com/',
      })) as unknown as CookieLike[];
      let subscriptions: Channel[];
      try {
        subscriptions = await exportInYouTubePage(
          chrome as unknown as ChromeApiLike,
          snapshotCookies,
          updateProgress,
          { shouldCancel: () => cancelRequestedRef.current },
        );
      } catch (pageErr) {
        // A user-requested cancel must not fall back to a fresh export.
        if (cancelRequestedRef.current || isCancelledError(pageErr)) throw pageErr;
        console.warn('Page-context export failed, falling back to direct fetch:', pageErr);
        subscriptions = await exportSubscriptions({
          cookies: () => chrome.cookies.getAll({ url: 'https://www.youtube.com/' }) as Promise<CookieLike[]>,
          onProgress: updateProgress,
          shouldCancel: () => cancelRequestedRef.current,
        });
      }
      const formatName = FORMATTERS[format] ? format : 'text';
      const text = FORMATTERS[formatName](subscriptions);
      await copyToClipboard(text);
      setProgress(null);
      setPlainText(
        subscriptions.length === 1
          ? t('copiedOne', [String(subscriptions.length)])
          : t('copiedOther', [String(subscriptions.length)]),
      );
    } catch (e) {
      setProgress(null);
      const message = (e as { message?: string })?.message || String(e);
      if (isCancelledError(e) || cancelRequestedRef.current) {
        setPlainText(t('cancelled'));
      } else if (/Not signed in/.test(message)) {
        setSignedOut(true);
      } else {
        const partial = /fetched (\d+) of (\d+)/.exec(message);
        setPlainText(
          partial ? t('incomplete', [partial[1], partial[2]]) : t('failedPrefix', [message]),
        );
      }
    } finally {
      setRunning(false);
      runningRef.current = false;
      setCancelling(false);
    }
  };

  const handleClick = () => {
    if (runningRef.current) {
      cancelRequestedRef.current = true;
      setCancelling(true);
      return;
    }
    void runExport();
  };

  return (
    <div>
      <h1>{t('heading')}</h1>
      <label htmlFor="format">{t('formatLabel')}</label>
      <select
        id="format"
        value={format}
        disabled={running}
        onChange={(e) => setFormat(e.target.value)}
      >
        {FORMAT_OPTIONS.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {t(opt.labelKey)}
          </option>
        ))}
      </select>
      <button
        id="copy"
        type="button"
        className={running ? 'cancel' : undefined}
        disabled={running ? cancelling : signedOut}
        onClick={handleClick}
      >
        {running ? t('cancelButton') : t('copyButton')}
      </button>
      <div className={progress ? 'status is-progress' : 'status'} role="status" aria-live="polite">
        {progress && (
          <>
            <div
              className={progress.determinate ? 'bar' : 'bar indeterminate'}
              role="progressbar"
              aria-label={t('ariaCopying')}
              aria-valuemin={progress.determinate ? 0 : undefined}
              aria-valuemax={progress.determinate ? 100 : undefined}
              aria-valuenow={progress.determinate ? progress.pct : undefined}
            >
              <span style={progress.determinate ? { width: `${progress.pct}%` } : undefined} />
            </div>
            <span className="vh">{progress.srText}</span>
            <div className="row">
              <span>{cancelling ? t('cancelling') : t('copying')}</span>
              <span className="eta">{progress.etaText}</span>
            </div>
            <div className="consequence">{t('consequence')}</div>
          </>
        )}
        {!progress &&
          (signedOut ? (
            <div>
              <span className="error-lead">{t('notSignedInLead')}</span> {t('notSignedInBody')}
            </div>
          ) : plainText ? (
            <div>{plainText}</div>
          ) : null)}
      </div>
      <footer className="disclaimer">{t('disclaimer')}</footer>
    </div>
  );
}
