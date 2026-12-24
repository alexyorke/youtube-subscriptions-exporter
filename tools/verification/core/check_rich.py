#!/usr/bin/env python3
"""Stdlib-only structural checks for the rich/markdown fixture outputs.

No downstream client imports Rich JSON/NDJSON/Markdown, so these formats
are validated the way a consumer would read them: real JSON parsing for
the envelope and every NDJSON line, and link extraction from the
Markdown list with the fixture channel IDs as ground truth.
Usage: python3 check_rich.py [verification-out dir]
"""
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
out_dir = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("verification-out")
fixture = json.loads((HERE / "fixture-channels.json").read_text(encoding="utf-8"))
expected_ids = {c["id"] for c in fixture}
failures = []


def check(cond, message):
    if not cond:
        failures.append(message)


# --- Rich JSON envelope -------------------------------------------------
rich_path = out_dir / "youtube-subscriptions.json"
try:
    rich = json.loads(rich_path.read_text(encoding="utf-8"))
except Exception as exc:  # noqa: BLE001
    failures.append(f"youtube-subscriptions.json does not parse: {exc}")
    rich = {}
check(rich.get("source") == "youtube-subscriptions-exporter", "rich: source field wrong")
check(rich.get("count") == len(fixture), f"rich: count={rich.get('count')} != {len(fixture)}")
check(isinstance(rich.get("exportedAt"), str) and rich["exportedAt"].endswith("Z"), "rich: exportedAt not ISO-Z")
records = rich.get("channels") or []
check({r.get("channelId") for r in records} == expected_ids, "rich: channelId set mismatch")
for r in records:
    cid = r.get("channelId", "")
    check(r.get("rssUrl") == f"https://www.youtube.com/feeds/videos.xml?channel_id={cid}", f"rich: rssUrl wrong for {cid}")
    check(
        r.get("rssNoShortsUrl") == f"https://www.youtube.com/feeds/videos.xml?playlist_id=UULF{cid[2:]}",
        f"rich: rssNoShortsUrl wrong for {cid}",
    )

# --- NDJSON ---------------------------------------------------------------
jsonl_path = out_dir / "youtube-subscriptions.jsonl"
try:
    lines = [ln for ln in jsonl_path.read_text(encoding="utf-8").splitlines() if ln.strip()]
except Exception as exc:  # noqa: BLE001
    failures.append(f"youtube-subscriptions.jsonl unreadable: {exc}")
    lines = []
check(len(lines) == len(fixture), f"jsonl: {len(lines)} lines != {len(fixture)} channels")
for i, line in enumerate(lines):
    try:
        rec = json.loads(line)
    except Exception as exc:  # noqa: BLE001
        failures.append(f"jsonl line {i + 1} does not parse: {exc}")
        continue
    check(rec.get("channelId") in expected_ids, f"jsonl line {i + 1}: unexpected channelId")

# --- Markdown list ---------------------------------------------------------
md_path = out_dir / "youtube-subscriptions.md"
try:
    md = md_path.read_text(encoding="utf-8")
except Exception as exc:  # noqa: BLE001
    failures.append(f"youtube-subscriptions.md unreadable: {exc}")
    md = ""
links = re.findall(r"\]\(https://www\.youtube\.com/channel/(UC[\w-]{22})\)", md)
check(set(links) == expected_ids, f"markdown: link ids mismatch ({len(links)} links)")
check("\\[" in md, "markdown: bracket escaping missing")

if failures:
    for f in failures:
        print(f"FAIL: {f}", file=sys.stderr)
    sys.exit(1)
print(f"PASS: rich JSON envelope + {len(lines)} NDJSON lines + markdown links verified ({len(fixture)} channels)")
