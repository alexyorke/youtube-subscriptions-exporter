#!/usr/bin/env python3
"""Verify a release zip of the built extension before publishing.

The release job zips the Vite build/ contents (manifest.json at the zip
root) and publishes the result. This checker proves the zip actually has
that shape and carries no debug or source artifacts:

- manifest.json at the zip root, parses, MV3, version present
- default_locale "en", exactly 55 locales, every locale messages.json
  parses and has appName/appDescription; every __MSG_...__ placeholder
  used in the manifest resolves in every locale
- manifest 128 icon and action.default_icon files present; index.html
  and exporter.js at the root; assets referenced by index.html present
- no debug-sw.js, no 127.0.0.1:17379 in the manifest, no background key
- no src/, tests/, node_modules/, tools/, .git or .map entries
- permissions and host_permissions exactly as released

Stdlib only. Usage: check_package.py <zip-path>
Exits 0 on success, 1 on any failure (with FAIL lines on stderr).
"""

import json
import re
import sys
import zipfile
from pathlib import Path

EXPECTED_LOCALE_COUNT = 55
EXPECTED_PERMISSIONS = {
    "cookies",
    "clipboardWrite",
    "declarativeNetRequestWithHostAccess",
    "scripting",
    "storage",
}
EXPECTED_HOST_PERMISSIONS = {"https://*.youtube.com/*"}
FORBIDDEN_ROOTS = ("src", "tests", "node_modules", "tools", ".git")
DEBUG_STRING = "127.0.0.1:17379"
REQUIRED_MESSAGE_KEYS = ("appName", "appDescription")

MSG_RE = re.compile(r"__MSG_([A-Za-z0-9_]+)__")
ASSET_REF_RE = re.compile(r"""(?:src|href)\s*=\s*(?:"([^"]+)"|'([^']+)')""", re.IGNORECASE)


class Checker:
    def __init__(self):
        self.errors = []

    def fail(self, message):
        self.errors.append(message)
        print(f"FAIL: {message}", file=sys.stderr)


def normalize(name):
    """Zip entry name -> posix path relative to the zip root."""
    name = name.replace("\\", "/")
    while name.startswith("./"):
        name = name[2:]
    return name.lstrip("/")


def main(argv):
    checker = Checker()
    if len(argv) != 2:
        checker.fail("usage: check_package.py <zip-path>")
        return 1
    zip_path = Path(argv[1])
    if not zip_path.is_file():
        checker.fail(f"{zip_path} not found")
        return 1

    try:
        zf = zipfile.ZipFile(zip_path)
    except (OSError, zipfile.BadZipFile) as exc:
        checker.fail(f"{zip_path}: cannot open as zip: {exc}")
        return 1

    with zf:
        # Normalized name -> actual entry name (first entry wins).
        by_norm = {}
        for entry in zf.namelist():
            by_norm.setdefault(normalize(entry), entry)
        files = {name for name in by_norm if not name.endswith("/")}

        def read_bytes(norm):
            try:
                return zf.read(by_norm[norm])
            except Exception as exc:
                checker.fail(f"{norm}: cannot read entry: {exc}")
                return None

        def read_json(norm):
            raw = read_bytes(norm)
            if raw is None:
                return None
            try:
                return json.loads(raw.decode("utf-8-sig")), raw.decode("utf-8-sig")
            except (UnicodeDecodeError, ValueError) as exc:
                checker.fail(f"{norm}: JSON parse error: {exc}")
                return None

        # --- Entry hygiene: forbidden trees, sourcemaps, debug rig ---
        for root in FORBIDDEN_ROOTS:
            offenders = sorted(
                name for name in by_norm if name == root or name.startswith(root + "/")
            )
            if offenders:
                shown = ", ".join(offenders[:3])
                more = f" (+{len(offenders) - 3} more)" if len(offenders) > 3 else ""
                checker.fail(
                    f"forbidden entries under {root}/: {len(offenders)} found ({shown}{more})"
                )
        for name in sorted(files):
            if name.rsplit("/", 1)[-1] == "debug-sw.js":
                checker.fail(f"debug artifact in zip: {name}")
            if name.endswith(".map"):
                checker.fail(f"sourcemap in zip: {name}")

        # --- Manifest at the zip root ---
        manifest = None
        manifest_text = ""
        if "manifest.json" not in files:
            nested = sorted(n for n in files if n.endswith("/manifest.json"))
            detail = f" (found nested instead: {', '.join(nested)})" if nested else ""
            checker.fail(f"manifest.json missing at zip root{detail}")
        else:
            parsed = read_json("manifest.json")
            if parsed is not None:
                manifest, manifest_text = parsed
                if not isinstance(manifest, dict):
                    checker.fail("manifest.json: top level is not a JSON object")
                    manifest = None

        placeholders = []
        if manifest is not None:
            if manifest.get("manifest_version") != 3:
                checker.fail(
                    f"manifest.json: manifest_version is "
                    f"{manifest.get('manifest_version')!r}, expected 3"
                )
            version = manifest.get("version")
            if not isinstance(version, str) or not version.strip():
                checker.fail(f"manifest.json: version missing or empty ({version!r})")
            if manifest.get("default_locale") != "en":
                checker.fail(
                    f"manifest.json: default_locale is "
                    f"{manifest.get('default_locale')!r}, expected 'en'"
                )
            if DEBUG_STRING in manifest_text:
                checker.fail(f"manifest.json: contains debug address {DEBUG_STRING!r}")
            if "background" in manifest:
                checker.fail("manifest.json: unexpected 'background' key")
            if "declarative_net_request" in manifest or "rules.json" in files:
                checker.fail("unexpected static request rules in release")

            permissions = manifest.get("permissions")
            if (
                not isinstance(permissions, list)
                or set(permissions) != EXPECTED_PERMISSIONS
                or len(permissions) != len(set(permissions))
            ):
                checker.fail(
                    f"manifest.json: permissions {permissions!r} != "
                    f"{sorted(EXPECTED_PERMISSIONS)!r} (order-insensitive)"
                )
            host_permissions = manifest.get("host_permissions")
            if (
                not isinstance(host_permissions, list)
                or set(host_permissions) != EXPECTED_HOST_PERMISSIONS
                or len(host_permissions) != len(set(host_permissions))
            ):
                checker.fail(
                    f"manifest.json: host_permissions {host_permissions!r} != "
                    f"{sorted(EXPECTED_HOST_PERMISSIONS)!r}"
                )

            icons = manifest.get("icons")
            if not isinstance(icons, dict) or "128" not in icons:
                checker.fail("manifest.json: icons['128'] missing")
            elif normalize(str(icons["128"])) not in files:
                checker.fail(
                    f"manifest.json: icons['128'] file {icons['128']!r} not in zip"
                )

            action = manifest.get("action") if isinstance(manifest.get("action"), dict) else {}
            default_icon = action.get("default_icon")
            if default_icon is None:
                checker.fail("manifest.json: action.default_icon missing")
            else:
                icon_paths = (
                    default_icon.values()
                    if isinstance(default_icon, dict)
                    else [default_icon]
                )
                for icon_path in icon_paths:
                    if normalize(str(icon_path)) not in files:
                        checker.fail(
                            f"manifest.json: action.default_icon file "
                            f"{icon_path!r} not in zip"
                        )

            for value in (
                manifest.get("name"),
                manifest.get("description"),
                action.get("default_title"),
            ):
                if isinstance(value, str):
                    for key in MSG_RE.findall(value):
                        if key not in placeholders:
                            placeholders.append(key)

        # --- Locales ---
        locales = sorted(
            {
                name.split("/")[1]
                for name in files
                if name.startswith("_locales/") and len(name.split("/")) >= 3
            }
        )
        if "_locales/en/messages.json" not in files:
            checker.fail("_locales/en/messages.json missing (default_locale is 'en')")
        if len(locales) != EXPECTED_LOCALE_COUNT:
            checker.fail(
                f"_locales count is {len(locales)}, expected {EXPECTED_LOCALE_COUNT}"
            )
        for locale in locales:
            path = f"_locales/{locale}/messages.json"
            if path not in files:
                checker.fail(f"{path}: missing for locale {locale!r}")
                continue
            parsed = read_json(path)
            if parsed is None:
                # read_json already reported the parse failure (or read error).
                continue
            messages, _ = parsed
            if not isinstance(messages, dict):
                checker.fail(f"{path}: top level is not a JSON object")
                continue
            for key in REQUIRED_MESSAGE_KEYS:
                if key not in messages:
                    checker.fail(f"{path}: missing required key {key!r}")
            for key in placeholders:
                if key not in messages:
                    checker.fail(
                        f"{path}: placeholder __MSG_{key}__ used in manifest "
                        f"does not resolve (missing key {key!r})"
                    )

        # --- Popup entry points and referenced assets ---
        for required in ("index.html", "exporter.js"):
            if required not in files:
                checker.fail(f"{required} missing at zip root")
        if "index.html" in files:
            raw = read_bytes("index.html")
            if raw is not None:
                html = raw.decode("utf-8-sig", errors="replace")
                seen_refs = set()
                for match in ASSET_REF_RE.finditer(html):
                    ref = match.group(1) or match.group(2) or ""
                    if ref.startswith(("http://", "https://", "//", "data:")):
                        continue
                    ref_path = normalize(ref.split("?", 1)[0].split("#", 1)[0])
                    if ref_path in seen_refs:
                        continue
                    seen_refs.add(ref_path)
                    if ref_path.startswith("assets/") and ref_path.endswith(
                        (".js", ".mjs", ".css")
                    ):
                        if ref_path not in files:
                            checker.fail(
                                f"index.html references {ref!r} but "
                                f"{ref_path!r} is not in zip"
                            )

    if checker.errors:
        print(f"check_package: {len(checker.errors)} failure(s)", file=sys.stderr)
        return 1
    print(
        f"check_package: all checks passed ({len(files)} files, "
        f"{len(locales)} locales, {len(placeholders)} manifest placeholders)"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
