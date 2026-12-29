"""Shared utilities for CMU Wind Music Scout v11.0.

All Google Drive access is strictly read-only via `gdrive readonly ...`.
No API keys are ever hardcoded.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import time
import unicodedata
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

# Repository & Drive constants
REPO_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = REPO_ROOT / "data"
WEB_DIR = REPO_ROOT / "web"
DIST_SITE_DIR = REPO_ROOT / "dist" / "site"
MIGRATION_DIR = REPO_ROOT / "migration_sources"
RAW_DIR = MIGRATION_DIR / "v11_raw"
SCHOOLS_RAW_DIR = RAW_DIR / "schools"
CHECKPOINT_PATH = RAW_DIR / "drive_checkpoint.json"
LEGACY_SNAPSHOT_PATH = MIGRATION_DIR / "sheet_music_drive_snapshot.json"

ROOT_FOLDER_ID = "157jO2chz10pT_ZcwulrTcXX_JmJDZAal"
SCHOOL_FOLDER_ID = "1KXGinT_-XRDSRvHaj3mAo-9uKLSILU-M"

MASTER_FILES = {
    "master_catalog": {
        "name": "管樂藏譜1141113.xlsx",
        "id": "1T-K9yv3F_ApWWnHLeqKn_ngId60FlP-f",
        "role": "master_catalog",
    },
    "cmu_list": {
        "name": "中國醫譜單1141113.xlsx",
        "id": "1hvxpXhcrsxQXgarZw-uxBBaACS_qGyrP",
        "role": "cmu_list",
    },
    "exchange_log": {
        "name": "換譜記錄1140916.xlsx",
        "id": "1F7_l1ToQb5cyj-HqA3oumgf8UNKncLEq",
        "role": "exchange_log",
    },
}

SCHEMA_VERSION = "11.0.0"
APP_VERSION = "11.0"

CANONICAL_INSTRUMENTS = [
    "Flute",
    "Oboe",
    "Clarinet",
    "Sax",
    "Bassoon",
    "Horn",
    "Trumpet",
    "Trombone",
    "Euphonium",
    "Bass",
    "Percussion",
]

# Instrument keyword matching rules (checked in order; specific before general)
_INSTRUMENT_RULES: list[tuple[str, re.Pattern[str]]] = [
    ("Bassoon", re.compile(r"bassoon|basson|bsn|fg|fagott|低音管|巴松", re.I)),
    ("Oboe", re.compile(r"\boboe\b|\bob\b|雙簧|雙黃", re.I)),
    ("Flute", re.compile(r"flute|piccolo|\bfl\b|\bpicc\b|長笛|短笛", re.I)),
    ("Clarinet", re.compile(r"clarinet|b\.?\s*cl|\bcl\b|豎笛|單簧|黑管", re.I)),
    ("Sax", re.compile(r"sax(?:ophone)?|a\.?\s*sax|t\.?\s*sax|b\.?\s*sax|s\.?\s*sax|薩克斯|薩克", re.I)),
    ("Euphonium", re.compile(r"euphonium|\beuph\b|baritone|\bbar\b|上低音號|次中音號|柔音號", re.I)),
    ("Trombone", re.compile(r"trombone|\btbn\b|\btrb\b|長號|伸縮號", re.I)),
    ("Trumpet", re.compile(r"trumpet|cornet|flugel|\btpt\b|\btrp\b|小號|短號|粗管小號", re.I)),
    ("Horn", re.compile(r"(?:french\s*)?horn|\bhn\b|\bhrn\b|\bfr\.?\s*h\b|法國號|圓號", re.I)),
    ("Percussion", re.compile(r"perc(?:ussion)?|timpani|mallet|snare|drum|cymbal|xylophone|marimba|glockenspiel|chime|打擊|定音鼓|木琴|小鼓|大鼓|鈸", re.I)),
    ("Bass", re.compile(r"\bbass\b|\btuba\b|string\s*bass|contra(?:bass)?|低音號|土巴|貝斯|低音提琴", re.I)),
]

# Full-score filename matcher (excludes obvious non-score files)
_SCORE_FILE_RE = re.compile(
    r"(總譜|总谱|full[\s_\-]*score|conductor[\s_\-]*score|\bconductor\b|\bscore\b|スコア|フルスコア|コンダクター)",
    re.I,
)
_PART_FILE_RE = re.compile(
    r"(分譜|分谱|\bpart(?:s)?\b|パート)",
    re.I,
)
_CONDITION_FILE_RE = re.compile(r"(譜況|谱况|condition|inventory|readme|說明)", re.I)

_QUOTE_TRANS = str.maketrans({
    "’": "'",
    "‘": "'",
    "“": '"',
    "”": '"',
    "‐": "-",
    "‑": "-",
    "‒": "-",
    "–": "-",
    "—": "-",
    "―": "-",
    "－": "-",
    "　": " ",
    "・": " ",
    "·": " ",
    "•": " ",
})

_STRIP_PUNCT_RE = re.compile(r"[\"'`~!@#$%^&*()+=\[\]{};:,./<>?\\|_、。，「」『』（）【】《》：；！？・·]+")
_MULTISPACE_RE = re.compile(r"\s+")

_CODE_PREFIX_RE = re.compile(
    r"^\s*([A-Z]{1,4}\s*-?\s*\d{1,4}[a-z]?)(?:\s*[-–—_\.\s]+|\s*$)(.*)$",
    re.I,
)
_PAREN_NOISE_RE = re.compile(r"[\(\[（【].*?[\)\]）】]")


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def drive_folder_url(folder_id: str) -> str:
    return f"https://drive.google.com/drive/folders/{folder_id}" if folder_id else ""


def drive_file_url(file_id: str) -> str:
    return f"https://drive.google.com/file/d/{file_id}/view" if file_id else ""


def normalize_text(value: Any) -> str:
    """NFKC-normalize text (handles full-width CJK, Japanese dakuten, curly quotes)."""
    if value is None:
        return ""
    text = unicodedata.normalize("NFKC", str(value))
    text = text.translate(_QUOTE_TRANS).lower()
    text = _STRIP_PUNCT_RE.sub(" ", text)
    text = _MULTISPACE_RE.sub(" ", text).strip()
    return text


def normalize_key(value: Any) -> str:
    """Compact key for exact/duplicate comparison."""
    text = normalize_text(value)
    return text.replace(" ", "")


def slugify(text: str, fallback: str = "item") -> str:
    norm = normalize_text(text)
    slug = re.sub(r"[^a-z0-9\u4e00-\u9fff\u3040-\u30ff]+", "-", norm).strip("-")
    return slug[:60] if slug else fallback


def normalize_instrument(name: str) -> str | None:
    """Map folder/file name (e.g. '05-Basson', '01-Flute', '打擊') to canonical enum."""
    if not name:
        return None
    cleaned = unicodedata.normalize("NFKC", name)
    for canonical, pat in _INSTRUMENT_RULES:
        if pat.search(cleaned):
            return canonical
    return None


def classify_series_group(series_name: str) -> str:
    """Map top-level folder name like '01-A', '27-NB系列', '28-JP日文系列' to UI pill group."""
    s = unicodedata.normalize("NFKC", (series_name or "")).strip()
    if re.match(r"^(0[1-9]|1[0-9]|2[0-6])-[A-Z]\b", s, re.I):
        return "A–Z"
    if re.search(r"\bNB\b|NB系列", s, re.I):
        return "NB系列"
    if re.search(r"\bJP\b|日文|日本", s, re.I):
        return "JP日文"
    if re.search(r"\bJH\b|久石讓|吉卜力", s, re.I):
        return "JH久石讓"
    if re.search(r"\bCH\b|中文|華語|國語|台語", s, re.I):
        return "CH中文"
    if re.search(r"風情畫|風景|地方|臺灣|台灣", s, re.I):
        return "風情畫"
    if re.search(r"協奏曲|獨奏|Solo|Concerto", s, re.I):
        return "協奏曲"
    if re.search(r"打擊|重奏|\bEN\b|Ensemble|室內樂|木管|銅管|薩克斯", s, re.I):
        return "打擊/重奏"
    return "其他"


def is_junk_file(name: str) -> bool:
    base = (name or "").strip().lower()
    return base in {".ds_store", "thumbs.db", "desktop.ini", "._ds_store"} or base.startswith("._")


def is_icloud_placeholder(name: str) -> bool:
    return (name or "").strip().lower().endswith(".icloud")


def is_score_file(name: str, mime_type: str = "") -> bool:
    if is_icloud_placeholder(name) or is_junk_file(name):
        return False
    low = (name or "").lower()
    # Ignore pure txt condition files even if they contain "總譜" in description
    if low.endswith(".txt") or low.endswith(".md"):
        return False
    return bool(_SCORE_FILE_RE.search(unicodedata.normalize("NFKC", name or "")))


def is_condition_file(name: str) -> bool:
    if is_junk_file(name) or is_icloud_placeholder(name):
        return False
    low = (name or "").lower()
    return bool(_CONDITION_FILE_RE.search(name or "") and (low.endswith(".txt") or low.endswith(".md") or low.endswith(".doc") or low.endswith(".docx") or low.endswith(".pdf"))) or low.endswith("-譜況.txt") or low.endswith("譜況.txt")


def is_part_file(name: str) -> bool:
    return bool(_PART_FILE_RE.search(name or "")) or normalize_instrument(name or "") is not None


def parse_piece_folder_name(folder_name: str) -> tuple[str, str]:
    """Extract (catalog_code, clean_title) from a Drive folder name."""
    raw = unicodedata.normalize("NFKC", (folder_name or "")).strip()
    m = _CODE_PREFIX_RE.match(raw)
    if m:
        code = re.sub(r"[\s\-]+", "", m.group(1)).upper()
        rest = m.group(2).strip(" -–—_.")
        if rest:
            return code, rest
        return code, raw
    return "", raw


def duplicate_group_key(title: str) -> str:
    """Compute a conservative key for detecting duplicate piece folders (e.g. B03/B04 Beyond The Horizon)."""
    cleaned = unicodedata.normalize("NFKC", title or "")
    cleaned = _PAREN_NOISE_RE.sub(" ", cleaned)
    # Strip leading catalog code if any
    m = _CODE_PREFIX_RE.match(cleaned)
    if m and m.group(2).strip():
        cleaned = m.group(2)
    return normalize_key(cleaned)


def clean_gdrive_env() -> dict[str, str]:
    """Return environment with legacy antigravity/bin stripped so official shim runs."""
    env = os.environ.copy()
    path_val = env.get("PATH", "")
    parts = [p for p in path_val.split(os.pathsep) if not re.search(r"antigravity[/\\]bin", p, re.I)]
    env["PATH"] = os.pathsep.join(parts)
    return env


def resolve_gdrive_bin() -> str:
    env = clean_gdrive_env()
    found = shutil.which("gdrive", path=env.get("PATH"))
    if not found:
        raise FileNotFoundError("Cannot locate official `gdrive` CLI after removing antigravity/bin from PATH.")
    return found


def run_gdrive_readonly(
    args: list[str],
    *,
    pace_seconds: float = 1.1,
    max_retries: int = 3,
    backoff_schedule: tuple[int, ...] = (5, 10, 20),
    timeout: int = 120,
    expect_json: bool = False,
) -> Any:
    """Execute `gdrive readonly <args>` with pacing and exponential backoff on 403 rate limits.

    Strictly refuses non-readonly commands by always prepending `readonly`.
    """
    if args and args[0].lower() in {"mutate", "delete", "rm", "mv", "upload", "mkdir", "cp", "share"}:
        raise ValueError(f"Refusing non-readonly gdrive command: {args[0]}")

    gdrive_bin = resolve_gdrive_bin()
    cmd = [gdrive_bin, "readonly", *args]
    env = clean_gdrive_env()

    last_err = ""
    for attempt in range(max_retries + 1):
        if pace_seconds > 0 and attempt == 0:
            time.sleep(pace_seconds)
        try:
            proc = subprocess.run(
                cmd,
                env=env,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=timeout,
            )
        except subprocess.TimeoutExpired as exc:
            last_err = f"Timeout after {timeout}s: {exc}"
            if attempt < max_retries:
                time.sleep(backoff_schedule[min(attempt, len(backoff_schedule) - 1)])
                continue
            raise RuntimeError(last_err) from exc

        if proc.returncode == 0:
            out = proc.stdout.strip()
            if expect_json:
                if not out:
                    return []
                return json.loads(out)
            return out

        combined = f"{proc.stdout}\n{proc.stderr}"
        last_err = combined.strip()[:1200]
        is_rate_limit = any(
            tok in combined
            for tok in ("RATE_LIMIT_EXCEEDED", "rateLimitExceeded", "Quota exceeded", "Error 403", "Error 429")
        )
        if is_rate_limit and attempt < max_retries:
            delay = backoff_schedule[min(attempt, len(backoff_schedule) - 1)]
            print(f"[gdrive] rate limit hit (attempt {attempt + 1}/{max_retries}), sleeping {delay}s...", flush=True)
            time.sleep(delay)
            continue
        raise RuntimeError(f"gdrive readonly {' '.join(args)} failed (rc={proc.returncode}): {last_err}")

    raise RuntimeError(f"gdrive readonly {' '.join(args)} exhausted retries: {last_err}")


def read_json(path: Path, default: Any = None) -> Any:
    if not path.exists():
        return default
    with path.open("r", encoding="utf-8-sig") as f:
        return json.load(f)


def write_json(path: Path, payload: Any, *, indent: int = 2) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8", newline="\n") as f:
        json.dump(payload, f, ensure_ascii=False, indent=indent)
        f.write("\n")
    tmp.replace(path)
