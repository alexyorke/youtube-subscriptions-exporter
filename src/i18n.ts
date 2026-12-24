// chrome.i18n wrapper. In the extension, strings come from
// public/_locales/<locale>/messages.json (all 55 Chrome locales).
// Outside an extension context (vite preview), we fall back to the
// canonical English strings below, which a parity test keeps in sync
// with _locales/en/messages.json.
export const EN_FALLBACK: Record<string, string> = {
  appName: 'Subs Exporter for YouTube (Unofficial)',
  appDescription: 'Export your YouTube channel subscriptions with links and channel URLs. Unofficial.',
  heading: 'Export subscriptions',
  formatLabel: 'Format',
  copyButton: 'Copy subscriptions to clipboard',
  cancelButton: 'Cancel',
  cancelling: 'Cancelling…',
  copying: 'Copying subscriptions…',
  etaLeft: '~$1s left',
  consequence: 'Cancelling discards the partial list — nothing is copied.',
  copiedOne: 'Copied $1 subscription to the clipboard.',
  copiedOther: 'Copied $1 subscriptions to the clipboard.',
  cancelled: 'Cancelled — nothing was copied.',
  failedPrefix: 'Failed: $1',
  notSignedInLead: 'Not signed in to YouTube.',
  notSignedInBody: 'Sign in to youtube.com in this browser, then try again.',
  srDeterminate: '$1 of $2 subscriptions, $3 percent.',
  srIndeterminate: '$1 subscriptions fetched so far.',
  ariaCopying: 'Copying subscriptions',
  disclaimer:
    'Unofficial. Not affiliated with, endorsed by, or sponsored by YouTube or Google. YouTube is a trademark of Google LLC.',
  fmtText: 'Text (title, URL)',
  fmtUrls: 'URLs only',
  fmtCsv: 'CSV (Google Takeout)',
  fmtOpml: 'OPML (RSS readers)',
  fmtNewPipe: 'NewPipe JSON',
  fmtTakeout: 'Takeout JSON (API-like)',
  fmtFreeTube: 'FreeTube (.db)',
  fmtInvidious: 'Invidious JSON',
  incomplete:
    'Export incomplete: fetched $1 of $2 subscriptions before the feed ended. Nothing was copied — please retry.',
  downloadButton: 'Download subscriptions',
  savedOne: 'Saved $1 subscription to $2.',
  savedOther: 'Saved $1 subscriptions to $2.',
  fmtBatch: 'yt-dlp batch (.txt)',
  fmtCsvExtended: 'CSV extended (Excel-safe)',
  fmtOpmlNoShorts: 'OPML (no Shorts)',
  fmtRichJson: 'Rich JSON (full data)',
  fmtJsonl: 'NDJSON (.jsonl)',
  fmtMarkdownList: 'Markdown list',
  fmtMarkdownTable: 'Markdown table',
  fmtBookmarks: 'HTML bookmarks',
  chunkWarningOpml:
    "Note: Feedly's free plan imports at most $1 feeds, and OPML feeds only show the 15 newest videos per channel. This export has $2 subscriptions.",
  chunkWarningCsv: 'Note: Invidious imports at most $1 CSV rows at a time. This export has $2 subscriptions.',
  noShortsHint:
    "Uses YouTube's undocumented UULF playlist feeds for long-form videos only. It can stop working without notice, and Invidious rejects UULF feeds.",
  importButton: 'Import a file instead',
  importHint:
    'Takeout .zip, CSV, JSON, OPML, HTML bookmarks or a plain list — converted locally, nothing is uploaded.',
  searchPlaceholder: 'Filter by name or handle…',
  filterCount: '$1 of $2 shown',
  importedSummary: 'Imported $1 channels from a file.',
  importFailed: 'Import failed: $1',
  importErrorZip: 'That archive has no subscriptions.csv in it.',
  importErrorUnsupported: "That file type isn't supported yet.",
  importErrorEmpty: 'No channels were found in that file.',
  diffSummary: 'Since last export: +$1 added, −$2 removed.',
  diffNone: 'No changes since the last export.',
};

export function t(key: string, subs?: string | string[]): string {
  const args = subs === undefined ? undefined : Array.isArray(subs) ? subs : [subs];
  try {
    if (typeof chrome !== 'undefined' && chrome.i18n?.getMessage) {
      const msg = chrome.i18n.getMessage(key, args) as string | undefined;
      if (msg) return msg;
    }
  } catch {
    /* fall through to the English fallback below */
  }
  let msg = EN_FALLBACK[key] ?? key;
  const list = args ?? [];
  list.forEach((sub, i) => {
    msg = msg.split(`$${i + 1}`).join(String(sub));
  });
  return msg;
}

export function initI18n(): void {
  try {
    if (typeof chrome !== 'undefined' && chrome.i18n?.getMessage) {
      const locale = chrome.i18n.getMessage('@@ui_locale');
      if (locale) document.documentElement.lang = locale;
      const dir = chrome.i18n.getMessage('@@bidi_dir');
      if (dir === 'rtl' || dir === 'ltr') document.documentElement.dir = dir;
    }
  } catch {
    /* preview context: defaults are fine */
  }
  document.title = t('appName');
}
