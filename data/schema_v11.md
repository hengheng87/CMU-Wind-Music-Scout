# CMU 管樂譜務系統 v11.0 JSON 資料契約（Schema）

本文件定義 `data/` 下四份正式產出（及 `dist/site/data/` 同名檔案）的欄位名稱與型別。  
前端 (`web/`) 與同步引擎 (`sync/`) 均以此契約為唯一介面依據。

- 編碼：UTF-8（無 BOM），所有字串搜尋欄位皆經 Unicode `NFKC`、小寫化與引號/空白正規化。
- 標準網址格式：
  - Google Drive 資料夾：`https://drive.google.com/drive/folders/<id>`
  - Google Drive 檔案：`https://drive.google.com/file/d/<id>/view`
- 樂器標準化 enum（`INSTRUMENTS`）：
  `Flute`, `Oboe`, `Clarinet`, `Sax`, `Bassoon`, `Horn`, `Trumpet`, `Trombone`, `Euphonium`, `Bass`, `Percussion`
  （前端顯示 `Bass` 可標示為 `Bass/Tuba`；原始資料夾如 `05-Basson` 會正規化為 `Bassoon`。）
- 系列群組 enum（`seriesGroup`）：
  `A–Z`, `NB系列`, `JP日文`, `JH久石讓`, `CH中文`, `風情畫`, `協奏曲`, `打擊/重奏`, `其他`

---

## 1. `data/catalog.json`

```json
{
  "version": "11.0",
  "schemaVersion": "11.0.0",
  "generatedAt": "2026-12-29T12:30:00Z",
  "items": [
    {
      "id": "1abcDEF...",
      "catalogCode": "B03",
      "seriesCode": "02-B",
      "seriesName": "02-B",
      "seriesGroup": "A–Z",
      "title": "Beyond The Horizon",
      "originalFolderName": "B03-Beyond The Horizon",
      "composer": "Rossano Galante",
      "arranger": "",
      "aliases": ["地平線的彼端", "ビヨンド・ザ・ホライズン"],
      "notes": "",
      "grade": "",
      "duration": "",
      "publisher": "",
      "sourceSheet": "管樂藏譜1141113.xlsx",
      "folderUrl": "https://drive.google.com/drive/folders/1abcDEF...",
      "folderPath": "管樂譜櫃/02-B/B03-Beyond The Horizon",
      "modifiedTime": "2025-03-10T08:00:00.000Z",
      "scanStatus": "scanned",
      "hasScore": true,
      "missingScore": false,
      "hasIcloud": false,
      "icloudCount": 0,
      "scoreCount": 1,
      "partFileCount": 12,
      "partFolderCount": 10,
      "instruments": ["Flute", "Oboe", "Clarinet", "Sax", "Bassoon", "Horn", "Trumpet", "Trombone", "Euphonium", "Bass", "Percussion"],
      "scoreFiles": [
        {
          "id": "1file...",
          "name": "B03-總譜.pdf",
          "url": "https://drive.google.com/file/d/1file.../view",
          "mimeType": "application/pdf",
          "size": 5242880,
          "modifiedTime": "2025-03-10T08:00:00.000Z",
          "isIcloud": false
        }
      ],
      "partFiles": [
        {
          "id": "1part...",
          "name": "Flute 1.pdf",
          "url": "https://drive.google.com/file/d/1part.../view",
          "mimeType": "application/pdf",
          "size": 240000,
          "modifiedTime": "2025-03-10T08:00:00.000Z",
          "isIcloud": false,
          "instrument": "Flute"
        }
      ],
      "partFolders": [
        {
          "id": "1sub...",
          "name": "01-Flute",
          "instrument": "Flute",
          "url": "https://drive.google.com/drive/folders/1sub...",
          "fileCount": 3,
          "hasIcloud": false
        }
      ],
      "conditionFiles": [
        {
          "id": "1cond...",
          "name": "B03-譜況.txt",
          "url": "https://drive.google.com/file/d/1cond.../view",
          "size": 512,
          "modifiedTime": "2025-03-10T08:00:00.000Z",
          "isIcloud": false
        }
      ],
      "icloudFiles": [
        {
          "id": "1ic...",
          "name": ".SomePart.pdf.icloud",
          "url": "https://drive.google.com/file/d/1ic.../view",
          "parentName": "03-Clarinet",
          "parentUrl": "https://drive.google.com/drive/folders/1sub..."
        }
      ],
      "otherFiles": [
        {
          "id": "1oth...",
          "name": "README.pdf",
          "url": "https://drive.google.com/file/d/1oth.../view",
          "mimeType": "application/pdf",
          "size": 12000,
          "modifiedTime": "2025-03-10T08:00:00.000Z",
          "isIcloud": false
        }
      ],
      "duplicateGroupId": "dup-beyond-the-horizon",
      "schoolMatches": [
        {
          "schoolId": "ntu",
          "schoolName": "台大管樂",
          "title": "Beyond the Horizon",
          "composer": "Rossano Galante",
          "arranger": "",
          "catalogCode": "B-12",
          "sourceUrl": "https://drive.google.com/file/d/1sch.../view"
        }
      ],
      "searchTitle": "b03 beyond the horizon 地平線的彼端 ビヨンド・ザ・ホライズン",
      "searchComposer": "rossano galante",
      "searchText": "b03 02-b beyond the horizon rossano galante 地平線的彼端 ビヨンド・ザ・ホライズン"
    }
  ]
}
```

### 欄位重點說明
- `id`: Drive 資料夾 ID（唯一鍵；若僅在藏譜表出現無 Drive 資料夾則以 `sheet-<hash>` 呈現，`folderUrl` 為 `""`）。
- `scanStatus`:
  - `"scanned"`：已完成 depth-2 實體檔案掃描，可準確判定 `hasScore` / `missingScore` / `hasIcloud` / `partFolders`。
  - `"shallow"`：已完成 depth-1 曲目資料夾取得（有真實 `folderUrl`），但尚未深度掃描內部檔案；此時 `missingScore` 為 `false`（**避免誤報缺總譜**）。
- `hasScore`: `scoreFiles` 中有非 `.icloud` 的總譜檔（或檔名明確含 `總譜`/`Full Score`/`Score`/`Conductor`）。
- `missingScore`: 僅在 `scanStatus === "scanned"` 且 `hasScore === false` 時為 `true`。
- `hasIcloud`: 曲目夾內（含子資料夾）出現任何 `.icloud` 佔位檔即為 `true`。
- `searchTitle` / `searchComposer` / `searchText`: 已預先做 NFKC＋小寫＋去除彎引號正規化，方便前端分欄搜尋防誤配與防樂器關鍵字汙染。

---

## 2. `data/schools.json`

```json
{
  "version": "11.0",
  "schemaVersion": "11.0.0",
  "generatedAt": "2026-12-29T12:30:00Z",
  "summary": {
    "totalSchools": 14,
    "parsedSchools": 14,
    "totalItems": 1800,
    "dedupedFilesCount": 2
  },
  "dedupNotes": [
    {
      "schoolName": "範例大學",
      "keptFile": "範例大學譜單.xlsx",
      "keptId": "1kept...",
      "keptModifiedTime": "2025-10-01T00:00:00.000Z",
      "droppedFile": "範例大學譜單 (Google Sheet)",
      "droppedId": "1drop...",
      "droppedModifiedTime": "2025-05-01T00:00:00.000Z",
      "reason": "同校雙份檔案，保留 modifiedTime 較新者"
    }
  ],
  "schools": [
    {
      "id": "school-slug",
      "name": "台灣大學管樂團",
      "shortName": "台大",
      "fileName": "台大譜單.xlsx",
      "fileType": "xlsx",
      "sourceId": "1src...",
      "sourceUrl": "https://drive.google.com/file/d/1src.../view",
      "modifiedTime": "2025-08-12T00:00:00.000Z",
      "parseStatus": "ok",
      "parseMessage": "解析 120 筆曲目",
      "itemCount": 120,
      "dedupedFrom": 0,
      "sheetCount": 2
    }
  ],
  "items": [
    {
      "id": "school-slug-0001",
      "schoolId": "school-slug",
      "schoolName": "台灣大學管樂團",
      "catalogCode": "A01",
      "title": "A Festival Prelude",
      "composer": "Alfred Reed",
      "arranger": "",
      "notes": "",
      "grade": "",
      "category": "",
      "sourceUrl": "https://drive.google.com/file/d/1src.../view",
      "matchedCatalogIds": ["1abcDEF..."],
      "searchTitle": "a festival prelude",
      "searchComposer": "alfred reed",
      "searchText": "台灣大學管樂團 a01 a festival prelude alfred reed"
    }
  ]
}
```

- `parseStatus`: `"ok"` | `"partial"` | `"error"` | `"empty"`

---

## 3. `data/audit.json`

```json
{
  "version": "11.0",
  "schemaVersion": "11.0.0",
  "generatedAt": "2026-12-29T12:30:00Z",
  "scanCoverage": {
    "seriesTotal": 35,
    "seriesDepth1Complete": true,
    "piecesTotal": 700,
    "piecesDepth2Scanned": 250,
    "piecesShallow": 450,
    "remainingSeries": ["06-F", "07-G"]
  },
  "missingScore": [
    {
      "catalogId": "1abc...",
      "catalogCode": "JP12",
      "seriesName": "28-JP日文系列",
      "title": "...",
      "composer": "...",
      "folderUrl": "https://drive.google.com/drive/folders/1abc...",
      "scanStatus": "scanned",
      "partFileCount": 15,
      "partFolderCount": 0,
      "hasIcloud": false,
      "reason": "已完成深度掃描，未找到含總譜/Score 關鍵字之 PDF"
    }
  ],
  "icloudAnomalies": [
    {
      "catalogId": "1abc...",
      "catalogCode": "NB05",
      "seriesName": "27-NB系列",
      "title": "...",
      "fileName": ".Score.pdf.icloud",
      "parentName": "NB05-...",
      "fileId": "1ic...",
      "folderUrl": "https://drive.google.com/drive/folders/1abc...",
      "url": "https://drive.google.com/file/d/1ic.../view"
    }
  ],
  "duplicates": [
    {
      "groupId": "dup-beyond-the-horizon",
      "normalizedKey": "beyond the horizon",
      "displayTitle": "Beyond The Horizon",
      "reason": "正規化曲名相同（不同曲號/資料夾）",
      "items": [
        {
          "catalogId": "1id1...",
          "catalogCode": "B03",
          "seriesName": "02-B",
          "title": "Beyond The Horizon",
          "composer": "Rossano Galante",
          "folderUrl": "https://drive.google.com/drive/folders/1id1...",
          "hasScore": true,
          "scanStatus": "scanned"
        }
      ]
    }
  ],
  "exchangeLogSummary": {
    "sourceFile": "換譜記錄1140916.xlsx",
    "sourceUrl": "https://drive.google.com/file/d/1F7_l1ToQb5cyj-HqA3oumgf8UNKncLEq/view",
    "totalRecords": 42,
    "recentRecords": [
      {
        "date": "2025-09-16",
        "school": "範例大學",
        "piece": "Beyond The Horizon",
        "direction": "借出",
        "notes": ""
      }
    ]
  }
}
```

---

## 4. `data/meta.json`

```json
{
  "version": "11.0",
  "schemaVersion": "11.0.0",
  "generatedAt": "2026-12-29T12:30:00Z",
  "rootFolderId": "157jO2chz10pT_ZcwulrTcXX_JmJDZAal",
  "rootFolderUrl": "https://drive.google.com/drive/folders/157jO2chz10pT_ZcwulrTcXX_JmJDZAal",
  "schoolFolderId": "1KXGinT_-XRDSRvHaj3mAo-9uKLSILU-M",
  "schoolFolderUrl": "https://drive.google.com/drive/folders/1KXGinT_-XRDSRvHaj3mAo-9uKLSILU-M",
  "fullFileScanComplete": false,
  "scanProgressPercent": 35.7,
  "aiAliasMode": "offline-seeded",
  "counts": {
    "series": 35,
    "pieces": 700,
    "piecesScanned": 250,
    "piecesShallow": 450,
    "withScore": 210,
    "missingScore": 40,
    "withIcloud": 12,
    "icloudFiles": 28,
    "duplicateGroups": 6,
    "schools": 14,
    "schoolItems": 1800,
    "aliasEntries": 95
  },
  "sources": [
    {
      "name": "管樂藏譜1141113.xlsx",
      "id": "1T-K9yv3F_ApWWnHLeqKn_ngId60FlP-f",
      "url": "https://drive.google.com/file/d/1T-K9yv3F_ApWWnHLeqKn_ngId60FlP-f/view",
      "role": "master_catalog"
    }
  ],
  "scannedSeries": [
    {
      "seriesCode": "27-NB系列",
      "seriesName": "27-NB系列",
      "id": "1ser...",
      "depth1Complete": true,
      "depth2Complete": true,
      "pieceCount": 42,
      "scannedCount": 42,
      "lastUpdated": "2026-12-29T12:30:00Z"
    }
  ]
}
```
