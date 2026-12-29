"""Validation tests for CMU Wind Music Scout v11.0 sync pipeline & outputs."""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

import pytest

_ROOT = Path(__file__).resolve().parent.parent
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))

from sync.ai_aliases import lookup_aliases, load_alias_map
from sync.build_site import build_site
from sync.common import (
    CANONICAL_INSTRUMENTS,
    DATA_DIR,
    REPO_ROOT,
    classify_series_group,
    duplicate_group_key,
    is_icloud_placeholder,
    is_junk_file,
    is_score_file,
    normalize_instrument,
    normalize_text,
    parse_piece_folder_name,
)

# Secret pattern guard (must never appear hardcoded in sync/ or data/)
_SECRET_PATTERNS = [
    re.compile(r"AIza[0-9A-Za-z_\-]{30,}"),
    re.compile(r"GEMINI_API_KEY\s*=\s*['\"][A-Za-z0-9_\-]{10,}['\"]"),
    re.compile(r"sk-[0-9A-Za-z]{20,}"),
]


def _read(name: str) -> dict:
    p = DATA_DIR / name
    assert p.exists(), f"Missing {p}"
    return json.loads(p.read_text(encoding="utf-8"))


class TestNormalizationAndClassifiers:
    def test_nfkc_japanese_and_quotes(self):
        # Dakuten combining form vs precomposed form
        decomposed = "ハ\u3099ンド"  # バンド decomposed
        composed = "バンド"
        assert normalize_text(decomposed) == normalize_text(composed)
        assert normalize_text("Gulliver’s “Travels”") == normalize_text("Gulliver's \"Travels\"")
        assert normalize_text("Ａ０１　Ｂｅｙｏｎｄ") == "a01 beyond"

    def test_instrument_normalization(self):
        assert normalize_instrument("01-Flute") == "Flute"
        assert normalize_instrument("02-Oboe") == "Oboe"
        assert normalize_instrument("03-Clarinet") == "Clarinet"
        assert normalize_instrument("04-Sax") == "Sax"
        assert normalize_instrument("05-Basson") == "Bassoon"
        assert normalize_instrument("05-Bassoon") == "Bassoon"
        assert normalize_instrument("06-Horn") == "Horn"
        assert normalize_instrument("07-Trumpet") == "Trumpet"
        assert normalize_instrument("08-Trombone") == "Trombone"
        assert normalize_instrument("09-Euphonium") == "Euphonium"
        assert normalize_instrument("10-Bass") == "Bass"
        assert normalize_instrument("Percussion") == "Percussion"
        assert normalize_instrument("打擊") == "Percussion"

    def test_series_group_classification(self):
        assert classify_series_group("01-A") == "A–Z"
        assert classify_series_group("26-Z") == "A–Z"
        assert classify_series_group("27-NB系列") == "NB系列"
        assert classify_series_group("28-JP日文系列") == "JP日文"
        assert classify_series_group("29-JH久石讓系列") == "JH久石讓"
        assert classify_series_group("30-CH中文曲目") == "CH中文"
        assert classify_series_group("31-JG風情畫系列(日)") == "風情畫"
        assert classify_series_group("34-IC協奏曲系列") == "協奏曲"
        assert classify_series_group("36-PER打擊重奏") == "打擊/重奏"
        assert classify_series_group("37-EN重奏系列") == "打擊/重奏"

    def test_file_classifiers(self):
        assert is_junk_file(".DS_Store")
        assert is_junk_file("Thumbs.db")
        assert not is_junk_file("B03-總譜.pdf")

        assert is_icloud_placeholder(".Score.pdf.icloud")
        assert not is_icloud_placeholder("Score.pdf")

        assert is_score_file("B03-總譜.pdf")
        assert is_score_file("Full Score.pdf")
        assert not is_score_file(".總譜.pdf.icloud")
        assert not is_score_file("B03-譜況.txt")

    def test_folder_name_and_duplicate_key(self):
        code, title = parse_piece_folder_name("B03-Beyond The Horizon")
        assert code == "B03"
        assert title == "Beyond The Horizon"
        assert duplicate_group_key("B03-Beyond The Horizon") == duplicate_group_key("B04 Beyond the Horizon (copy)")

    def test_murdoch_alias_bidirectional(self):
        alias_map, _ = load_alias_map()
        zh_hits = lookup_aliases("マードックからの最後の手紙", alias_map)
        ja_hits = lookup_aliases("來自莫道克的最後一封信", alias_map)
        assert any("來自莫道克的最後一封信" in h for h in zh_hits)
        assert any("マードックからの最後の手紙" in h for h in ja_hits)


class TestSecurityAndReadonlyHygiene:
    def test_no_hardcoded_secrets(self):
        targets = list((REPO_ROOT / "sync").rglob("*.py"))
        for name in ("catalog.json", "schools.json", "audit.json", "meta.json", "aliases_cache.json"):
            p = DATA_DIR / name
            if p.exists():
                targets.append(p)
        for path in targets:
            text = path.read_text(encoding="utf-8", errors="replace")
            for pat in _SECRET_PATTERNS:
                assert not pat.search(text), f"Potential hardcoded secret in {path}"

    def test_no_gdrive_mutate_calls(self):
        for py in (REPO_ROOT / "sync").rglob("*.py"):
            text = py.read_text(encoding="utf-8")
            assert '"mutate"' not in text or "Refusing non-readonly" in text


class TestRealGeneratedDataSchema:
    def test_meta_schema(self):
        meta = _read("meta.json")
        for key in (
            "version",
            "schemaVersion",
            "generatedAt",
            "rootFolderId",
            "rootFolderUrl",
            "fullFileScanComplete",
            "scanProgressPercent",
            "counts",
            "scannedSeries",
        ):
            assert key in meta
        assert meta["counts"]["series"] == 35
        assert meta["counts"]["pieces"] > 100
        assert isinstance(meta["fullFileScanComplete"], bool)
        assert 0.0 <= meta["scanProgressPercent"] <= 100.0

    def test_catalog_schema_and_urls(self):
        catalog = _read("catalog.json")
        items = catalog["items"]
        assert len(items) > 100
        seen_ids = set()
        for it in items:
            assert it["id"] not in seen_ids
            seen_ids.add(it["id"])
            for field in (
                "id", "catalogCode", "seriesName", "seriesGroup", "title",
                "composer", "arranger", "aliases", "folderUrl", "scanStatus",
                "hasScore", "missingScore", "hasIcloud", "instruments",
                "scoreFiles", "partFiles", "partFolders", "conditionFiles",
                "icloudFiles", "schoolMatches", "searchTitle", "searchComposer", "searchText",
            ):
                assert field in it, f"Missing {field} in catalog item {it.get('id')}"
            assert it["folderUrl"].startswith("https://drive.google.com/drive/folders/")
            assert it["scanStatus"] in ("scanned", "shallow")
            if it["scanStatus"] == "shallow":
                assert it["missingScore"] is False
            for inst in it["instruments"]:
                assert inst in CANONICAL_INSTRUMENTS
            # No .DS_Store leaked
            for bucket in ("scoreFiles", "partFiles", "conditionFiles", "otherFiles"):
                for f in it[bucket]:
                    assert f["name"].lower() != ".ds_store"

    def test_schools_14_deduped_and_parsed(self):
        schools_data = _read("schools.json")
        assert schools_data["summary"]["totalSchools"] == 14
        assert len(schools_data["schools"]) == 14
        assert schools_data["summary"]["dedupedFilesCount"] >= 1
        assert len(schools_data["items"]) > 100
        parsed_count = sum(1 for s in schools_data["schools"] if s["itemCount"] > 0)
        assert parsed_count >= 12, f"Expected >=12 schools with parsed items, got {parsed_count}"
        for s in schools_data["schools"]:
            assert s["sourceUrl"].startswith("https://drive.google.com/file/d/")

    def test_audit_schema_and_consistency(self):
        audit = _read("audit.json")
        meta = _read("meta.json")
        catalog = _read("catalog.json")
        assert audit["scanCoverage"]["seriesTotal"] == 35
        assert audit["scanCoverage"]["seriesDepth1Complete"] is True
        assert len(audit["missingScore"]) == meta["counts"]["missingScore"]
        assert len(audit["icloudAnomalies"]) == meta["counts"]["icloudFiles"]
        assert len(audit["duplicates"]) == meta["counts"]["duplicateGroups"]

        # Verify every missingScore item is actually scanned & lacks score
        by_id = {it["id"]: it for it in catalog["items"]}
        for ms in audit["missingScore"]:
            ci = by_id[ms["catalogId"]]
            assert ci["scanStatus"] == "scanned"
            assert ci["hasScore"] is False

    def test_build_site_smoke(self, tmp_path: Path):
        fake_web = tmp_path / "web"
        fake_web.mkdir()
        (fake_web / "index.html").write_text("<!doctype html><html><body>ok</body></html>", encoding="utf-8")
        out_dir = tmp_path / "dist"
        res = build_site(output_dir=out_dir, web_dir=fake_web, data_dir=DATA_DIR)
        assert res["catalogItems"] > 100
        assert (out_dir / ".nojekyll").exists()
        assert (out_dir / "data" / "catalog.json").exists()
        assert (out_dir / "data" / "schools.json").exists()
        assert (out_dir / "data" / "audit.json").exists()
        assert (out_dir / "data" / "meta.json").exists()

    def test_fuzzy_search_engine_real_data(self):
        import json
        import shutil
        import subprocess

        node = shutil.which("node")
        if not node:
            pytest.skip("Node.js not available")

        script = r"""
const fs = require('fs');
const vm = require('vm');
const code = fs.readFileSync('web/js/search.js', 'utf8');
const sandbox = { window: {}, console, performance: { now: () => Date.now() } };
vm.runInNewContext(code, sandbox);
const S = sandbox.window.CMUSearch;

const catalog = JSON.parse(fs.readFileSync('data/catalog.json', 'utf8')).items;
const schools = JSON.parse(fs.readFileSync('data/schools.json', 'utf8')).items;
const catIdx = S.buildCatalogSearchIndex(catalog);
const schIdx = S.buildSchoolSearchIndex(schools);

const run = (q) => S.filterCatalog(catIdx, { query: q }).items.map(x => x.catalogCode);
const runSch = (q) => S.filterSchoolItems(schIdx, q, 'all').map(x => x.title);

const checks = {
  beyndHorizn: run('beynd horizn'),
  christmsFestval: run('christms festval'),
  mergedBeyond: run('beyondthehorizon'),
  hiraganaMurdoch: run('まーどっく'),
  skippedCjk1: run('莫道克最後一封信'),
  skippedCjk2: run('莫道克信'),
  typoComposer: S.filterCatalog(catIdx, { query: 'alfred red' }).items.map(x => x.composer),
  guardrailClarinet: run('Clarinet Concerto'),
  schoolTypo: runSch('el camno real'),
  batchFuzzy: S.matchBatchList('beynd horizn\nel camno real\n不存在XYZ999', catIdx, schIdx),
};
console.log(JSON.stringify(checks));
"""
        proc = subprocess.run(
            [node, "-e", script],
            cwd=str(REPO_ROOT),
            capture_output=True,
            text=True,
            encoding="utf-8",
            check=True,
        )
        res = json.loads(proc.stdout.strip())
        assert "B03" in res["beyndHorizn"] and "B04" in res["beyndHorizn"], res["beyndHorizn"]
        assert "A01" in res["christmsFestval"], res["christmsFestval"]
        assert "B03" in res["mergedBeyond"] and "B04" in res["mergedBeyond"], res["mergedBeyond"]
        assert "JP40" in res["hiraganaMurdoch"], res["hiraganaMurdoch"]
        assert "JP40" in res["skippedCjk1"], res["skippedCjk1"]
        assert "JP40" in res["skippedCjk2"], res["skippedCjk2"]
        assert any("Reed" in c for c in res["typoComposer"]), res["typoComposer"]
        assert res["guardrailClarinet"] == [], res["guardrailClarinet"]
        assert any("El Camino Real" in t for t in res["schoolTypo"]), res["schoolTypo"][:5]
        assert len(res["batchFuzzy"]["owned"]) == 1, res["batchFuzzy"]
        assert len(res["batchFuzzy"]["schoolBorrow"]) == 1, res["batchFuzzy"]
        assert len(res["batchFuzzy"]["missing"]) == 1, res["batchFuzzy"]
