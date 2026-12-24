# Privacy Policy — Subs Exporter for YouTube (Unofficial)

Last updated: 2026-12-23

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

The extension requests the `cookies` permission and host permissions for
youtube.com and its subdomains (`*.youtube.com` — the subdomain scope is
required for the cookies API to return `.youtube.com` cookies at all).
When you click export, it reads the cookies needed to (a) check that you
are signed in and (b) obtain the `SAPISID`-family cookies
(`SAPISID`, `__Secure-1PAPISID`, `__Secure-3PAPISID`, and the presence of
`LOGIN_INFO`). Cookie values are used only to derive a SAPISIDHASH
authorization header (a SHA-1 hash of timestamp, cookie value and origin)
for requests the extension itself makes to youtube.com/youtubei on your
behalf, from your own device and browser profile. Cookie values are not
collected by the developer, not transmitted to the developer or any third
party, not stored beyond the in-memory export operation, and not used for
advertising or analytics.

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

- `scripting` and `tabs` — to run the export inside a (loaded)
  www.youtube.com tab of your browser session and poll its progress.
- `clipboardWrite` — to copy the exported list when you choose a
  clipboard format.
- `declarativeNetRequest` — to set `Origin`/`Referer` headers on the
  extension's own youtubei requests to the values YouTube's web client
  sends; without them YouTube rejects the authenticated continuation
  requests.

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
