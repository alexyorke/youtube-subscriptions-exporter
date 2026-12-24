#!/usr/bin/env python3
"""Verify yt-dlp-batch.txt against fixture-channels.json.

Applies yt-dlp's batch-file comment rule (lines starting with '#', ';'
or ']' are comments), then asserts:
  * the remaining non-empty lines are exactly the fixture channel URLs,
    in fixture order (the fixture array is stored in the exporter's
    title-sorted order, which is the order formatBatchTxt emits), and
  * for every fixture channel, some comment line contains its title
    (with newlines flattened to spaces, as the exporter does).

Stdlib only. Run the generator first:
    node tools/verification/core/generate-fixtures.mjs

Optional args: check_batch.py [verification-out-dir] [fixture-channels.json]
Exits 0 on success, 1 on any failure (with FAIL lines on stderr).
"""

import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parents[2]  # tools/verification/core -> repo root

COMMENT_PREFIXES = ("#", ";", "]")


def strip_newlines(text):
    return re.sub(r"[\r\n]+", " ", text)


def main(argv):
    out_dir = Path(argv[1]) if len(argv) > 1 else REPO_ROOT / "verification-out"
    fixture_path = Path(argv[2]) if len(argv) > 2 else HERE / "fixture-channels.json"
    batch_path = out_dir / "yt-dlp-batch.txt"

    try:
        fixture = json.loads(fixture_path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        print(f"FAIL: cannot load fixture {fixture_path}: {exc}", file=sys.stderr)
        return 1
    if not batch_path.is_file():
        print(
            f"FAIL: {batch_path} not found — run the generator first "
            "(node tools/verification/core/generate-fixtures.mjs)",
            file=sys.stderr,
        )
        return 1

    errors = []

    def fail(message):
        errors.append(message)
        print(f"FAIL: {message}", file=sys.stderr)

    comments = []
    url_lines = []
    for line in batch_path.read_text(encoding="utf-8").splitlines():
        if line[:1] in COMMENT_PREFIXES:
            comments.append(line)
        elif line.strip() != "":
            url_lines.append(line.strip())

    expected_urls = [c["channel_url"] for c in fixture]
    if url_lines != expected_urls:
        fail(
            f"yt-dlp-batch.txt: non-comment lines != fixture channel URLs in order "
            f"(got {len(url_lines)} URL lines, expected {len(expected_urls)})"
        )
        for i, (got, want) in enumerate(zip(url_lines, expected_urls)):
            if got != want:
                fail(f"  line {i + 1}: got {got!r}, expected {want!r}")
                break
        missing = [u for u in expected_urls if u not in url_lines]
        extra = [u for u in url_lines if u not in expected_urls]
        if missing:
            fail(f"  missing URLs: {missing}")
        if extra:
            fail(f"  unexpected URLs: {extra}")

    for channel in fixture:
        expected_title = strip_newlines(channel["title"])
        if not any(expected_title in comment for comment in comments):
            fail(f"yt-dlp-batch.txt: no comment line contains title {expected_title!r} ({channel['id']})")

    if errors:
        print(f"check_batch: {len(errors)} failure(s)", file=sys.stderr)
        return 1
    print(
        f"check_batch: all checks passed ({len(url_lines)} URLs in order, "
        f"{len(fixture)} titles in {len(comments)} comment lines)"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
