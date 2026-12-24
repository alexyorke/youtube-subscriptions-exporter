#!/usr/bin/env python3
"""Verify the generated OPML files against fixture-channels.json.

Checks both youtube-subscriptions.opml (channel_id=UC... feeds) and
youtube-subscriptions-noshorts.opml (playlist_id=UULF... feeds):
root <opml version="2.0">, exactly N outline[type=rss] elements (N =
fixture count), each with non-empty text/title/xmlUrl/htmlUrl, xmlUrl
matching the expected feed URL for a fixture channel, htmlUrl matching
that channel's channel_url, and no attribute value containing a raw
newline (checked on the parsed attributes and on the raw outline tags).

Stdlib only. Run the generator first:
    node tools/verification/core/generate-fixtures.mjs

Optional args: check_opml.py [verification-out-dir] [fixture-channels.json]
Exits 0 on success, 1 on any failure (with FAIL lines on stderr).
"""

import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parents[2]  # tools/verification/core -> repo root

CHANNEL_ID_RE = re.compile(
    r"https://www\.youtube\.com/feeds/videos\.xml\?channel_id=(UC[A-Za-z0-9_-]{22})"
)
PLAYLIST_ID_RE = re.compile(
    r"https://www\.youtube\.com/feeds/videos\.xml\?playlist_id=UULF([A-Za-z0-9_-]{22})"
)
RAW_OUTLINE_RE = re.compile(r'<outline type="rss".*?/>', re.DOTALL)


class Checker:
    def __init__(self):
        self.errors = []

    def fail(self, message):
        self.errors.append(message)
        print(f"FAIL: {message}", file=sys.stderr)


def check_file(checker, path, mode, by_id, expected_count):
    """mode is 'channel' (channel_id=UC...) or 'noshorts' (playlist_id=UULF...)."""
    errors_before = len(checker.errors)
    if not path.is_file():
        checker.fail(f"{path} not found — run the generator first (node tools/verification/core/generate-fixtures.mjs)")
        return
    data = path.read_bytes()
    text = data.decode("utf-8")

    # Raw-tag scan: a newline inside an attribute value would be normalized
    # to a space by the XML parser, so look at the source text too.
    for i, chunk in enumerate(RAW_OUTLINE_RE.findall(text), start=1):
        if "\n" in chunk or "\r" in chunk:
            checker.fail(f"{path.name}: outline #{i} contains a raw newline in its tag: {chunk!r}")
    raw_outlines = len(RAW_OUTLINE_RE.findall(text))
    if raw_outlines != expected_count:
        checker.fail(f"{path.name}: found {raw_outlines} raw <outline type=\"rss\" .../> tags, expected {expected_count}")

    try:
        root = ET.fromstring(data)
    except ET.ParseError as exc:
        checker.fail(f"{path.name}: XML parse error: {exc}")
        return

    if root.tag != "opml":
        checker.fail(f"{path.name}: root element is {root.tag!r}, expected 'opml'")
    if root.get("version") != "2.0":
        checker.fail(f"{path.name}: root version is {root.get('version')!r}, expected '2.0'")

    outlines = [el for el in root.iter("outline") if el.get("type") == "rss"]
    if len(outlines) != expected_count:
        checker.fail(f"{path.name}: found {len(outlines)} outline[type=rss] elements, expected {expected_count}")

    seen_ids = []
    for i, el in enumerate(outlines, start=1):
        where = f"{path.name} outline #{i}"
        for attr in ("text", "title", "xmlUrl", "htmlUrl"):
            value = el.get(attr)
            if value is None or value.strip() == "":
                checker.fail(f"{where}: attribute {attr!r} is missing or empty")
        for attr, value in el.attrib.items():
            if "\n" in value or "\r" in value:
                checker.fail(f"{where}: attribute {attr!r} contains a raw newline: {value!r}")

        xml_url = el.get("xmlUrl") or ""
        if mode == "channel":
            match = CHANNEL_ID_RE.fullmatch(xml_url)
            if not match:
                checker.fail(f"{where}: xmlUrl {xml_url!r} does not match '.../feeds/videos.xml?channel_id=UC...'")
                continue
            channel_id = match.group(1)
        else:
            match = PLAYLIST_ID_RE.fullmatch(xml_url)
            if not match:
                checker.fail(f"{where}: xmlUrl {xml_url!r} does not match '.../feeds/videos.xml?playlist_id=UULF...'")
                continue
            channel_id = "UC" + match.group(1)

        seen_ids.append(channel_id)
        channel = by_id.get(channel_id)
        if channel is None:
            checker.fail(f"{where}: xmlUrl references unknown fixture channel {channel_id}")
        elif (el.get("htmlUrl") or "") != channel["channel_url"]:
            checker.fail(
                f"{where}: htmlUrl {el.get('htmlUrl')!r} != channel_url "
                f"{channel['channel_url']!r} for {channel_id}"
            )

    if len(seen_ids) != len(set(seen_ids)):
        checker.fail(f"{path.name}: duplicate channel ids in outlines: {seen_ids}")
    missing = sorted(set(by_id) - set(seen_ids))
    extra = sorted(set(seen_ids) - set(by_id))
    if missing:
        checker.fail(f"{path.name}: missing fixture channels: {missing}")
    if extra:
        checker.fail(f"{path.name}: unexpected channel ids: {extra}")
    if len(checker.errors) == errors_before:
        print(f"PASS: {path.name}: {len(outlines)} outlines verified ({mode} feeds)")


def main(argv):
    out_dir = Path(argv[1]) if len(argv) > 1 else REPO_ROOT / "verification-out"
    fixture_path = Path(argv[2]) if len(argv) > 2 else HERE / "fixture-channels.json"

    try:
        fixture = json.loads(fixture_path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        print(f"FAIL: cannot load fixture {fixture_path}: {exc}", file=sys.stderr)
        return 1
    by_id = {c["id"]: c for c in fixture}

    checker = Checker()
    check_file(checker, out_dir / "youtube-subscriptions.opml", "channel", by_id, len(fixture))
    check_file(checker, out_dir / "youtube-subscriptions-noshorts.opml", "noshorts", by_id, len(fixture))

    if checker.errors:
        print(f"check_opml: {len(checker.errors)} failure(s)", file=sys.stderr)
        return 1
    print(f"check_opml: all checks passed ({len(fixture)} channels x 2 OPML files)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
