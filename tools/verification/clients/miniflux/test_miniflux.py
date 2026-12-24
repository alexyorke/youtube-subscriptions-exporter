#!/usr/bin/env python3
"""Spike: import this extension's OPML export into a real Miniflux instance.

Usage (Miniflux from compose.yaml in this folder must be up):
    docker compose -p yse-rss-spike -f preview-mockup/rss-spike/compose.yaml up -d
    %LOCALAPPDATA%\\Programs\\Python\\Python313\\python.exe -u \
        preview-mockup/rss-spike/test_miniflux.py

Stdlib-only (urllib), so it runs under the system Python -- no venv needed.

Flow (per Miniflux API docs, internal/api README):
  1. Poll GET /healthcheck (no auth) until Miniflux + Postgres are ready.
  2. Basic-auth GET /v1/me with the CREATE_ADMIN user created by compose env
     (ADMIN_USERNAME / ADMIN_PASSWORD).
  3. POST /v1/api-keys {"description": "rss-spike"} -> X-Auth-Token for the
     rest of the run (token is kept in memory only, never written out).
  4. POST /v1/import with the OPML as the RAW request body
     (not multipart/form-data -- verified in Miniflux's API README).
  5. GET /v1/categories?counts=true and GET /v1/feeds; assert the feed
     titles and feed_urls match the OPML outlines exactly.

Evidence: evidence/miniflux-{import-response,categories,feeds}.json
(the API token and passwords are deliberately never saved).
"""

import argparse
import base64
import datetime as dt
import json
import pathlib
import sys
import time
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET

HERE = pathlib.Path(__file__).resolve().parent
EVIDENCE = HERE / "evidence"
DEFAULT_OPML = HERE.parents[3] / "verification-out" / "youtube-subscriptions.opml"


def log(msg: str) -> None:
    print(f"{dt.datetime.now().isoformat(timespec='seconds')} | {msg}", flush=True)


def request(method, url, *, body=None, headers=None, timeout=30):
    req = urllib.request.Request(url, data=body, method=method, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read()
            return resp.status, raw
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def request_json(method, url, *, body_obj=None, token=None, basic=None, timeout=30):
    headers = {}
    if body_obj is not None:
        headers["Content-Type"] = "application/json"
    if token:
        headers["X-Auth-Token"] = token
    elif basic:
        creds = base64.b64encode(basic.encode()).decode()
        headers["Authorization"] = f"Basic {creds}"
    body = json.dumps(body_obj).encode() if body_obj is not None else None
    status, raw = request(method, url, body=body, headers=headers, timeout=timeout)
    parsed = json.loads(raw.decode("utf-8")) if raw.strip() else None
    return status, parsed, raw


def wait_healthy(base_url: str, deadline_s: int = 180) -> None:
    start = time.monotonic()
    attempt = 0
    while True:
        attempt += 1
        elapsed = int(time.monotonic() - start)
        try:
            status, raw = request("GET", f"{base_url}/healthcheck", timeout=5)
            if status == 200:
                log(f"healthy after {elapsed}s ({attempt} attempts): "
                    f"GET /healthcheck -> {status} {raw.decode(errors='replace').strip()!r}")
                return
            detail = f"status={status}"
        except Exception as e:  # connection refused while containers start
            detail = f"{type(e).__name__}: {e}"
        if elapsed > deadline_s:
            raise SystemExit(f"FAIL: Miniflux not healthy after {deadline_s}s (last: {detail})")
        if attempt == 1 or attempt % 5 == 0:
            log(f"waiting for Miniflux... elapsed {elapsed}s attempt={attempt} ({detail})")
        time.sleep(2)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--base-url", default="http://127.0.0.1:18085")
    ap.add_argument("--username", default="spikeadmin")
    ap.add_argument("--password", default="spike-admin-password-123")
    ap.add_argument("--opml", type=pathlib.Path, default=DEFAULT_OPML)
    args = ap.parse_args()
    base = args.base_url.rstrip("/")
    basic = f"{args.username}:{args.password}"

    if not args.opml.exists():
        log(f"FAIL: OPML not found: {args.opml}")
        return 1
    opml_bytes = args.opml.read_bytes()
    log(f"OPML: {args.opml} ({len(opml_bytes)} bytes)")

    # Ground truth from the file itself.
    root = ET.fromstring(opml_bytes.decode("utf-8"))
    outlines = root.findall(".//outline")
    wrapper, channels = outlines[0], outlines[1:]
    expected = {c.attrib["xmlUrl"]: c.attrib["title"] for c in channels}
    log(f"expected: wrapper={wrapper.attrib.get('text')!r}, {len(expected)} channel feeds")

    log(f"waiting for {base} ...")
    wait_healthy(base)

    status, version, _ = request_json("GET", f"{base}/v1/version", basic=basic)
    log(f"GET /v1/version -> {status} {json.dumps(version)}")
    assert status == 200, version

    status, me, _ = request_json("GET", f"{base}/v1/me", basic=basic)
    log(f"GET /v1/me (basic auth) -> {status} username={me.get('username')!r} is_admin={me.get('is_admin')}")
    assert status == 200 and me.get("username") == args.username, me

    # Fresh API key for this run (delete a stale same-description key first).
    status, keys, _ = request_json("GET", f"{base}/v1/api-keys", basic=basic)
    assert status == 200, keys
    for k in keys or []:
        if k.get("description") == "rss-spike":
            ds, _, _ = request_json("DELETE", f"{base}/v1/api-keys/{k['id']}", basic=basic)
            log(f"deleted stale api-key id={k['id']} -> {ds}")
    status, key, _ = request_json(
        "POST", f"{base}/v1/api-keys", body_obj={"description": "rss-spike"}, basic=basic)
    log(f"POST /v1/api-keys -> {status} id={key.get('id') if isinstance(key, dict) else key} "
        f"(token redacted)")
    assert status == 201, key
    token = key["token"]

    status, me2, _ = request_json("GET", f"{base}/v1/me", token=token)
    log(f"GET /v1/me (X-Auth-Token) -> {status} username={me2.get('username')!r}")
    assert status == 200 and me2.get("username") == args.username, me2

    # Import: OPML as raw body, any content type accepted.
    status, raw = request(
        "POST", f"{base}/v1/import", body=opml_bytes,
        headers={"X-Auth-Token": token, "Content-Type": "text/xml; charset=utf-8"},
        timeout=120)
    imported = json.loads(raw.decode("utf-8")) if raw.strip() else {}
    log(f"POST /v1/import (raw OPML body) -> {status} {json.dumps(imported, ensure_ascii=False)}")
    EVIDENCE.mkdir(exist_ok=True)
    (EVIDENCE / "miniflux-import-response.json").write_text(
        json.dumps({"status": status, "response": imported}, ensure_ascii=False, indent=2),
        encoding="utf-8")
    assert status == 201, imported
    assert imported.get("created", 0) + imported.get("existing", 0) == len(expected), imported
    assert imported.get("skipped") in ([], None), imported

    status, categories, _ = request_json(
        "GET", f"{base}/v1/categories?counts=true", token=token)
    log(f"GET /v1/categories?counts=true -> {status}")
    for c in categories or []:
        log(f"  category id={c['id']} title={c['title']!r} feed_count={c.get('feed_count')}")
    (EVIDENCE / "miniflux-categories.json").write_text(
        json.dumps(categories, ensure_ascii=False, indent=2), encoding="utf-8")
    assert status == 200, categories

    status, feeds, _ = request_json("GET", f"{base}/v1/feeds", token=token)
    log(f"GET /v1/feeds -> {status} count={len(feeds or [])}")
    (EVIDENCE / "miniflux-feeds.json").write_text(
        json.dumps(feeds, ensure_ascii=False, indent=2), encoding="utf-8")
    assert status == 200, feeds
    assert len(feeds) == len(expected), f"feed count {len(feeds)} != OPML channels {len(expected)}"

    by_url = {f["feed_url"]: f for f in feeds}
    assert set(by_url) == set(expected), (
        f"feed_url mismatch:\n  missing={set(expected) - set(by_url)}\n"
        f"  extra={set(by_url) - set(expected)}")
    for url, title in expected.items():
        got = by_url[url]
        assert got["title"] == title, f"title mismatch for {url}: {got['title']!r} != {title!r}"
        log(f"  feed {got['title']!r} <- {got['feed_url']} (category={got['category']['title']!r})")

    sample = feeds[0]
    log(f"SAMPLE: title={sample['title']!r} feed_url={sample['feed_url']!r} "
        f"site_url={sample['site_url']!r} category={sample['category']['title']!r}")
    log(f"RESULT: Miniflux imported {imported.get('created')} created / "
        f"{imported.get('existing')} existing / {len(imported.get('skipped') or [])} skipped; "
        f"{len(feeds)} feeds present, all titles+feed_urls match the OPML.")
    log("VERDICT: Miniflux fully parses/imports the extension OPML "
        "(wrapper outline -> category, channel outlines -> feeds, xmlUrl preserved).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
