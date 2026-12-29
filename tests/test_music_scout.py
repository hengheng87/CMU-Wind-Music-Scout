"""Comprehensive pytest suite executing real GAS v10.0 .gs logic in Node.js plus static checks."""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import verify_logic as vl  # noqa: E402


SAMPLE_LIBRARY = [
    {"fileName": "Idol - Clarinet 3.pdf", "url": "https://drive.google.com/file/d/jp51cl3/view", "folderName": "[JP51-アイドル]", "relativePath": "管樂譜櫃 / JPOP / [JP51-アイドル]", "folderId": "f-jp51"},
    {"fileName": "Idol - Flute 1.pdf", "url": "https://drive.google.com/file/d/jp51fl1/view", "folderName": "[JP51-アイドル]", "relativePath": "管樂譜櫃 / JPOP / [JP51-アイドル]", "folderId": "f-jp51"},
    {"fileName": "Score.pdf", "url": "https://drive.google.com/file/d/jp51score/view", "folderName": "[JP51-アイドル]", "relativePath": "管樂譜櫃 / JPOP / [JP51-アイドル]", "folderId": "f-jp51"},
    {"fileName": "Idol - Clarinet 10.pdf", "url": "https://drive.google.com/file/d/jp51cl10/view", "folderName": "[JP51-アイドル]", "relativePath": "管樂譜櫃 / JPOP / [JP51-アイドル]", "folderId": "f-jp51"},
    {"fileName": "Idol - Clarinet 2.pdf", "url": "https://drive.google.com/file/d/jp51cl2/view", "folderName": "[JP51-アイドル]", "relativePath": "管樂譜櫃 / JPOP / [JP51-アイドル]", "folderId": "f-jp51"},
    {"fileName": "First Suite in Eb - Score.pdf", "url": "https://drive.google.com/file/d/a01score/view", "folderName": "[A01] First Suite in Eb", "relativePath": "管樂譜櫃 / 01-A / [A01] First Suite in Eb", "folderId": "f-a01"},
    {"fileName": "First Suite in Eb - Clarinet 1.pdf", "url": "https://drive.google.com/file/d/a01cl1/view", "folderName": "[A01] First Suite in Eb", "relativePath": "管樂譜櫃 / 01-A / [A01] First Suite in Eb", "folderId": "f-a01"},
    {"fileName": "Second Suite in F - Score.pdf", "url": "https://drive.google.com/file/d/s02score/view", "folderName": "[S02] Second Suite in F (Holst)", "relativePath": "管樂譜櫃 / 19-S / [S02] Second Suite in F (Holst)", "folderId": "f-s02"},
    {"fileName": "來自莫道克的最後一封信-總譜.pdf", "url": "https://drive.google.com/file/d/m08score/view", "folderName": "M08-來自莫道克的最後一封信", "relativePath": "管樂譜櫃 / 13-M / M08-來自莫道克的最後一封信", "folderId": "f-m08"},
    {"fileName": "來自莫道克的最後一封信-分譜.pdf", "url": "https://drive.google.com/file/d/m08parts/view", "folderName": "M08-來自莫道克的最後一封信", "relativePath": "管樂譜櫃 / 13-M / M08-來自莫道克的最後一封信", "folderId": "f-m08"},
    {"fileName": "來自莫道克的最後一封信-譜況.txt", "url": "https://drive.google.com/file/d/m08note/view", "folderName": "M08-來自莫道克的最後一封信", "relativePath": "管樂譜櫃 / 13-M / M08-來自莫道克的最後一封信", "folderId": "f-m08"},
    {"fileName": "Clarinet.pdf", "url": "https://drive.google.com/file/d/misccl/view", "folderName": "B99-Other Tune", "relativePath": "管樂譜櫃 / 02-B / B99-Other Tune", "folderId": "f-b99"},
    {"fileName": ".DS_Store", "url": "https://drive.google.com/file/d/ds/view", "folderName": "M08-來自莫道克的最後一封信", "relativePath": "管樂譜櫃 / 13-M / M08-來自莫道克的最後一封信", "folderId": "f-m08"},
    {"fileName": ".Fake Song-總譜.pdf.icloud", "url": "https://drive.google.com/file/d/ic/view", "folderName": "F01-Fake Song", "relativePath": "管樂譜櫃 / 06-F / F01-Fake Song", "folderId": "f-f01"},
    {"fileName": "Beyond the Horizon-總譜.pdf", "url": "https://drive.google.com/file/d/b03s/view", "folderName": "B03-Beyond The Horizon", "relativePath": "管樂譜櫃 / 02-B / B03-Beyond The Horizon", "folderId": "f-b03"},
    {"fileName": "Beyond The Horizon-總譜.pdf", "url": "https://drive.google.com/file/d/b04s/view", "folderName": "B04-Beyond The Horizon", "relativePath": "管樂譜櫃 / 02-B / B04-Beyond The Horizon", "folderId": "f-b04"},
    {"fileName": "Part1.pdf", "url": "https://drive.google.com/file/d/p1/view", "folderName": "05-Basson", "relativePath": "管樂譜櫃 / 03-C / C09-Cool Piece / 05-Basson", "folderId": "f-c09-bsn"},
    {"fileName": "Cool Piece-總譜.pdf", "url": "https://drive.google.com/file/d/c09s/view", "folderName": "C09-Cool Piece", "relativePath": "管樂譜櫃 / 03-C / C09-Cool Piece", "folderId": "f-c09"},
]

SAMPLE_SCHOOLS = [
    {
        "schoolName": "示範大學管樂團 [2025]",
        "tabName": "2025",
        "content": "El Camino Real | Alfred Reed | 全套\nRadetzky March | Johann Strauss | 總譜+分譜",
        "url": "https://docs.google.com/spreadsheets/d/school1/edit",
    },
    {
        "schoolName": "測試大學管樂社",
        "tabName": "歷年曲目",
        "content": "マードックからの最後の手紙 | 樽屋雅徳 | 缺Tuba",
        "url": "https://docs.google.com/spreadsheets/d/school2/edit",
    },
]


def test_zero_plaintext_secrets():
    assert vl.scan_secrets(ROOT) == []


def test_manifest_and_syntax():
    assert vl.validate_appsscript_manifest() == []
    assert vl.check_gs_syntax_with_node() == []


def test_folder_code_parsing_all_formats():
    js = """
return {
  bracketSpace: vm.runInContext('parsePieceFolderMeta_("[A01] First Suite in Eb")', ctx),
  bracketHyphen: vm.runInContext('parsePieceFolderMeta_("[JP51-アイドル]")', ctx),
  plainHyphen: vm.runInContext('parsePieceFolderMeta_("B03-Beyond The Horizon")', ctx),
  fullwidth: vm.runInContext('parsePieceFolderMeta_("［Ａ０２］Test Piece")', ctx),
};
"""
    res = vl.run_gs_eval_script(js)
    assert res["bracketSpace"]["catalogCode"] == "A01"
    assert res["bracketHyphen"]["catalogCode"] == "JP51"
    assert res["bracketHyphen"]["cleanTitle"] == "アイドル"
    assert res["plainHyphen"]["catalogCode"] == "B03"
    assert res["fullwidth"]["catalogCode"] == "A02"


def test_japanese_nfkc_dakuten_and_pin_score_first():
    # NFD decomposed "アイト\u3099ル" MUST match NFC "[JP51-アイドル]"
    decomposed_idol = "アイト\u3099ル"
    js = f"""
const res = vm.runInContext('searchForWeb(' + JSON.stringify({json.dumps(decomposed_idol)}) + ', ' + JSON.stringify({json.dumps({"useAI": True, "includeSchools": False, "libraryRows": SAMPLE_LIBRARY, "schoolRows": SAMPLE_SCHOOLS})}) + ')', ctx);
return res;
"""
    res = vl.run_gs_eval_script(js)
    assert res["status"] == "found"
    assert len(res["pieces"]) == 1
    p = res["pieces"][0]
    assert p["catalogCode"] == "JP51"
    assert p["hasScore"] is True
    # Score.pdf pinned first, ALL 5 files preserved with independent URLs!
    assert p["files"][0]["name"] == "Score.pdf"
    assert p["files"][0]["isScore"] is True
    assert len(p["files"]) == 5
    assert len({f["url"] for f in p["files"]}) == 5
    # Natural sort puts Clarinet 2 before Clarinet 10
    names = [f["name"] for f in p["files"]]
    assert names.index("Idol - Clarinet 2.pdf") < names.index("Idol - Clarinet 10.pdf")


def test_murdoch_japanese_to_chinese_alias_and_note_last():
    # NFD decomposed マート\u3099ックからの最後の手紙
    decomposed_murdoch = "マート\u3099ックからの最後の手紙"
    js = f"""
const res = vm.runInContext('searchForWeb(' + JSON.stringify({json.dumps(decomposed_murdoch)}) + ', ' + JSON.stringify({json.dumps({"useAI": True, "includeSchools": True, "libraryRows": SAMPLE_LIBRARY, "schoolRows": SAMPLE_SCHOOLS})}) + ')', ctx);
return res;
"""
    res = vl.run_gs_eval_script(js)
    assert res["status"] == "found"
    assert res["aiSource"] == "fallback"  # no API key gracefully falls back to local dictionary
    assert res["pieces"][0]["catalogCode"] == "M08"
    files = res["pieces"][0]["files"]
    assert files[0]["name"] == "來自莫道克的最後一封信-總譜.pdf"
    assert files[0]["isScore"] is True
    assert files[-1]["name"] == "來自莫道克的最後一封信-譜況.txt"
    assert ".DS_Store" not in [f["name"] for f in files]
    # includeSchools=True also returns school match
    assert len(res["schoolMatches"]) == 1


def test_no_instrument_mismatch_clarinet_concerto():
    js = f"""
return vm.runInContext('searchForWeb("clarinet concerto", ' + JSON.stringify({json.dumps({"useAI": False, "includeSchools": False, "libraryRows": SAMPLE_LIBRARY, "schoolRows": SAMPLE_SCHOOLS})}) + ')', ctx);
"""
    res = vl.run_gs_eval_script(js)
    assert res["status"] == "not_found"
    assert res["pieces"] == []


def test_no_same_composer_mismatch_and_sanitizer():
    js = f"""
const sanitized = vm.runInContext('sanitizeAliasPayload_({{titles: ["First Suite in Eb", "Gustav Holst", "Holst", "Clarinet"], composer: "Gustav Holst"}}, "第一組曲")', ctx);
const res = vm.runInContext('searchStructured("First Suite in Eb", ' + JSON.stringify({json.dumps({"useAI": True, "includeSchools": False, "libraryRows": SAMPLE_LIBRARY, "schoolRows": SAMPLE_SCHOOLS})}) + ')', ctx);
return {{ sanitized, folders: res.pieces.map(p => p.folderName) }};
"""
    out = vl.run_gs_eval_script(js)
    assert "Gustav Holst" not in out["sanitized"]["titles"]
    assert "Holst" not in out["sanitized"]["titles"]
    assert "Clarinet" not in out["sanitized"]["titles"]
    assert out["folders"] == ["[A01] First Suite in Eb"]
    assert "[S02] Second Suite in F (Holst)" not in out["folders"]


def test_fallback_on_gemini_http_404_and_school_auto_lookup():
    js = f"""
ctx.PropertiesService = {{
  getScriptProperties: () => ({{
    getProperty: (k) => k === 'GEMINI_API_KEY' ? 'FAKE_TEST_KEY_FOR_UNIT_TEST_ONLY' : null,
    setProperty: () => {{}},
    deleteProperty: () => {{}}
  }})
}};
ctx.UrlFetchApp = {{
  fetch: () => ({{ getResponseCode: () => 404, getContentText: () => 'Model not found' }})
}};
return vm.runInContext('searchForWeb("El Camino Real", ' + JSON.stringify({json.dumps({"useAI": True, "includeSchools": False, "libraryRows": SAMPLE_LIBRARY, "schoolRows": SAMPLE_SCHOOLS})}) + ')', ctx);
"""
    res = vl.run_gs_eval_script(js)
    assert res["aiSource"] == "fallback"
    assert "404" in res["aiWarning"]
    assert res["status"] == "school_found"
    assert res["statusLabel"] == "需外借"
    assert len(res["schoolMatches"]) == 1
    assert res["schoolMatches"][0]["url"] == "https://docs.google.com/spreadsheets/d/school1/edit"


def test_richtext_plan_bounds_and_multiple_links():
    js = f"""
const res = vm.runInContext('searchForWeb("アイドル", ' + JSON.stringify({json.dumps({"useAI": True, "includeSchools": False, "libraryRows": SAMPLE_LIBRARY, "schoolRows": SAMPLE_SCHOOLS})}) + ')', ctx);
const plan = vm.runInContext('buildRichTextPlan_(' + JSON.stringify(res) + ')', ctx);
return plan;
"""
    plan = vl.run_gs_eval_script(js)
    full_len = len(plan["fullText"])
    assert len(plan["links"]) == 5
    for lnk in plan["links"]:
        assert 0 <= lnk["start"] < lnk["end"] <= full_len
        assert lnk["url"].startswith("https://")


def test_duplicate_pieces_and_icloud_and_basson_subfolder():
    lib = json.dumps(SAMPLE_LIBRARY, ensure_ascii=False)
    sch = json.dumps(SAMPLE_SCHOOLS, ensure_ascii=False)
    js = f"""
const lib = {lib};
const sch = {sch};
const beyond = ctx.searchForWeb("Beyond The Horizon", {{ useAI: false, includeSchools: false, libraryRows: lib, schoolRows: [] }});
const fakeIcloud = ctx.searchForWeb("Fake Song", {{ useAI: false, includeSchools: false, libraryRows: lib, schoolRows: [] }});
const issues = ctx.analyzeMissingScores_(lib, []);
const schoolKinds = {{
  gs: ctx.classifySchoolDriveItem_("譜單", "application/vnd.google-apps.spreadsheet"),
  xlsx: ctx.classifySchoolDriveItem_("譜單.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
  pdf: ctx.classifySchoolDriveItem_("譜單.pdf", "application/pdf"),
}};
const batch = ctx.searchBatchForWeb("Beyond The Horizon\\nEl Camino Real\\nclarinet concerto", {{ useAI: false, includeSchools: false, libraryRows: lib, schoolRows: sch }});
const cool = ctx.searchForWeb("Cool Piece", {{ useAI: false, includeSchools: false, libraryRows: lib, schoolRows: [] }});
return {{ beyond, fakeIcloud, issues, schoolKinds, summary: batch.summary, cool }};
"""
    out = vl.run_gs_eval_script(js)
    assert [p["catalogCode"] for p in out["beyond"]["pieces"]] == ["B03", "B04"]
    assert out["fakeIcloud"]["status"] == "not_found"
    assert any(i["type"] == "ICLOUD_PLACEHOLDER" for i in out["issues"])
    assert not any(i["itemName"] == "05-Basson" for i in out["issues"])
    assert out["schoolKinds"] == {"gs": "GSHEET", "xlsx": "UNSUPPORTED_XLSX", "pdf": "UNSUPPORTED_PDF"}
    assert out["summary"] == {"total": 3, "owned": 1, "schoolOnly": 1, "notFound": 1}
    assert out["cool"]["pieces"][0]["catalogCode"] == "C09"
    assert out["cool"]["pieces"][0]["hasScore"] is True


def test_real_drive_snapshot_if_present():
    report = vl.validate_real_snapshot()
    if not report.get("present"):
        return
    assert report["depth2FolderCount"] > 0
    assert report["parsedCatalogCodeCount"] == report["depth2FolderCount"]
    assert report["scorePdfDetectedCount"] > 0
    assert report["icloudPlaceholderCount"] > 0
    assert len(report["beyondMatches"]) == 2
    assert report["christmasStatus"] == "found"
    assert len(report["christmasPieces"]) == 1
    assert report["christmasPieces"][0]["hasScore"] is False
    assert report["christmasPieces"][0]["hasPlayablePdf"] is False
    assert report["christmasPieces"][0]["files"] == ["A Christmas Festival-譜況.txt"]
    assert len(report["buglerMatches"]) == 1
