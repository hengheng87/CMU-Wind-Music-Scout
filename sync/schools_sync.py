"""Download, deduplicate, and parse all 14 partner school catalogs.

Supports:
- Google Sheets (exported as .xlsx via `gdrive readonly export`)
- Native .xlsx (parsed via `openpyxl`)
- .pdf (parsed via `pymupdf` / `fitz`)
- .docx (parsed via `python-docx` with stdlib zipfile XML fallback)

When a school has both a Google Sheet and an .xlsx copy, keeps the file with
the newer `modifiedTime` and records an explicit entry in `dedupNotes`.
"""

from __future__ import annotations

import argparse
import re
import zipfile
from pathlib import Path
from typing import Any
from xml.etree import ElementTree as ET

from sync.common import (
    APP_VERSION,
    DATA_DIR,
    RAW_DIR,
    SCHEMA_VERSION,
    SCHOOL_FOLDER_ID,
    SCHOOLS_RAW_DIR,
    drive_file_url,
    normalize_key,
    normalize_text,
    read_json,
    run_gdrive_readonly,
    slugify,
    utc_now_iso,
    write_json,
)

# Header synonym matchers for spreadsheet & docx tables
_TITLE_HDR_RE = re.compile(r"(曲名|曲目|名稱|作品|title|name|piece|song|music)", re.I)
_COMPOSER_HDR_RE = re.compile(r"(作曲|作者|原唱|composer|author|artist|writer)", re.I)
_ARRANGER_HDR_RE = re.compile(r"(編曲|編者|arranger|arr\.?)", re.I)
_CODE_HDR_RE = re.compile(r"(編號|曲號|譜號|代號|索引|no\.?|code|id|num|序號)", re.I)
_NOTES_HDR_RE = re.compile(r"(備註|說明|狀況|狀態|譜況|缺譜|note|remark|status|comment)", re.I)
_GRADE_HDR_RE = re.compile(r"(難度|級數|grade|level|diff)", re.I)
_CAT_HDR_RE = re.compile(r"(類別|分類|系列|類型|category|type|genre)", re.I)

_NOISE_TITLES = {
    "曲名", "曲目", "名稱", "作品名", "title", "name", "piece", "song",
    "合計", "總計", "小計", "備註", "目錄", "索引", "編號", "序號",
}

_SHORT_SCHOOL_PATTERNS: list[tuple[str, str]] = [
    ("中央大學", "中央"),
    ("中教大", "中教大"),
    ("中正大學", "中正"),
    ("中興大學", "中興"),
    ("嘉義聯合", "嘉聯"),
    ("彰化師範", "彰師"),
    ("暨南國際", "暨南"),
    ("建國中學", "建中"),
    ("成功大學", "成大"),
    ("逢甲", "逢甲"),
    ("銘傳大學", "銘傳"),
    ("雄管校友", "雄管校友"),
    ("飛炫", "飛炫"),
    ("高雄大學", "高大"),
]


def _base_school_key(file_name: str) -> str:
    """Normalize school filename so Google Sheet and .xlsx pair together cleanly."""
    stem = re.sub(r"\.(xlsx|xls|csv|pdf|docx|doc)$", "", file_name, flags=re.I).strip()
    return normalize_key(stem)


def _display_school_name(file_name: str) -> tuple[str, str]:
    stem = re.sub(r"\.(xlsx|xls|csv|pdf|docx|doc)$", "", file_name, flags=re.I).strip()
    stem = re.sub(r"\s*\(\d+\)\s*$", "", stem).strip()
    short = stem[:4]
    for pat, label in _SHORT_SCHOOL_PATTERNS:
        if pat in stem:
            short = label
            break
    # Clean common suffixes for display
    display = re.sub(r"(存譜本|存譜清單.*|存譜清.*|藏譜清單.*|藏譜\(電子檔\)|藏譜目錄.*|藏譜|譜單|譜錄)$", "", stem).strip()
    if display == "逢甲":
        display = "逢甲大學"
    elif display == "飛炫":
        display = "飛炫管樂"
    elif display == "中教大旭風":
        display = "中教大旭風管樂"
    return (display or stem), short


def _deduplicate_school_files(raw_items: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    groups: dict[str, list[dict[str, Any]]] = {}
    for item in raw_items:
        mt = item.get("mimeType", "")
        if mt == "application/vnd.google-apps.folder":
            continue
        key = _base_school_key(item.get("name", ""))
        groups.setdefault(key, []).append(item)

    kept: list[dict[str, Any]] = []
    dedup_notes: list[dict[str, Any]] = []

    for key, files in sorted(groups.items()):
        # Sort newest modifiedTime first; prefer Google Sheet on tie
        files_sorted = sorted(
            files,
            key=lambda x: (x.get("modifiedTime", ""), 1 if "google-apps.spreadsheet" in x.get("mimeType", "") else 0),
            reverse=True,
        )
        winner = files_sorted[0]
        winner["_deduped_from"] = len(files_sorted) - 1
        kept.append(winner)
        display_name, _ = _display_school_name(winner.get("name", ""))
        for loser in files_sorted[1:]:
            dedup_notes.append({
                "schoolName": display_name,
                "keptFile": winner.get("name", ""),
                "keptId": winner.get("id", ""),
                "keptModifiedTime": winner.get("modifiedTime", ""),
                "droppedFile": loser.get("name", ""),
                "droppedId": loser.get("id", ""),
                "droppedModifiedTime": loser.get("modifiedTime", ""),
                "reason": "同校雙份檔案（Google Sheet 與 .xlsx），保留 modifiedTime 較新者",
            })
    return kept, dedup_notes


def _local_filename_for(item: dict[str, Any]) -> tuple[str, str]:
    mt = item.get("mimeType", "")
    name = item.get("name", "school")
    safe_base = re.sub(r'[<>:"/\\|?*]+', "_", name).strip()
    if mt == "application/vnd.google-apps.spreadsheet":
        if not safe_base.lower().endswith(".xlsx"):
            safe_base += ".xlsx"
        return safe_base, "xlsx"
    if mt == "application/pdf" or safe_base.lower().endswith(".pdf"):
        return safe_base, "pdf"
    if "wordprocessingml" in mt or safe_base.lower().endswith(".docx"):
        return safe_base, "docx"
    return safe_base, "xlsx"


def _download_school_file(item: dict[str, Any], force: bool = False) -> tuple[Path, str]:
    SCHOOLS_RAW_DIR.mkdir(parents=True, exist_ok=True)
    fn, ftype = _local_filename_for(item)
    dest = SCHOOLS_RAW_DIR / fn
    if dest.exists() and dest.stat().st_size > 0 and not force:
        return dest, ftype
    mt = item.get("mimeType", "")
    fid = item["id"]
    if mt == "application/vnd.google-apps.spreadsheet":
        print(f"[schools] exporting Google Sheet: {item['name']} -> {dest.name}", flush=True)
        run_gdrive_readonly(["export", fid, str(dest), "--format", "xlsx"], pace_seconds=1.3, timeout=180)
    else:
        print(f"[schools] downloading: {item['name']} -> {dest.name}", flush=True)
        run_gdrive_readonly(["download", fid, "-o", str(dest)], pace_seconds=1.3, timeout=180)
    return dest, ftype


def _detect_columns(header_row: list[str]) -> dict[str, int]:
    cols: dict[str, int] = {}
    for idx, raw in enumerate(header_row):
        h = normalize_text(raw)
        if not h:
            continue
        if "code" not in cols and _CODE_HDR_RE.search(raw):
            cols["code"] = idx
        elif "title" not in cols and _TITLE_HDR_RE.search(raw):
            cols["title"] = idx
        elif "composer" not in cols and _COMPOSER_HDR_RE.search(raw):
            cols["composer"] = idx
        elif "arranger" not in cols and _ARRANGER_HDR_RE.search(raw):
            cols["arranger"] = idx
        elif "grade" not in cols and _GRADE_HDR_RE.search(raw):
            cols["grade"] = idx
        elif "category" not in cols and _CAT_HDR_RE.search(raw):
            cols["category"] = idx
        elif "notes" not in cols and _NOTES_HDR_RE.search(raw):
            cols["notes"] = idx
    return cols


def _clean_cell(val: Any) -> str:
    if val is None:
        return ""
    s = str(val).replace("\xa0", " ").replace("\r", " ").replace("\n", " ")
    return re.sub(r"\s+", " ", s).strip()


def _is_valid_title(title: str) -> bool:
    if not title or len(title) < 2 or len(title) > 160:
        return False
    low = normalize_text(title)
    if not low or low in _NOISE_TITLES:
        return False
    # Reject pure numbers or pure punctuation
    if re.fullmatch(r"[\d\.\-/\s]+", title):
        return False
    return True


def _parse_rows_as_items(rows: list[list[str]], default_category: str = "") -> list[dict[str, str]]:
    if not rows:
        return []
    header_idx = -1
    cols: dict[str, int] = {}
    for i, r in enumerate(rows[:15]):
        non_empty = [c for c in r if c]
        if len(non_empty) < 2:
            continue
        cand = _detect_columns(r)
        if "title" in cand:
            header_idx = i
            cols = cand
            break

    # Fallback heuristic if header row wasn't explicit
    if header_idx == -1:
        # Look for first row with at least 2 text cells where col 0 or 1 looks like code/title
        for i, r in enumerate(rows[:10]):
            if len([c for c in r if c]) >= 2:
                # If col 0 looks like a catalog code (A01, 001, 1) use col 1 as title
                if re.match(r"^[A-Za-z]{0,3}\s*-?\s*\d{1,4}[A-Za-z]?$", r[0] or ""):
                    cols = {"code": 0, "title": 1}
                    if len(r) > 2:
                        cols["composer"] = 2
                    if len(r) > 3:
                        cols["arranger"] = 3
                else:
                    cols = {"title": 0}
                    if len(r) > 1:
                        cols["composer"] = 1
                    if len(r) > 2:
                        cols["arranger"] = 2
                header_idx = i - 1
                break

    if "title" not in cols:
        return []

    def get(row: list[str], key: str) -> str:
        idx = cols.get(key)
        if idx is None or idx >= len(row):
            return ""
        return _clean_cell(row[idx])

    items: list[dict[str, str]] = []
    for row in rows[header_idx + 1:]:
        title = get(row, "title")
        if not _is_valid_title(title):
            continue
        code = get(row, "code")
        composer = get(row, "composer")
        arranger = get(row, "arranger")
        notes = get(row, "notes")
        grade = get(row, "grade")
        category = get(row, "category") or default_category
        # Skip repeated headers
        if _TITLE_HDR_RE.fullmatch(title) or _CODE_HDR_RE.fullmatch(code or ""):
            if composer and _COMPOSER_HDR_RE.search(composer):
                continue
        items.append({
            "catalogCode": code,
            "title": title,
            "composer": composer,
            "arranger": arranger,
            "notes": notes,
            "grade": grade,
            "category": category,
        })
    return items


def parse_xlsx_file(path: Path) -> tuple[list[dict[str, str]], int]:
    import openpyxl

    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    all_items: list[dict[str, str]] = []
    sheet_count = len(wb.sheetnames)
    try:
        for sname in wb.sheetnames:
            if re.search(r"(說明|規則|借譜|範例|統計|總表說明|cover|info)", sname, re.I):
                continue
            ws = wb[sname]
            rows: list[list[str]] = []
            for r in ws.iter_rows(values_only=True):
                cleaned = [_clean_cell(c) for c in r[:20]]
                if any(cleaned):
                    rows.append(cleaned)
                if len(rows) >= 5000:
                    break
            sheet_items = _parse_rows_as_items(rows, default_category=sname)
            all_items.extend(sheet_items)
    finally:
        wb.close()
    return all_items, sheet_count


def parse_pdf_file(path: Path) -> tuple[list[dict[str, str]], int]:
    import fitz

    doc = fitz.open(path)
    items: list[dict[str, str]] = []
    pages = len(doc)
    try:
        for page in doc:
            # Prefer structured table extraction if available
            page_items_count = 0
            try:
                tables = page.find_tables()
                if tables and tables.tables:
                    for tab in tables.tables:
                        raw_rows = tab.extract()
                        rows = [[_clean_cell(c) for c in (r or [])] for r in raw_rows if r and any(r)]
                        parsed = _parse_rows_as_items(rows)
                        if parsed:
                            items.extend(parsed)
                            page_items_count += len(parsed)
            except Exception:
                pass

            if page_items_count > 0:
                continue

            # Fallback: parse text lines
            text = page.get_text("text")
            for raw_line in text.splitlines():
                line = _clean_cell(raw_line)
                if not line or len(line) < 3:
                    continue
                if re.search(r"(頁次|page\s+\d+|製表|更新日期|樂團.*清單|存譜清單|總表|目錄)", line, re.I):
                    continue
                # Split on multiple spaces or tabs
                parts = [p.strip() for p in re.split(r"\t+|\s{2,}", line) if p.strip()]
                if len(parts) >= 2 and re.match(r"^[A-Za-z]{0,4}\s*-?\s*\d{1,4}[A-Za-z]?$", parts[0]):
                    code = parts[0]
                    title = parts[1]
                    composer = parts[2] if len(parts) >= 3 else ""
                    arranger = parts[3] if len(parts) >= 4 else ""
                    if _is_valid_title(title):
                        items.append({
                            "catalogCode": code,
                            "title": title,
                            "composer": composer,
                            "arranger": arranger,
                            "notes": "",
                            "grade": "",
                            "category": "",
                        })
                elif re.match(r"^([A-Za-z]{1,4}\s*-?\s*\d{1,4}[A-Za-z]?)\s+(.+)$", line):
                    m = re.match(r"^([A-Za-z]{1,4}\s*-?\s*\d{1,4}[A-Za-z]?)\s+(.+)$", line)
                    if m and _is_valid_title(m.group(2)):
                        items.append({
                            "catalogCode": m.group(1),
                            "title": m.group(2),
                            "composer": "",
                            "arranger": "",
                            "notes": "",
                            "grade": "",
                            "category": "",
                        })
    finally:
        doc.close()
    return items, pages


def _parse_docx_zip_fallback(path: Path) -> list[dict[str, str]]:
    """Stdlib zipfile XML parser fallback for .docx tables & paragraphs."""
    ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
    items: list[dict[str, str]] = []
    with zipfile.ZipFile(path) as zf:
        xml_bytes = zf.read("word/document.xml")
    root = ET.fromstring(xml_bytes)
    for tbl in root.findall(".//w:tbl", ns):
        rows: list[list[str]] = []
        for tr in tbl.findall("w:tr", ns):
            cells = []
            for tc in tr.findall("w:tc", ns):
                txt = "".join(t.text or "" for t in tc.findall(".//w:t", ns))
                cells.append(_clean_cell(txt))
            if any(cells):
                rows.append(cells)
        items.extend(_parse_rows_as_items(rows))
    if not items:
        for p in root.findall(".//w:p", ns):
            line = _clean_cell("".join(t.text or "" for t in p.findall(".//w:t", ns)))
            if _is_valid_title(line):
                items.append({
                    "catalogCode": "",
                    "title": line,
                    "composer": "",
                    "arranger": "",
                    "notes": "",
                    "grade": "",
                    "category": "",
                })
    return items


def parse_docx_file(path: Path) -> tuple[list[dict[str, str]], int]:
    try:
        import docx

        doc = docx.Document(path)
        items: list[dict[str, str]] = []
        for tbl in doc.tables:
            rows = [[_clean_cell(c.text) for c in row.cells] for row in tbl.rows]
            rows = [r for r in rows if any(r)]
            items.extend(_parse_rows_as_items(rows))
        if not items:
            for p in doc.paragraphs:
                line = _clean_cell(p.text)
                if not line or len(line) < 3:
                    continue
                parts = [x.strip() for x in re.split(r"\t+|\s{2,}|／|/", line) if x.strip()]
                if len(parts) >= 2 and re.match(r"^[A-Za-z]{0,4}\s*-?\s*\d{1,4}[A-Za-z]?$", parts[0]):
                    if _is_valid_title(parts[1]):
                        items.append({
                            "catalogCode": parts[0],
                            "title": parts[1],
                            "composer": parts[2] if len(parts) >= 3 else "",
                            "arranger": parts[3] if len(parts) >= 4 else "",
                            "notes": "",
                            "grade": "",
                            "category": "",
                        })
                elif _is_valid_title(line):
                    items.append({
                        "catalogCode": "",
                        "title": line,
                        "composer": "",
                        "arranger": "",
                        "notes": "",
                        "grade": "",
                        "category": "",
                    })
        return items, max(1, len(doc.tables))
    except Exception:
        fallback_items = _parse_docx_zip_fallback(path)
        return fallback_items, 1


def _cross_match_catalog(school_items: list[dict[str, Any]], catalog_items: list[dict[str, Any]]) -> None:
    """Populate matchedCatalogIds on school items and schoolMatches on catalog items."""
    by_title_key: dict[str, list[dict[str, Any]]] = {}
    for ci in catalog_items:
        keys = {normalize_key(ci.get("title", ""))}
        for al in ci.get("aliases", []):
            keys.add(normalize_key(al))
        for k in keys:
            if len(k) >= 3:
                by_title_key.setdefault(k, []).append(ci)
        ci["schoolMatches"] = []

    seen_pair: set[tuple[str, str, str]] = set()
    for si in school_items:
        k = normalize_key(si.get("title", ""))
        matched: list[str] = []
        if len(k) >= 3 and k in by_title_key:
            for ci in by_title_key[k]:
                matched.append(ci["id"])
                pair = (ci["id"], si["schoolId"], k)
                if pair not in seen_pair:
                    seen_pair.add(pair)
                    ci.setdefault("schoolMatches", []).append({
                        "schoolId": si["schoolId"],
                        "schoolName": si["schoolName"],
                        "title": si["title"],
                        "composer": si["composer"],
                        "arranger": si["arranger"],
                        "catalogCode": si["catalogCode"],
                        "sourceUrl": si["sourceUrl"],
                    })
        si["matchedCatalogIds"] = matched


def sync_schools(*, download: bool = True, force_download: bool = False) -> dict[str, Any]:
    schools_ls_path = RAW_DIR / "schools_ls.json"
    if download and not schools_ls_path.exists():
        raw_list = run_gdrive_readonly(["ls", SCHOOL_FOLDER_ID, "--max", "0", "--json"], expect_json=True)
        write_json(schools_ls_path, raw_list)
    raw_list = read_json(schools_ls_path, default=[])
    if not raw_list:
        raise RuntimeError(f"No school listing found at {schools_ls_path}")

    unique_files, dedup_notes = _deduplicate_school_files(raw_list)
    print(f"[schools] Found {len(raw_list)} Drive entries -> {len(unique_files)} unique schools ({len(dedup_notes)} deduped)", flush=True)

    schools_out: list[dict[str, Any]] = []
    all_items: list[dict[str, Any]] = []

    for fitem in unique_files:
        name, short_name = _display_school_name(fitem.get("name", ""))
        school_id = slugify(short_name or name, fallback=fitem["id"][:10])
        src_url = drive_file_url(fitem["id"])
        local_path, ftype = _local_filename_for(fitem)
        dest = SCHOOLS_RAW_DIR / local_path

        parse_status = "ok"
        parse_msg = ""
        sheet_count = 0
        parsed_rows: list[dict[str, str]] = []

        try:
            if download and (force_download or not dest.exists() or dest.stat().st_size == 0):
                dest, ftype = _download_school_file(fitem, force=force_download)
            if not dest.exists():
                raise FileNotFoundError(f"Missing local file: {dest}")

            if ftype == "xlsx":
                parsed_rows, sheet_count = parse_xlsx_file(dest)
            elif ftype == "pdf":
                parsed_rows, sheet_count = parse_pdf_file(dest)
            elif ftype == "docx":
                parsed_rows, sheet_count = parse_docx_file(dest)
            else:
                raise ValueError(f"Unsupported file type: {ftype}")

            if not parsed_rows:
                parse_status = "empty"
                parse_msg = "未解析到有效曲目列（可能為掃描圖片 PDF 或非表格格式）"
            else:
                parse_msg = f"解析 {len(parsed_rows)} 筆曲目"
        except Exception as exc:
            parse_status = "error"
            parse_msg = str(exc)[:240]
            print(f"[schools] ERROR parsing {name}: {parse_msg}", flush=True)

        # Deduplicate exact duplicate rows within the same school
        dedup_rows: list[dict[str, str]] = []
        seen_in_school: set[tuple[str, str]] = set()
        for r in parsed_rows:
            rk = (normalize_key(r["title"]), normalize_key(r["catalogCode"]))
            if rk in seen_in_school:
                continue
            seen_in_school.add(rk)
            dedup_rows.append(r)

        schools_out.append({
            "id": school_id,
            "name": name,
            "shortName": short_name,
            "fileName": fitem.get("name", ""),
            "fileType": ftype,
            "sourceId": fitem["id"],
            "sourceUrl": src_url,
            "modifiedTime": fitem.get("modifiedTime", ""),
            "parseStatus": parse_status,
            "parseMessage": f"解析 {len(dedup_rows)} 筆曲目" if dedup_rows else parse_msg,
            "itemCount": len(dedup_rows),
            "dedupedFrom": int(fitem.get("_deduped_from", 0)),
            "sheetCount": sheet_count,
        })

        for idx, r in enumerate(dedup_rows, 1):
            search_title = normalize_text(f"{r['catalogCode']} {r['title']}")
            search_composer = normalize_text(f"{r['composer']} {r['arranger']}")
            all_items.append({
                "id": f"{school_id}-{idx:04d}",
                "schoolId": school_id,
                "schoolName": name,
                "catalogCode": r["catalogCode"],
                "title": r["title"],
                "composer": r["composer"],
                "arranger": r["arranger"],
                "notes": r["notes"],
                "grade": r["grade"],
                "category": r["category"],
                "sourceUrl": src_url,
                "matchedCatalogIds": [],
                "searchTitle": search_title,
                "searchComposer": search_composer,
                "searchText": normalize_text(f"{name} {short_name} {r['catalogCode']} {r['title']} {r['composer']} {r['arranger']} {r['category']}"),
            })

    # Cross-match against data/catalog.json if present
    catalog_path = DATA_DIR / "catalog.json"
    if catalog_path.exists():
        catalog_payload = read_json(catalog_path, default={})
        cat_items = catalog_payload.get("items", [])
        if cat_items:
            _cross_match_catalog(all_items, cat_items)
            write_json(catalog_path, catalog_payload)
            matched_count = sum(1 for it in all_items if it["matchedCatalogIds"])
            print(f"[schools] Cross-matched {matched_count} school items against {len(cat_items)} catalog pieces.", flush=True)

    payload = {
        "version": APP_VERSION,
        "schemaVersion": SCHEMA_VERSION,
        "generatedAt": utc_now_iso(),
        "summary": {
            "totalSchools": len(schools_out),
            "parsedSchools": sum(1 for s in schools_out if s["parseStatus"] in ("ok", "partial") and s["itemCount"] > 0),
            "totalItems": len(all_items),
            "dedupedFilesCount": len(dedup_notes),
        },
        "dedupNotes": dedup_notes,
        "schools": schools_out,
        "items": all_items,
    }
    write_json(DATA_DIR / "schools.json", payload)

    # Update counts in meta.json if present
    meta_path = DATA_DIR / "meta.json"
    if meta_path.exists():
        meta = read_json(meta_path, default={})
        meta.setdefault("counts", {})["schools"] = len(schools_out)
        meta["counts"]["schoolItems"] = len(all_items)
        write_json(meta_path, meta)

    print(
        f"[schools] DONE: {len(schools_out)} schools ({payload['summary']['parsedSchools']} parsed), "
        f"{len(all_items)} items, {len(dedup_notes)} deduped.",
        flush=True,
    )
    return payload


def main() -> None:
    parser = argparse.ArgumentParser(description="Download, deduplicate, and parse all 14 partner school catalogs.")
    parser.add_argument("--no-download", action="store_true", help="Parse only already downloaded files.")
    parser.add_argument("--force-download", action="store_true", help="Re-download all files.")
    args = parser.parse_args()
    sync_schools(download=not args.no_download, force_download=args.force_download)


if __name__ == "__main__":
    main()
