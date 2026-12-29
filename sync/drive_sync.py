"""Resumable, strictly read-only Google Drive catalog crawler & builder.

Generates:
- data/catalog.json
- data/audit.json
- data/meta.json

Checkpoints are persisted to `migration_sources/v11_raw/drive_checkpoint.json`.
"""

from __future__ import annotations

import argparse
import re
from pathlib import Path
from typing import Any

from sync.ai_aliases import load_alias_map, lookup_aliases
from sync.common import (
    APP_VERSION,
    CANONICAL_INSTRUMENTS,
    CHECKPOINT_PATH,
    DATA_DIR,
    LEGACY_SNAPSHOT_PATH,
    MASTER_FILES,
    RAW_DIR,
    ROOT_FOLDER_ID,
    SCHEMA_VERSION,
    SCHOOL_FOLDER_ID,
    classify_series_group,
    drive_file_url,
    drive_folder_url,
    duplicate_group_key,
    is_condition_file,
    is_icloud_placeholder,
    is_junk_file,
    is_score_file,
    normalize_instrument,
    normalize_key,
    normalize_text,
    parse_piece_folder_name,
    read_json,
    run_gdrive_readonly,
    slugify,
    utc_now_iso,
    write_json,
)

EXCLUDED_ROOT_FOLDERS = {"各校譜單", "範本資料夾"}
PRIORITY_SERIES_PREFIXES = ("27-NB", "28-JP", "29-JH", "30-CH")


def _clean_str(val: Any) -> str:
    if val is None:
        return ""
    s = str(val).replace("\xa0", " ").replace("\r", " ").replace("\n", " ")
    return re.sub(r"\s+", " ", s).strip()


def _parse_series_sheet_map() -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
    """Load master metadata from 管樂藏譜1141113.xlsx and 中國醫譜單1141113.xlsx.

    Returns (by_code, by_title_key).
    """
    import openpyxl

    by_code: dict[str, dict[str, Any]] = {}
    by_title: dict[str, dict[str, Any]] = {}

    def register(rec: dict[str, Any]) -> None:
        code = normalize_key(rec.get("catalogCode", "")).upper()
        tkey = normalize_key(rec.get("title", ""))
        if code:
            existing = by_code.get(code)
            if existing:
                for k, v in rec.items():
                    if v and not existing.get(k):
                        existing[k] = v
            else:
                by_code[code] = dict(rec)
        if tkey and len(tkey) >= 2:
            existing = by_title.get(tkey)
            if existing:
                for k, v in rec.items():
                    if v and not existing.get(k):
                        existing[k] = v
            else:
                by_title[tkey] = dict(rec)

    # 1) 管樂藏譜1141113.xlsx (primary authoritative metadata)
    master_path = RAW_DIR / MASTER_FILES["master_catalog"]["name"]
    if master_path.exists():
        wb = openpyxl.load_workbook(master_path, read_only=True, data_only=True)
        try:
            for sname in wb.sheetnames:
                ws = wb[sname]
                for row in ws.iter_rows(min_row=2, values_only=True):
                    if not row or len(row) < 2:
                        continue
                    code = _clean_str(row[0]).upper()
                    title = _clean_str(row[1])
                    if not title or title in ("曲名", "名稱"):
                        continue
                    composer = _clean_str(row[2]) if len(row) > 2 else ""
                    arranger = _clean_str(row[3]) if len(row) > 3 else ""
                    grade = _clean_str(row[4]) if len(row) > 4 else ""
                    status = _clean_str(row[5]) if len(row) > 5 else ""
                    origin = _clean_str(row[6]) if len(row) > 6 else ""
                    if sname.startswith("37-EN") and len(row) > 8:
                        cat = _clean_str(row[7])
                        note = _clean_str(row[8])
                        notes = " | ".join(p for p in (status, origin, cat, note) if p)
                    else:
                        note = _clean_str(row[7]) if len(row) > 7 else ""
                        notes = " | ".join(p for p in (status, origin, note) if p)
                    register({
                        "catalogCode": code,
                        "sheetName": sname,
                        "title": title,
                        "composer": composer,
                        "arranger": arranger,
                        "grade": grade,
                        "notes": notes,
                        "sourceSheet": MASTER_FILES["master_catalog"]["name"],
                    })
        finally:
            wb.close()

    # 2) 中國醫譜單1141113.xlsx (secondary enrichment)
    cmu_path = RAW_DIR / MASTER_FILES["cmu_list"]["name"]
    if cmu_path.exists():
        wb = openpyxl.load_workbook(cmu_path, read_only=True, data_only=True)
        try:
            for sname in wb.sheetnames:
                ws = wb[sname]
                for row in ws.iter_rows(min_row=2, values_only=True):
                    if not row or not row[0]:
                        continue
                    title = _clean_str(row[0])
                    if not title or title in ("曲名", "名稱"):
                        continue
                    composer = _clean_str(row[1]) if len(row) > 1 else ""
                    arranger = _clean_str(row[2]) if len(row) > 2 else ""
                    note = _clean_str(row[3]) if len(row) > 3 else ""
                    register({
                        "catalogCode": "",
                        "sheetName": sname,
                        "title": title,
                        "composer": composer,
                        "arranger": arranger,
                        "grade": "",
                        "notes": note,
                        "sourceSheet": MASTER_FILES["cmu_list"]["name"],
                    })
        finally:
            wb.close()

    return by_code, by_title


def _parse_exchange_log() -> dict[str, Any]:
    """Parse 換譜記錄1140916.xlsx into a compact summary for audit.json."""
    path = RAW_DIR / MASTER_FILES["exchange_log"]["name"]
    url = drive_file_url(MASTER_FILES["exchange_log"]["id"])
    if not path.exists():
        return {"sourceFile": MASTER_FILES["exchange_log"]["name"], "sourceUrl": url, "totalRecords": 0, "recentRecords": []}
    import openpyxl

    records: list[dict[str, str]] = []
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    try:
        ws = wb[wb.sheetnames[0]]
        for row in ws.iter_rows(min_row=2, values_only=True):
            if not row or not any(row):
                continue
            school = _clean_str(row[0]) if len(row) > 0 else ""
            piece_out = _clean_str(row[1]) if len(row) > 1 else ""
            date_out = _clean_str(row[2])[:10] if len(row) > 2 else ""
            piece_in = _clean_str(row[3]) if len(row) > 3 else ""
            date_in = _clean_str(row[4])[:10] if len(row) > 4 else ""
            notes = _clean_str(row[5]) if len(row) > 5 else ""
            if piece_out:
                records.append({"date": date_out, "school": school, "piece": piece_out, "direction": "借出", "notes": notes})
            if piece_in:
                records.append({"date": date_in, "school": school, "piece": piece_in, "direction": "借入", "notes": notes})
    finally:
        wb.close()

    recent = sorted(records, key=lambda r: r.get("date", ""), reverse=True)[:30]
    return {
        "sourceFile": MASTER_FILES["exchange_log"]["name"],
        "sourceUrl": url,
        "totalRecords": len(records),
        "recentRecords": recent,
    }


def _load_or_init_checkpoint() -> dict[str, Any]:
    cp = read_json(CHECKPOINT_PATH)
    if isinstance(cp, dict) and cp.get("version") == "11.0":
        return cp
    cp = {
        "version": "11.0",
        "updatedAt": utc_now_iso(),
        "seriesFolders": {},      # series_id -> {id, name, modifiedTime, depth1Done, pieces: [piece_id...]}
        "pieces": {},             # piece_id -> {id, name, seriesId, seriesName, modifiedTime, depth2Done, children: [...]}
        "subfolders": {},         # subfolder_id -> {id, name, parentPieceId, children: [...]}
        "legacyMerged": False,
    }
    return cp


def _merge_legacy_snapshot(cp: dict[str, Any]) -> int:
    """Seed checkpoint from legacy 500-item sheet_music_drive_snapshot.json without overwriting newer scans."""
    if cp.get("legacyMerged") or not LEGACY_SNAPSHOT_PATH.exists():
        return 0
    snap = read_json(LEGACY_SNAPSHOT_PATH, default={})
    items = snap.get("items", [])
    if not items:
        return 0

    added = 0
    series_by_name: dict[str, str] = {}
    for sid, sdata in cp["seriesFolders"].items():
        series_by_name[sdata["name"]] = sid

    # First pass: collect top-level series
    for it in items:
        fp = it.get("folderPath", "")
        if fp == "管樂譜櫃" and it.get("mimeType") == "application/vnd.google-apps.folder":
            name = it.get("name", "")
            if name in EXCLUDED_ROOT_FOLDERS:
                continue
            sid = it["id"]
            if sid not in cp["seriesFolders"]:
                cp["seriesFolders"][sid] = {
                    "id": sid,
                    "name": name,
                    "modifiedTime": it.get("modifiedTime", ""),
                    "depth1Done": False,
                    "pieces": [],
                }
                added += 1
            series_by_name[name] = sid

    # Second pass: collect pieces (folderPath = 管樂譜櫃/<series>)
    piece_by_path: dict[str, str] = {}
    for it in items:
        fp = it.get("folderPath", "")
        parts = [p for p in fp.split("/") if p]
        if len(parts) == 2 and parts[0] == "管樂譜櫃" and it.get("mimeType") == "application/vnd.google-apps.folder":
            sname = parts[1]
            if sname in EXCLUDED_ROOT_FOLDERS:
                continue
            sid = series_by_name.get(sname, "")
            pid = it["id"]
            if pid not in cp["pieces"]:
                cp["pieces"][pid] = {
                    "id": pid,
                    "name": it.get("name", ""),
                    "seriesId": sid,
                    "seriesName": sname,
                    "modifiedTime": it.get("modifiedTime", ""),
                    "depth2Done": False,
                    "children": [],
                }
                added += 1
            piece_by_path[f"{fp}/{it.get('name', '')}"] = pid
            if sid and pid not in cp["seriesFolders"][sid]["pieces"]:
                cp["seriesFolders"][sid]["pieces"].append(pid)

    # Third pass: attach legacy children (only hint; do NOT mark depth2Done unless complete)
    for it in items:
        fp = it.get("folderPath", "")
        pid = piece_by_path.get(fp)
        if not pid:
            continue
        piece = cp["pieces"][pid]
        if not piece.get("depth2Done"):
            existing_ids = {c["id"] for c in piece["children"]}
            if it["id"] not in existing_ids:
                piece["children"].append({
                    "id": it["id"],
                    "name": it.get("name", ""),
                    "mimeType": it.get("mimeType", ""),
                    "size": it.get("size"),
                    "modifiedTime": it.get("modifiedTime", ""),
                })
                added += 1

    cp["legacyMerged"] = True
    cp["updatedAt"] = utc_now_iso()
    print(f"[drive_sync] Merged legacy snapshot ({len(items)} raw items -> {added} checkpoint entries).", flush=True)
    return added


def _save_checkpoint(cp: dict[str, Any]) -> None:
    cp["updatedAt"] = utc_now_iso()
    write_json(CHECKPOINT_PATH, cp, indent=1)


def _sync_depth1_series(cp: dict[str, Any], *, pace: float = 1.0, refresh: bool = False) -> None:
    root_ls_path = RAW_DIR / "root_ls.json"
    if not root_ls_path.exists():
        root_items = run_gdrive_readonly(["ls", ROOT_FOLDER_ID, "--max", "0", "--json"], pace_seconds=pace, expect_json=True)
        write_json(root_ls_path, root_items)
    else:
        root_items = read_json(root_ls_path, default=[])

    series_entries = [
        it for it in root_items
        if it.get("mimeType") == "application/vnd.google-apps.folder"
        and it.get("name", "") not in EXCLUDED_ROOT_FOLDERS
    ]
    series_entries.sort(key=lambda x: x.get("name", ""))
    print(f"[drive_sync] Depth-1 scanning {len(series_entries)} series folders...", flush=True)

    for idx, sitem in enumerate(series_entries, 1):
        sid = sitem["id"]
        sname = sitem["name"]
        entry = cp["seriesFolders"].setdefault(sid, {
            "id": sid,
            "name": sname,
            "modifiedTime": sitem.get("modifiedTime", ""),
            "depth1Done": False,
            "pieces": [],
        })
        entry["name"] = sname
        entry["modifiedTime"] = sitem.get("modifiedTime", "")

        if entry.get("depth1Done") and not refresh:
            continue

        children = run_gdrive_readonly(["ls", sid, "--max", "0", "--json"], pace_seconds=pace, expect_json=True)
        piece_ids: list[str] = []
        for ch in children:
            if ch.get("mimeType") != "application/vnd.google-apps.folder":
                continue
            cname = ch.get("name", "")
            if is_junk_file(cname):
                continue
            pid = ch["id"]
            piece_ids.append(pid)
            p = cp["pieces"].setdefault(pid, {
                "id": pid,
                "name": cname,
                "seriesId": sid,
                "seriesName": sname,
                "modifiedTime": ch.get("modifiedTime", ""),
                "depth2Done": False,
                "children": [],
            })
            p["name"] = cname
            p["seriesId"] = sid
            p["seriesName"] = sname
            p["modifiedTime"] = ch.get("modifiedTime", "")

        entry["pieces"] = piece_ids
        entry["depth1Done"] = True
        print(f"  [{idx:02d}/{len(series_entries)}] {sname}: {len(piece_ids)} piece folders", flush=True)
        _save_checkpoint(cp)


def _select_pieces_for_depth2(
    cp: dict[str, Any],
    *,
    series_filter: list[str] | None = None,
    max_depth2: int = 120,
    scan_all: bool = False,
) -> list[dict[str, Any]]:
    all_pieces = list(cp["pieces"].values())

    def priority_key(p: dict[str, Any]) -> tuple[int, str, str]:
        sname = p.get("seriesName", "")
        is_prio = 0 if any(sname.startswith(pref) for pref in PRIORITY_SERIES_PREFIXES) else 1
        return (is_prio, sname, p.get("name", ""))

    pending = [p for p in all_pieces if not p.get("depth2Done")]
    if series_filter:
        flt = [f.lower() for f in series_filter]
        pending = [p for p in pending if any(f in p.get("seriesName", "").lower() for f in flt)]
    pending.sort(key=priority_key)
    if scan_all or max_depth2 <= 0:
        return pending
    return pending[:max_depth2]


def _sync_depth2_and_subfolders(
    cp: dict[str, Any],
    *,
    pace: float = 0.9,
    series_filter: list[str] | None = None,
    max_depth2: int = 120,
    scan_all: bool = False,
    scan_subfolders: bool = False,
    max_subfolders: int = 150,
) -> None:
    targets = _select_pieces_for_depth2(cp, series_filter=series_filter, max_depth2=max_depth2, scan_all=scan_all)
    print(f"[drive_sync] Depth-2 scanning {len(targets)} pieces (pace={pace}s)...", flush=True)

    scanned_this_run = 0
    for idx, p in enumerate(targets, 1):
        pid = p["id"]
        try:
            children = run_gdrive_readonly(["ls", pid, "--max", "0", "--json"], pace_seconds=pace, expect_json=True)
            p["children"] = [
                {
                    "id": c["id"],
                    "name": c.get("name", ""),
                    "mimeType": c.get("mimeType", ""),
                    "size": int(c["size"]) if str(c.get("size", "")).isdigit() else None,
                    "modifiedTime": c.get("modifiedTime", ""),
                }
                for c in children
                if not is_junk_file(c.get("name", ""))
            ]
            p["depth2Done"] = True
            scanned_this_run += 1
            if idx % 10 == 0 or idx == len(targets):
                print(f"  depth-2 [{idx}/{len(targets)}] {p['seriesName']} / {p['name']} ({len(p['children'])} items)", flush=True)
                _save_checkpoint(cp)
        except Exception as exc:
            print(f"  [WARN] depth-2 failed for {p['seriesName']}/{p['name']} ({pid}): {exc}", flush=True)
            _save_checkpoint(cp)
            # Abort cleanly on repeated quota exhaustion? Let caller keep partial progress.
            if "exhausted retries" in str(exc):
                break

    if scan_subfolders and max_subfolders > 0:
        sub_targets: list[tuple[dict[str, Any], dict[str, Any]]] = []
        for p in cp["pieces"].values():
            if not p.get("depth2Done"):
                continue
            for c in p.get("children", []):
                if c.get("mimeType") == "application/vnd.google-apps.folder":
                    if c["id"] not in cp["subfolders"]:
                        sub_targets.append((p, c))
        # Prioritize JP/JH/NB/CH subfolders first
        sub_targets.sort(key=lambda pair: (0 if any(pair[0].get("seriesName", "").startswith(pf) for pf in PRIORITY_SERIES_PREFIXES) else 1, pair[0].get("seriesName", "")))
        sub_targets = sub_targets[:max_subfolders]
        if sub_targets:
            print(f"[drive_sync] Depth-3 scanning {len(sub_targets)} instrument subfolders...", flush=True)
        for idx, (p, c) in enumerate(sub_targets, 1):
            sid = c["id"]
            try:
                sub_children = run_gdrive_readonly(["ls", sid, "--max", "0", "--json"], pace_seconds=pace, expect_json=True)
                cp["subfolders"][sid] = {
                    "id": sid,
                    "name": c.get("name", ""),
                    "parentPieceId": p["id"],
                    "children": [
                        {
                            "id": sc["id"],
                            "name": sc.get("name", ""),
                            "mimeType": sc.get("mimeType", ""),
                            "size": int(sc["size"]) if str(sc.get("size", "")).isdigit() else None,
                            "modifiedTime": sc.get("modifiedTime", ""),
                        }
                        for sc in sub_children
                        if not is_junk_file(sc.get("name", ""))
                    ],
                }
                if idx % 15 == 0 or idx == len(sub_targets):
                    print(f"  depth-3 [{idx}/{len(sub_targets)}] {p['name']} / {c['name']}", flush=True)
                    _save_checkpoint(cp)
            except Exception as exc:
                print(f"  [WARN] depth-3 failed for {c['name']} ({sid}): {exc}", flush=True)
                if "exhausted retries" in str(exc):
                    break

    _save_checkpoint(cp)
    print(f"[drive_sync] Depth-2 run completed: +{scanned_this_run} pieces newly scanned.", flush=True)


def build_outputs_from_checkpoint(cp: dict[str, Any]) -> dict[str, Any]:
    by_code, by_title = _parse_series_sheet_map()
    alias_map, ai_mode = load_alias_map()
    exchange_summary = _parse_exchange_log()

    # Preserve existing schoolMatches if schools.json already exists
    existing_school_matches: dict[str, list[dict[str, Any]]] = {}
    schools_path = DATA_DIR / "schools.json"
    schools_payload = read_json(schools_path, default={})
    old_catalog = read_json(DATA_DIR / "catalog.json", default={})
    for old_it in old_catalog.get("items", []):
        if old_it.get("schoolMatches"):
            existing_school_matches[old_it["id"]] = old_it["schoolMatches"]

    catalog_items: list[dict[str, Any]] = []
    icloud_anomalies: list[dict[str, Any]] = []

    sorted_pieces = sorted(
        cp["pieces"].values(),
        key=lambda p: (p.get("seriesName", ""), p.get("name", "")),
    )

    for p in sorted_pieces:
        pid = p["id"]
        folder_name = p.get("name", "")
        series_name = p.get("seriesName", "")
        series_group = classify_series_group(series_name)
        code, parsed_title = parse_piece_folder_name(folder_name)

        # Match master catalog metadata
        meta_row = None
        if code:
            meta_row = by_code.get(normalize_key(code).upper())
        if not meta_row:
            meta_row = by_title.get(normalize_key(parsed_title))
        if not meta_row and folder_name != parsed_title:
            meta_row = by_title.get(normalize_key(folder_name))

        title = parsed_title or (meta_row["title"] if meta_row else folder_name)
        if not code and meta_row and meta_row.get("catalogCode"):
            code = meta_row["catalogCode"]
        composer = meta_row.get("composer", "") if meta_row else ""
        arranger = meta_row.get("arranger", "") if meta_row else ""
        grade = meta_row.get("grade", "") if meta_row else ""
        notes = meta_row.get("notes", "") if meta_row else ""
        source_sheet = meta_row.get("sourceSheet", "") if meta_row else ""

        # Classify children
        score_files: list[dict[str, Any]] = []
        part_files: list[dict[str, Any]] = []
        part_folders: list[dict[str, Any]] = []
        condition_files: list[dict[str, Any]] = []
        icloud_files: list[dict[str, Any]] = []
        other_files: list[dict[str, Any]] = []
        instruments_set: set[str] = set()

        for c in p.get("children", []):
            cname = c.get("name", "")
            cid = c["id"]
            cmime = c.get("mimeType", "")
            csize = c.get("size")
            cmod = c.get("modifiedTime", "")

            if is_junk_file(cname):
                continue

            if cmime == "application/vnd.google-apps.folder":
                inst = normalize_instrument(cname)
                if inst:
                    instruments_set.add(inst)
                sub = cp.get("subfolders", {}).get(cid)
                sub_children = sub.get("children", []) if sub else []
                sub_has_icloud = False
                for sc in sub_children:
                    scname = sc.get("name", "")
                    if is_junk_file(scname):
                        continue
                    if is_icloud_placeholder(scname):
                        sub_has_icloud = True
                        icloud_files.append({
                            "id": sc["id"],
                            "name": scname,
                            "url": drive_file_url(sc["id"]),
                            "parentName": cname,
                            "parentUrl": drive_folder_url(cid),
                        })
                    elif is_score_file(scname, sc.get("mimeType", "")):
                        score_files.append({
                            "id": sc["id"],
                            "name": scname,
                            "url": drive_file_url(sc["id"]),
                            "mimeType": sc.get("mimeType", ""),
                            "size": sc.get("size"),
                            "modifiedTime": sc.get("modifiedTime", ""),
                            "isIcloud": False,
                        })
                    else:
                        sc_inst = normalize_instrument(scname) or inst
                        if sc_inst:
                            instruments_set.add(sc_inst)
                        part_files.append({
                            "id": sc["id"],
                            "name": scname,
                            "url": drive_file_url(sc["id"]),
                            "mimeType": sc.get("mimeType", ""),
                            "size": sc.get("size"),
                            "modifiedTime": sc.get("modifiedTime", ""),
                            "isIcloud": False,
                            "instrument": sc_inst or "",
                        })
                part_folders.append({
                    "id": cid,
                    "name": cname,
                    "instrument": inst or "",
                    "url": drive_folder_url(cid),
                    "fileCount": len(sub_children) if sub is not None else None,
                    "hasIcloud": sub_has_icloud,
                })
                continue

            if is_icloud_placeholder(cname):
                icloud_files.append({
                    "id": cid,
                    "name": cname,
                    "url": drive_file_url(cid),
                    "parentName": folder_name,
                    "parentUrl": drive_folder_url(pid),
                })
                continue

            file_entry = {
                "id": cid,
                "name": cname,
                "url": drive_file_url(cid),
                "mimeType": cmime,
                "size": csize,
                "modifiedTime": cmod,
                "isIcloud": False,
            }
            if is_score_file(cname, cmime):
                score_files.append(file_entry)
            elif is_condition_file(cname):
                condition_files.append(file_entry)
            else:
                inst = normalize_instrument(cname)
                if inst or "分譜" in cname or cmime == "application/pdf":
                    if inst:
                        instruments_set.add(inst)
                    part_entry = dict(file_entry)
                    part_entry["instrument"] = inst or ""
                    part_files.append(part_entry)
                else:
                    other_files.append(file_entry)

        scan_status = "scanned" if p.get("depth2Done") else "shallow"
        has_score = len(score_files) > 0
        missing_score = scan_status == "scanned" and not has_score
        has_icloud = len(icloud_files) > 0

        for ic in icloud_files:
            icloud_anomalies.append({
                "catalogId": pid,
                "catalogCode": code,
                "seriesName": series_name,
                "title": title,
                "fileName": ic["name"],
                "parentName": ic["parentName"],
                "fileId": ic["id"],
                "folderUrl": drive_folder_url(pid),
                "url": ic["url"],
            })

        # Multilingual aliases
        alias_seed = f"{title} {folder_name} {meta_row['title'] if meta_row else ''}"
        aliases = lookup_aliases(alias_seed, alias_map)
        if meta_row and normalize_key(meta_row["title"]) != normalize_key(title):
            if meta_row["title"] not in aliases:
                aliases.insert(0, meta_row["title"])

        instruments_sorted = [i for i in CANONICAL_INSTRUMENTS if i in instruments_set]

        search_title = normalize_text(" ".join([code, title, folder_name, *aliases]))
        search_composer = normalize_text(" ".join([composer, arranger]))
        search_text = normalize_text(" ".join([code, series_name, title, composer, arranger, *aliases]))

        catalog_items.append({
            "id": pid,
            "catalogCode": code,
            "seriesCode": series_name.split("-")[0] if "-" in series_name else series_name,
            "seriesName": series_name,
            "seriesGroup": series_group,
            "title": title,
            "originalFolderName": folder_name,
            "composer": composer,
            "arranger": arranger,
            "aliases": aliases,
            "notes": notes,
            "grade": grade,
            "duration": "",
            "publisher": "",
            "sourceSheet": source_sheet,
            "folderUrl": drive_folder_url(pid),
            "folderPath": f"管樂譜櫃/{series_name}/{folder_name}",
            "modifiedTime": p.get("modifiedTime", ""),
            "scanStatus": scan_status,
            "hasScore": has_score,
            "missingScore": missing_score,
            "hasIcloud": has_icloud,
            "icloudCount": len(icloud_files),
            "scoreCount": len(score_files),
            "partFileCount": len(part_files),
            "partFolderCount": len(part_folders),
            "instruments": instruments_sorted,
            "scoreFiles": score_files,
            "partFiles": part_files,
            "partFolders": part_folders,
            "conditionFiles": condition_files,
            "icloudFiles": icloud_files,
            "otherFiles": other_files,
            "duplicateGroupId": None,
            "schoolMatches": existing_school_matches.get(pid, []),
            "searchTitle": search_title,
            "searchComposer": search_composer,
            "searchText": search_text,
        })

    # Detect duplicate piece folders (e.g. B03 / B04 Beyond The Horizon)
    dup_buckets: dict[str, list[dict[str, Any]]] = {}
    for it in catalog_items:
        dk = duplicate_group_key(it["title"])
        if len(dk) >= 4:
            dup_buckets.setdefault(dk, []).append(it)

    duplicates_out: list[dict[str, Any]] = []
    for dk, grp in sorted(dup_buckets.items()):
        if len(grp) < 2:
            continue
        gid = f"dup-{slugify(grp[0]['title'], fallback=dk[:20])}"
        for it in grp:
            it["duplicateGroupId"] = gid
        duplicates_out.append({
            "groupId": gid,
            "normalizedKey": dk,
            "displayTitle": grp[0]["title"],
            "reason": "正規化曲名相同（不同曲號/資料夾）",
            "items": [
                {
                    "catalogId": it["id"],
                    "catalogCode": it["catalogCode"],
                    "seriesName": it["seriesName"],
                    "title": it["title"],
                    "composer": it["composer"],
                    "folderUrl": it["folderUrl"],
                    "hasScore": it["hasScore"],
                    "scanStatus": it["scanStatus"],
                }
                for it in grp
            ],
        })

    # Missing score audit list (only scanned pieces)
    missing_score_out = [
        {
            "catalogId": it["id"],
            "catalogCode": it["catalogCode"],
            "seriesName": it["seriesName"],
            "title": it["title"],
            "composer": it["composer"],
            "folderUrl": it["folderUrl"],
            "scanStatus": it["scanStatus"],
            "partFileCount": it["partFileCount"],
            "partFolderCount": it["partFolderCount"],
            "hasIcloud": it["hasIcloud"],
            "reason": (
                "資料夾內僅發現 .icloud 佔位檔，無法確認總譜"
                if it["hasIcloud"] and it["partFileCount"] == 0 and it["partFolderCount"] == 0
                else "已完成深度掃描，未找到含總譜/Score 關鍵字之 PDF"
            ),
        }
        for it in catalog_items
        if it["missingScore"]
    ]

    # Per-series scan coverage
    series_summary: list[dict[str, Any]] = []
    remaining_series: list[str] = []
    all_depth1_complete = True
    for sdata in sorted(cp["seriesFolders"].values(), key=lambda x: x["name"]):
        pids = sdata.get("pieces", [])
        scanned_cnt = sum(1 for pid in pids if cp["pieces"].get(pid, {}).get("depth2Done"))
        d1 = bool(sdata.get("depth1Done"))
        d2 = d1 and (len(pids) == 0 or scanned_cnt == len(pids))
        if not d1:
            all_depth1_complete = False
        if not d2:
            remaining_series.append(sdata["name"])
        series_summary.append({
            "seriesCode": sdata["name"],
            "seriesName": sdata["name"],
            "id": sdata["id"],
            "depth1Complete": d1,
            "depth2Complete": d2,
            "pieceCount": len(pids),
            "scannedCount": scanned_cnt,
            "lastUpdated": cp.get("updatedAt", utc_now_iso()),
        })

    pieces_total = len(catalog_items)
    pieces_scanned = sum(1 for it in catalog_items if it["scanStatus"] == "scanned")
    pieces_shallow = pieces_total - pieces_scanned
    full_complete = all_depth1_complete and pieces_total > 0 and pieces_scanned == pieces_total
    progress_pct = round((pieces_scanned / pieces_total) * 100, 1) if pieces_total else 0.0

    now = utc_now_iso()

    catalog_payload = {
        "version": APP_VERSION,
        "schemaVersion": SCHEMA_VERSION,
        "generatedAt": now,
        "items": catalog_items,
    }
    audit_payload = {
        "version": APP_VERSION,
        "schemaVersion": SCHEMA_VERSION,
        "generatedAt": now,
        "scanCoverage": {
            "seriesTotal": len(series_summary),
            "seriesDepth1Complete": all_depth1_complete,
            "piecesTotal": pieces_total,
            "piecesDepth2Scanned": pieces_scanned,
            "piecesShallow": pieces_shallow,
            "remainingSeries": remaining_series,
        },
        "missingScore": missing_score_out,
        "icloudAnomalies": icloud_anomalies,
        "duplicates": duplicates_out,
        "exchangeLogSummary": exchange_summary,
    }
    meta_payload = {
        "version": APP_VERSION,
        "schemaVersion": SCHEMA_VERSION,
        "generatedAt": now,
        "rootFolderId": ROOT_FOLDER_ID,
        "rootFolderUrl": drive_folder_url(ROOT_FOLDER_ID),
        "schoolFolderId": SCHOOL_FOLDER_ID,
        "schoolFolderUrl": drive_folder_url(SCHOOL_FOLDER_ID),
        "fullFileScanComplete": full_complete,
        "scanProgressPercent": progress_pct,
        "aiAliasMode": ai_mode,
        "counts": {
            "series": len(series_summary),
            "pieces": pieces_total,
            "piecesScanned": pieces_scanned,
            "piecesShallow": pieces_shallow,
            "withScore": sum(1 for it in catalog_items if it["hasScore"]),
            "missingScore": len(missing_score_out),
            "withIcloud": sum(1 for it in catalog_items if it["hasIcloud"]),
            "icloudFiles": len(icloud_anomalies),
            "duplicateGroups": len(duplicates_out),
            "schools": schools_payload.get("summary", {}).get("totalSchools", 0),
            "schoolItems": schools_payload.get("summary", {}).get("totalItems", 0),
            "aliasEntries": len(alias_map),
        },
        "sources": [
            {
                "name": info["name"],
                "id": info["id"],
                "url": drive_file_url(info["id"]),
                "role": info["role"],
            }
            for info in MASTER_FILES.values()
        ],
        "scannedSeries": series_summary,
    }

    write_json(DATA_DIR / "catalog.json", catalog_payload)
    write_json(DATA_DIR / "audit.json", audit_payload)
    write_json(DATA_DIR / "meta.json", meta_payload)

    print(
        f"[drive_sync] Built data/*.json: series={len(series_summary)} (d1={all_depth1_complete}), "
        f"pieces={pieces_total} (scanned={pieces_scanned}/{progress_pct}%), "
        f"withScore={meta_payload['counts']['withScore']}, missingScore={len(missing_score_out)}, "
        f"icloudFiles={len(icloud_anomalies)}, dupGroups={len(duplicates_out)}",
        flush=True,
    )
    return meta_payload


def main() -> None:
    parser = argparse.ArgumentParser(description="Resumable read-only Google Drive sync for CMU Wind Music Scout v11.0")
    parser.add_argument("--skip-depth1", action="store_true", help="Skip depth-1 series scanning.")
    parser.add_argument("--skip-depth2", action="store_true", help="Skip depth-2 piece scanning (build JSON only).")
    parser.add_argument("--refresh-depth1", action="store_true", help="Force re-scan depth-1 series folders.")
    parser.add_argument("--series", nargs="*", help="Filter depth-2 scan to series matching substrings.")
    parser.add_argument("--max-depth2", type=int, default=120, help="Max pieces to scan at depth-2 this run (0 = all).")
    parser.add_argument("--all", action="store_true", help="Scan all remaining pieces at depth-2.")
    parser.add_argument("--scan-subfolders", action="store_true", help="Also scan depth-3 instrument subfolders.")
    parser.add_argument("--max-subfolders", type=int, default=150, help="Max depth-3 subfolders to scan this run.")
    parser.add_argument("--pace", type=float, default=1.0, help="Seconds between Drive API calls.")
    args = parser.parse_args()

    cp = _load_or_init_checkpoint()
    _merge_legacy_snapshot(cp)
    _save_checkpoint(cp)

    if not args.skip_depth1:
        _sync_depth1_series(cp, pace=args.pace, refresh=args.refresh_depth1)
    if not args.skip_depth2:
        _sync_depth2_and_subfolders(
            cp,
            pace=args.pace,
            series_filter=args.series,
            max_depth2=args.max_depth2,
            scan_all=args.all,
            scan_subfolders=args.scan_subfolders,
            max_subfolders=args.max_subfolders,
        )
    build_outputs_from_checkpoint(cp)


if __name__ == "__main__":
    main()
