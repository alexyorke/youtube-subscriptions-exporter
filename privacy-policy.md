# Privacy Policy — Subs Exporter for YouTube (Unofficial)

Last updated: 2026-12-26

Subs Exporter for YouTube (Unofficial) is an unofficial browser extension.
Not affiliated with, endorsed by, or sponsored by YouTube or Google.
YouTube is a trademark of Google LLC.

## What the extension does

When you click the export button, the extension fetches your YouTube
subscription list from youtube.com using your own browser session, formats
it in the format you selected, and either copies it to your clipboard or
downloads it as a file — whichever the chosen format uses. All processing
happens locally, on your device, in the extension popup and in a
youtube.com page context (a tab of your own browser session, also on your
device). The subscription list is never transmitted to the developer or to
any third party.

## Cookies

The extension uses the `cookies` permission and access to YouTube and its
subdomains (`https://*.youtube.com/*`). When you open the popup, it checks
for YouTube sign-in cookies so it can show whether you need to sign in.
Opening the popup alone does not fetch your subscriptions.

When you start a live export, the extension reads YouTube cookies again.
It uses `LOGIN_INFO` and the presence of `SAPISID`-family cookies to check
sign-in. It uses the latter to authorize requests to YouTube from your
browser. The extension handles these values in memory and never writes
them to storage or logs, sends them to the developer or other third
parties, or uses them for analytics or advertising.

## Local storage (last-export snapshot)

With your permission the extension stores a minimal copy of the list your
last successful export actually delivered (channel IDs and titles only,
including any filtered or imported subset) in the browser's local
extension storage (`chrome.storage.local`) on your device. It is used to
show how many channels were added or removed since that export. It is
never transmitted anywhere, is overwritten on your next successful export,
and is removed when you uninstall the extension or clear its storage.
Imported files (Takeout archives, CSV/JSON/OPML/bookmark files or lists)
are likewise processed only in memory on your device.

## Other permissions

- `scripting` — to run the packaged exporter and check progress in a
  www.youtube.com tab. The extension uses YouTube host access to find a
  loaded tab. If needed it opens a temporary background tab and closes
  that tab when the export ends.
- `clipboardWrite` — to copy the exported list when you choose a
  clipboard format.
- `declarativeNetRequestWithHostAccess` — if the in-page export fails,
  the extension can retry directly. Only then does it install a browser
  session rule for its own POST requests to the `browse` and `guide`
  endpoints under `https://www.youtube.com/youtubei/v1/`. This sets the
  Origin and Referer headers for those requests. The rule excludes
  requests initiated by websites, including YouTube pages.

## What is not collected

The released extension has no accounts, no analytics, no advertising, no
trackers and no remote servers. Beyond the last-export snapshot described
above, it persists nothing: no other `chrome.storage`/`localStorage` use,
no log files, and no network requests other than to youtube.com (and, in
the optional developer debug build only, to a debug server on your own
machine at `127.0.0.1`, which logs cookie *names*, progress and counts —
never cookie values or subscription lists — to a local file).

## Your choices

Uninstalling the extension removes it and any in-memory data immediately.
Because no user data is collected or stored by the developer, there is
nothing held on a server to access, correct, export or delete. Questions
about this policy can be raised at
https://github.com/alexyorke/youtube-subscriptions-exporter/issues.
