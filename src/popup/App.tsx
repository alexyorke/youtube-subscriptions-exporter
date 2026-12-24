import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  exportInYouTubePage,
  exportSubscriptions,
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
  type Channel,
  type ChromeApiLike,
  type CookieLike,
  type ProgressPayload,
} from '../exporter';
import type { SnapshotChannel } from '../importer';
import { initI18n, t } from '../i18n';

const SNAPSHOT_KEY = 'yse:lastExport:v1';

/* The importer (and its fflate unzip dependency) is only needed for an
 * occasional file import / post-export diff, so it is loaded lazily via
 * dynamic import instead of statically — a static runtime import of any
 * importer helper would pull the whole module into the initial chunk. */
type ImporterModule = typeof import('../importer');
let importerPromise: Promise<ImporterModule> | null = null;
function loadImporter(): Promise<ImporterModule> {
  importerPromise ??= import('../importer');
  return importerPromise;
}

const FORMATTERS: Record<string, (channels: Channel[]) => string> = {
  text: formatSubscriptionsText,
  urls: formatSubscriptionsUrls,
  batch: (chs) => formatBatchTxt(chs),
  csv: formatSubscriptionsCsv,
  'csv-extended': formatSubscriptionsCsvExtended,
  opml: (chs) => formatSubscriptionsOpml(chs),
  'opml-noshorts': (chs) => formatSubscriptionsOpml(chs, { noShorts: true }),
  newpipe: formatNewPipeJson,
  richjson: (chs) => formatRichJson(chs),
  jsonl: formatRichJsonl,
  'markdown-list': formatMarkdownList,
  'markdown-table': formatMarkdownTable,
  bookmarks: formatNetscapeBookmarks,
  takeout: formatTakeoutJson,
  freetube: formatFreeTubeDb,
  invidious: formatInvidiousJson,
};

/* Formats delivered as a downloaded file (downstream importers dispatch
 * parsers by filename extension); everything else copies to the clipboard. */
const DOWNLOAD_FILES: Record<string, { filename: string; mime: string }> = {
  batch: { filename: 'yt-dlp-batch.txt', mime: 'text/plain;charset=utf-8' },
  csv: { filename: 'subscriptions.csv', mime: 'text/csv;charset=utf-8' },
  'csv-extended': { filename: 'subscriptions-extended.csv', mime: 'text/csv;charset=utf-8' },
  opml: { filename: 'youtube-subscriptions.opml', mime: 'application/xml;charset=utf-8' },
  'opml-noshorts': { filename: 'youtube-subscriptions-noshorts.opml', mime: 'application/xml;charset=utf-8' },
  newpipe: { filename: 'newpipe-subscriptions.json', mime: 'application/json' },
  richjson: { filename: 'youtube-subscriptions.json', mime: 'application/json' },
  jsonl: { filename: 'youtube-subscriptions.jsonl', mime: 'application/json' },
  'markdown-list': { filename: 'youtube-subscriptions.md', mime: 'text/markdown;charset=utf-8' },
  'markdown-table': { filename: 'youtube-subscriptions.md', mime: 'text/markdown;charset=utf-8' },
  bookmarks: { filename: 'youtube-subscriptions.html', mime: 'text/html;charset=utf-8' },
  takeout: { filename: 'youtube-takeout-subscriptions.json', mime: 'application/json' },
  freetube: { filename: 'freetube-subscriptions.db', mime: 'application/json' },
  invidious: { filename: 'invidious-subscriptions.json', mime: 'application/json' },
};

const FORMAT_OPTIONS: Array<{ value: string; labelKey: string }> = [
  { value: 'text', labelKey: 'fmtText' },
  { value: 'urls', labelKey: 'fmtUrls' },
  { value: 'batch', labelKey: 'fmtBatch' },
  { value: 'csv', labelKey: 'fmtCsv' },
  { value: 'csv-extended', labelKey: 'fmtCsvExtended' },
  { value: 'opml', labelKey: 'fmtOpml' },
  { value: 'opml-noshorts', labelKey: 'fmtOpmlNoShorts' },
  { value: 'newpipe', labelKey: 'fmtNewPipe' },
  { value: 'richjson', labelKey: 'fmtRichJson' },
  { value: 'jsonl', labelKey: 'fmtJsonl' },
  { value: 'markdown-list', labelKey: 'fmtMarkdownList' },
  { value: 'markdown-table', labelKey: 'fmtMarkdownTable' },
  { value: 'bookmarks', labelKey: 'fmtBookmarks' },
  { value: 'takeout', labelKey: 'fmtTakeout' },
  { value: 'freetube', labelKey: 'fmtFreeTube' },
  { value: 'invidious', labelKey: 'fmtInvidious' },
];

function downloadTextFile(text: string, filename: string, mime: string): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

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
  const [resultChannels, setResultChannels] = useState<Channel[] | null>(null);
  const resultChannelsRef = useRef<Channel[] | null>(null);
  const [filterQuery, setFilterQuery] = useState('');
  const priorSnapshotRef = useRef<SnapshotChannel[] | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [loadedImporter, setLoadedImporter] = useState<ImporterModule | null>(null);
  const ensureImporter = async (): Promise<ImporterModule> => {
    const mod = await loadImporter();
    setLoadedImporter(mod);
    return mod;
  };
  const filteredChannels = useMemo(
    () => (resultChannels && loadedImporter ? loadedImporter.filterChannels(resultChannels, filterQuery) : null),
    [resultChannels, filterQuery, loadedImporter],
  );

  const setResult = (channels: Channel[] | null) => {
    resultChannelsRef.current = channels;
    setResultChannels(channels);
  };

  const diffSuffix = async (list: Channel[]): Promise<string> => {
    const prior = priorSnapshotRef.current;
    if (!prior) return '';
    const { diffChannels } = await loadImporter();
    const d = diffChannels(prior, list);
    return (
      ' ' +
      (d.added || d.removed
        ? t('diffSummary', [String(d.added), String(d.removed)])
        : t('diffNone'))
    );
  };

  const saveSnapshot = async (list: Channel[]): Promise<void> => {
    try {
      const { makeSnapshot } = await loadImporter();
      const snap = makeSnapshot(list);
      await chrome.storage?.local.set({
        [SNAPSHOT_KEY]: { v: 1, savedAt: new Date().toISOString(), channels: snap },
      });
      priorSnapshotRef.current = snap;
    } catch {
      /* storage unavailable (preview): diff simply stays unavailable */
    }
  };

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
        if (typeof chrome !== 'undefined' && chrome.storage?.local) {
          const stored = (await chrome.storage.local.get(SNAPSHOT_KEY)) as Record<string, any>;
          const val = stored?.[SNAPSHOT_KEY];
          if (!cancelled && val && Array.isArray(val.channels)) {
            priorSnapshotRef.current = val.channels as SnapshotChannel[];
          }
        }
      } catch {
        /* no snapshot available; diff line is skipped */
      }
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

  const deliver = async (list: Channel[]): Promise<void> => {
    const formatName = FORMATTERS[format] ? format : 'text';
    const text = FORMATTERS[formatName](list);
    const download = DOWNLOAD_FILES[formatName];
    if (download) {
      downloadTextFile(text, download.filename, download.mime);
    } else {
      await copyToClipboard(text);
    }
    setProgress(null);
    const count = String(list.length);
    let message = download
      ? list.length === 1
        ? t('savedOne', [count, download.filename])
        : t('savedOther', [count, download.filename])
      : list.length === 1
        ? t('copiedOne', [count])
        : t('copiedOther', [count]);
    // Downstream import ceilings worth surfacing instead of silent truncation.
    if ((formatName === 'opml' || formatName === 'opml-noshorts') && list.length > 100) {
      message += ' ' + t('chunkWarningOpml', ['100', count]);
    }
    if ((formatName === 'csv' || formatName === 'csv-extended') && list.length > 1200) {
      message += ' ' + t('chunkWarningCsv', ['1,200', count]);
    }
    message += await diffSuffix(list);
    setPlainText(message);
    await saveSnapshot(list);
  };

  const runExport = async () => {
    // Retained list (fetched earlier this popup session or imported):
    // export the current filtered subset without refetching.
    if (resultChannelsRef.current) {
      setPlainText(null);
      try {
        await deliver((await ensureImporter()).filterChannels(resultChannelsRef.current, filterQuery));
      } catch (e) {
        setPlainText(t('failedPrefix', [(e as { message?: string })?.message || String(e)]));
      }
      return;
    }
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
      const mod = await ensureImporter();
      resultChannelsRef.current = subscriptions;
      setResultChannels(subscriptions);
      await deliver(mod.filterChannels(subscriptions, filterQuery));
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

  const onImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSignedOut(false);
    setPlainText(null);
    setProgress(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const mod = await import('../importer');
      importerPromise = Promise.resolve(mod);
      setLoadedImporter(mod);
      const { channels } = mod.importChannels({ filename: file.name, bytes });
      setResult(channels);
      setFilterQuery('');
      setPlainText(t('importedSummary', [String(channels.length)]) + (await diffSuffix(channels)));
    } catch (err) {
      const code = (err as { code?: string })?.code;
      setPlainText(
        code === 'IMPORT_NO_CSV_IN_ZIP'
          ? t('importErrorZip')
          : code === 'IMPORT_EMPTY'
            ? t('importErrorEmpty')
            : code === 'IMPORT_UNSUPPORTED'
              ? t('importErrorUnsupported')
              : t('importFailed', [(err as Error)?.message || String(err)]),
      );
    }
  };

  const handleClick = () => {
    if (runningRef.current) {
      // Keep Cancel focusable while cancelling (idempotent): disabling the
      // focused button would drop keyboard focus to <body>.
      cancelRequestedRef.current = true;
      setCancelling(true);
      return;
    }
    if (signedOut) return; // aria-disabled: visible reason is in the status region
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
      {resultChannels && filteredChannels && (
        <div className="filter-row">
          <label className="vh" htmlFor="filter">
            {t('searchPlaceholder')}
          </label>
          <input
            id="filter"
            type="search"
            placeholder={t('searchPlaceholder')}
            value={filterQuery}
            disabled={running}
            onChange={(e) => setFilterQuery(e.target.value)}
          />
          <span className="filter-count">
            {t('filterCount', [String(filteredChannels.length), String(resultChannels.length)])}
          </span>
        </div>
      )}
      <button
        id="copy"
        type="button"
        className={running ? 'cancel' : signedOut ? 'disabled-visual' : undefined}
        aria-disabled={!running && signedOut ? true : undefined}
        aria-describedby={!running && signedOut ? 'status' : undefined}
        onClick={handleClick}
      >
        {running ? t('cancelButton') : DOWNLOAD_FILES[format] ? t('downloadButton') : t('copyButton')}
      </button>
      <button
        type="button"
        className="quiet"
        disabled={running}
        onClick={() => fileInputRef.current?.click()}
      >
        {t('importButton')}
      </button>
      <input
        ref={fileInputRef}
        type="file"
        accept=".zip,.csv,.json,.opml,.html,.txt"
        hidden
        onChange={onImportFile}
      />
      <div className="hint">{t('importHint')}</div>
      <div
        id="status"
        className={progress ? 'status is-progress' : 'status'}
        role="status"
        aria-live="polite"
        aria-atomic={false}
      >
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
          ) : format === 'opml-noshorts' && !running ? (
            <div className="consequence">{t('noShortsHint')}</div>
          ) : null)}
      </div>
      {/* Screen-reader progress detail lives OUTSIDE the live region so
          per-page updates don't re-announce the whole status block;
          the progressbar valuenow carries the value for AT users who
          navigate to it. */}
      <span className="vh">{progress?.srText ?? ''}</span>
      <footer className="disclaimer">{t('disclaimer')}</footer>
    </div>
  );
}
