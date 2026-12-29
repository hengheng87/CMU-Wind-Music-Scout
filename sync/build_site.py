"""Build standalone zero-CDN static site into dist/site/."""

from __future__ import annotations

import argparse
import json
import re
import shutil
import sys
from pathlib import Path

from sync.common import DATA_DIR, DIST_SITE_DIR, WEB_DIR, read_json

REQUIRED_DATA_FILES = ("catalog.json", "schools.json", "audit.json", "meta.json")
_EXTERNAL_CDN_RE = re.compile(
    r"""(?:src|href)\s*=\s*["'](https?://(?!(?:127\.0\.0\.1|localhost))[^"']+)["']""",
    re.I,
)


def _check_zero_cdn(site_dir: Path) -> list[str]:
    warnings: list[str] = []
    for html in site_dir.rglob("*.html"):
        text = html.read_text(encoding="utf-8", errors="replace")
        for m in _EXTERNAL_CDN_RE.finditer(text):
            url = m.group(1)
            # Allow standard anchor links like Drive links; only flag stylesheet/script/font/img tags
            start = max(0, m.start() - 60)
            ctx = text[start:m.start()].lower()
            if any(tag in ctx for tag in ("<script", "<link", "<img", "stylesheet")):
                warnings.append(f"{html.relative_to(site_dir)}: external resource {url}")
    for css in site_dir.rglob("*.css"):
        text = css.read_text(encoding="utf-8", errors="replace")
        if re.search(r"@import\s+url\(\s*['\"]?https?://", text, re.I):
            warnings.append(f"{css.relative_to(site_dir)}: external @import URL")
    return warnings


def build_site(*, output_dir: Path = DIST_SITE_DIR, web_dir: Path = WEB_DIR, data_dir: Path = DATA_DIR) -> dict[str, int]:
    if not web_dir.exists():
        raise FileNotFoundError(f"Frontend directory not found: {web_dir}")

    missing = [fn for fn in REQUIRED_DATA_FILES if not (data_dir / fn).exists()]
    if missing:
        raise FileNotFoundError(f"Missing required data files in {data_dir}: {', '.join(missing)}")

    # Validate JSON before copying
    counts: dict[str, int] = {}
    for fn in REQUIRED_DATA_FILES:
        payload = read_json(data_dir / fn)
        if not isinstance(payload, dict):
            raise ValueError(f"{fn} must be a JSON object")
        if fn == "catalog.json":
            counts["catalogItems"] = len(payload.get("items", []))
        elif fn == "schools.json":
            counts["schools"] = len(payload.get("schools", []))
            counts["schoolItems"] = len(payload.get("items", []))

    if output_dir.exists():
        shutil.rmtree(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    # Copy web/ assets
    shutil.copytree(web_dir, output_dir, dirs_exist_ok=True)

    # Copy data/*.json
    out_data = output_dir / "data"
    out_data.mkdir(parents=True, exist_ok=True)
    for fn in REQUIRED_DATA_FILES:
        shutil.copy2(data_dir / fn, out_data / fn)

    # Copy optional aliases_cache.json if needed (small, useful for transparency)
    if (data_dir / "aliases_cache.json").exists():
        shutil.copy2(data_dir / "aliases_cache.json", out_data / "aliases_cache.json")

    # Add .nojekyll for GitHub Pages
    (output_dir / ".nojekyll").write_text("", encoding="utf-8")

    # Validate zero external CDN dependencies
    cdn_issues = _check_zero_cdn(output_dir)
    if cdn_issues:
        raise RuntimeError("External CDN dependency detected:\n  " + "\n  ".join(cdn_issues))

    total_bytes = sum(p.stat().st_size for p in output_dir.rglob("*") if p.is_file())
    counts["totalFiles"] = sum(1 for p in output_dir.rglob("*") if p.is_file())
    counts["totalBytes"] = total_bytes
    print(
        f"[build_site] Built {output_dir}: {counts['totalFiles']} files, "
        f"{total_bytes / 1024:.1f} KB, catalog={counts.get('catalogItems', 0)}, "
        f"schools={counts.get('schools', 0)} ({counts.get('schoolItems', 0)} items), zero-CDN OK",
        flush=True,
    )
    return counts


def main() -> None:
    parser = argparse.ArgumentParser(description="Build standalone GitHub Pages static site into dist/site/.")
    parser.add_argument("--output", type=Path, default=DIST_SITE_DIR)
    parser.add_argument("--web-dir", type=Path, default=WEB_DIR)
    parser.add_argument("--data-dir", type=Path, default=DATA_DIR)
    args = parser.parse_args()
    try:
        build_site(output_dir=args.output, web_dir=args.web_dir, data_dir=args.data_dir)
    except Exception as exc:
        print(f"[build_site] ERROR: {exc}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
