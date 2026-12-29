"""Static audit, Node.js runtime verification of .gs files, and real Drive snapshot validation."""

from __future__ import annotations

import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APPS_SCRIPT_DIR = ROOT / "apps_script"
SNAPSHOT_PATH = ROOT / "migration_sources" / "sheet_music_drive_snapshot.json"

SECRET_PATTERNS = [
    ("Google API Key (AIza...)", re.compile(r"AIzaSy[A-Za-z0-9_\-]{20,}")),
    ("Generic Bearer/Key assignment", re.compile(r"""GEMINI_API_KEY\s*[:=]\s*['"][A-Za-z0-9_\-]{16,}['"]""")),
    ("OpenAI/Anthropic-style key", re.compile(r"\bsk-[A-Za-z0-9]{20,}")),
]

GS_LOAD_ORDER = [
    "Config.gs",
    "Indexer.gs",
    "GeminiClient.gs",
    "SearchEngine.gs",
    "Menu.gs",
    "WebApp.gs",
]


def scan_secrets(base_dir: Path) -> list[dict]:
    findings: list[dict] = []
    skip_dirs = {".git", "migration_sources", "__pycache__", ".pytest_cache", "node_modules"}
    skip_suffixes = {".pdf", ".png", ".jpg", ".jpeg", ".zip", ".pyc"}
    for path in base_dir.rglob("*"):
        if not path.is_file():
            continue
        if any(part in skip_dirs for part in path.relative_to(base_dir).parts):
            continue
        if path.suffix.lower() in skip_suffixes:
            continue
        try:
            text = path.read_text(encoding="utf-8", errors="ignore")
        except Exception:
            continue
        for label, pattern in SECRET_PATTERNS:
            for match in pattern.finditer(text):
                # Ignore test fixture strings that explicitly say FAKE/REDACTED/DUMMY
                snippet = match.group(0)
                if any(marker in snippet.upper() for marker in ("REDACTED", "DUMMY", "EXAMPLE", "FAKE")):
                    continue
                findings.append({
                    "file": str(path.relative_to(base_dir)),
                    "rule": label,
                    "preview": snippet[:12] + "...",
                })
    return findings


def validate_appsscript_manifest() -> list[str]:
    errors: list[str] = []
    manifest_path = APPS_SCRIPT_DIR / "appsscript.json"
    if not manifest_path.exists():
        return ["Missing apps_script/appsscript.json"]
    data = json.loads(manifest_path.read_text(encoding="utf-8"))
    if data.get("runtimeVersion") != "V8":
        errors.append(f"Expected runtimeVersion V8, got {data.get('runtimeVersion')}")
    scopes = data.get("oauthScopes", [])
    if "https://www.googleapis.com/auth/drive.readonly" not in scopes:
        errors.append("Missing drive.readonly OAuth scope")
    if "https://www.googleapis.com/auth/drive" in scopes:
        errors.append("Forbidden writable drive scope detected; must stay read-only")
    if not data.get("webapp"):
        errors.append("Missing webapp configuration in appsscript.json")
    return errors


def check_gs_syntax_with_node() -> list[str]:
    errors: list[str] = []
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        for fname in GS_LOAD_ORDER:
            src = APPS_SCRIPT_DIR / fname
            if not src.exists():
                errors.append(f"Missing {fname}")
                continue
            js_copy = tmp_path / (fname + ".js")
            js_copy.write_text(src.read_text(encoding="utf-8"), encoding="utf-8")
            proc = subprocess.run(
                ["node", "--check", str(js_copy)],
                capture_output=True,
                text=True,
                encoding="utf-8",
            )
            if proc.returncode != 0:
                errors.append(f"Syntax error in {fname}: {proc.stderr.strip()}")

        # Also syntax-check inline <script> inside Index.html
        html_path = APPS_SCRIPT_DIR / "Index.html"
        html_text = html_path.read_text(encoding="utf-8")
        scripts = re.findall(r"<script(?:\s[^>]*)?>(.*?)</script>", html_text, flags=re.S | re.I)
        if not scripts:
            errors.append("No <script> block found in Index.html")
        for idx, body in enumerate(scripts):
            js_copy = tmp_path / f"index_script_{idx}.js"
            js_copy.write_text(body, encoding="utf-8")
            proc = subprocess.run(
                ["node", "--check", str(js_copy)],
                capture_output=True,
                text=True,
                encoding="utf-8",
            )
            if proc.returncode != 0:
                errors.append(f"Syntax error in Index.html <script> #{idx}: {proc.stderr.strip()}")
    return errors


def run_gs_eval_script(js_body: str) -> dict:
    """Execute a small Node.js test harness with all .gs files loaded in global vm context."""
    gs_paths = [str((APPS_SCRIPT_DIR / f).resolve()) for f in GS_LOAD_ORDER]
    harness = f"""
const fs = require('fs');
const vm = require('vm');
const ctx = {{
  console,
  Date,
  Math,
  JSON,
  Object,
  Array,
  String,
  Number,
  Boolean,
  RegExp,
  Error,
  encodeURIComponent,
  decodeURIComponent,
  Logger: {{ log: () => {{}} }}
}};
ctx.globalThis = ctx;
vm.createContext(ctx);
for (const p of {json.dumps(gs_paths)}) {{
  vm.runInContext(fs.readFileSync(p, 'utf8'), ctx, {{ filename: p }});
}}
const __result = (function() {{
{js_body}
}})();
process.stdout.write(JSON.stringify(__result));
"""
    with tempfile.NamedTemporaryFile("w", suffix=".js", encoding="utf-8", delete=False) as tf:
        tf.write(harness)
        temp_script = Path(tf.name)
    try:
        proc = subprocess.run(
            ["node", str(temp_script)],
            capture_output=True,
            text=True,
            encoding="utf-8",
        )
        if proc.returncode != 0:
            raise RuntimeError(f"Node test failed (exit {proc.returncode}): {proc.stderr.strip()}")
        return json.loads(proc.stdout)
    finally:
        temp_script.unlink(missing_ok=True)


def validate_real_snapshot() -> dict:
    if not SNAPSHOT_PATH.exists():
        return {"present": False}

    snap = json.loads(SNAPSHOT_PATH.read_text(encoding="utf-8"))
    items = snap.get("items", [])

    # Build library-like rows for non-folder items
    rows = []
    depth2_folders = []
    for item in items:
        fp = item.get("folderPath", "")
        name = item.get("name", "")
        mime = item.get("mimeType", "")
        full_rel = f"{fp} / {name}" if fp else name
        parts = [p for p in fp.split("/") if p]
        if mime == "application/vnd.google-apps.folder":
            # depth-2 piece folders live under 管樂譜櫃/<letter> (len(parts)==2)
            if len(parts) == 2:
                depth2_folders.append(name)
        else:
            parent = parts[-1] if parts else ""
            rows.append({
                "fileName": name,
                "url": item.get("webViewLink") or f"https://example.invalid/item/{item.get('id', 'x')}",
                "folderName": parent,
                "relativePath": full_rel,
                "folderId": "",
                "mimeType": mime,
            })

    payload = json.dumps({"depth2": depth2_folders, "rows": rows}, ensure_ascii=False)
    js = f"""
const data = {payload};
let parsedCodes = 0;
const unparsed = [];
for (const name of data.depth2) {{
  const meta = vm.runInContext('parsePieceFolderMeta_(' + JSON.stringify(name) + ')', ctx);
  if (meta.catalogCode) parsedCodes += 1;
  else unparsed.push(name);
}}
const issues = vm.runInContext('analyzeMissingScores_(' + JSON.stringify(data.rows) + ', [])', ctx);
const icloudCount = issues.filter(x => x.type === 'ICLOUD_PLACEHOLDER').length;
const missingScoreCount = issues.filter(x => x.type === 'MISSING_SCORE').length;
const junkSkipped = data.rows.filter(r => vm.runInContext('classifyLibraryJunkFile_(' + JSON.stringify(r.fileName) + ')', ctx) === 'SYSTEM_JUNK').length;
const pdfCount = data.rows.filter(r => r.fileName.toLowerCase().endsWith('.pdf')).length;
const scoreDetected = data.rows.filter(r => r.fileName.toLowerCase().endsWith('.pdf') && vm.runInContext('isScoreFileName_(' + JSON.stringify(r.fileName) + ')', ctx)).length;
const partSubfoldersDetected = Array.from(new Set(
  data.rows
    .map(r => r.folderName)
    .filter(n => vm.runInContext('isPartSubfolderName_(' + JSON.stringify(n) + ')', ctx))
)).sort();

const beyondRes = ctx.searchStructured("Beyond The Horizon", {{ useAI: false, includeSchools: false, libraryRows: data.rows, schoolRows: [] }});
const christmasRes = ctx.searchStructured("A Christmas Festival", {{ useAI: false, includeSchools: false, libraryRows: data.rows, schoolRows: [] }});
const buglerRes = ctx.searchStructured("Bugler's holiday", {{ useAI: false, includeSchools: false, libraryRows: data.rows, schoolRows: [] }});

return {{
  totalSnapshotItems: {len(items)},
  truncated: {json.dumps(bool(snap.get("truncated")))},
  depth2FolderCount: data.depth2.length,
  parsedCatalogCodeCount: parsedCodes,
  unparsedFolders: unparsed,
  nonFolderFileCount: data.rows.length,
  junkSkippedCount: junkSkipped,
  icloudPlaceholderCount: icloudCount,
  missingScoreFolderCount: missingScoreCount,
  pdfCount,
  scorePdfDetectedCount: scoreDetected,
  partSubfoldersDetected,
  beyondMatches: beyondRes.pieces.map(p => ({{ code: p.catalogCode, folder: p.folderName, hasScore: p.hasScore, files: p.totalFiles, topFile: p.files[0]?.name || '' }})),
  christmasStatus: christmasRes.status,
  christmasPieces: christmasRes.pieces.map(p => ({{ code: p.catalogCode, folder: p.folderName, hasScore: p.hasScore, hasPlayablePdf: p.hasPlayablePdf, files: p.files.map(f => f.name) }})),
  buglerMatches: buglerRes.pieces.map(p => ({{ code: p.catalogCode, folder: p.folderName, hasScore: p.hasScore, topFile: p.files[0]?.name || '' }}))
}};
"""
    result = run_gs_eval_script(js)
    result["present"] = True
    return result


def main() -> int:
    print("=== 1. Secret Scan ===")
    secrets = scan_secrets(ROOT)
    print(f"Findings: {len(secrets)}")
    for s in secrets:
        print(f"  [!] {s}")

    print("\n=== 2. Manifest Validation ===")
    manifest_errors = validate_appsscript_manifest()
    print(f"Errors: {len(manifest_errors)}")
    for e in manifest_errors:
        print(f"  [!] {e}")

    print("\n=== 3. Node.js Syntax Check (.gs + Index.html) ===")
    syntax_errors = check_gs_syntax_with_node()
    print(f"Errors: {len(syntax_errors)}")
    for e in syntax_errors:
        print(f"  [!] {e}")

    print("\n=== 4. Real Drive Snapshot Validation ===")
    snap_report = validate_real_snapshot()
    print(json.dumps(snap_report, ensure_ascii=False, indent=2))

    ok = (not secrets) and (not manifest_errors) and (not syntax_errors)
    print("\nOVERALL:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
