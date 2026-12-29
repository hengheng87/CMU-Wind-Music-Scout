# CMU 管樂團譜務智慧搜尋系統 v10.0

以 **Google Apps Script（V8）+ Google Sheets + 手機友善 Web App** 建置的管樂團智慧譜務搜尋與盤點系統。  
本版（v10.0）針對過去 v9.0 網頁版與實際 `管樂譜櫃`（Google Drive）的真實結構進行全面重構與修復，**全程僅對雲端硬碟執行唯讀掃描**，絕不移動、刪除或修改任何雲端譜檔。

## v10.0 主要修復與升級

1. **徹底解決 Web App 只抓第一個連結的 Bug**：`SearchEngine.gs` 統一先回傳結構化 JSON（`pieces[]` 保留每一份總譜與分部獨立 URL），Web App 以響應式卡片＋獨立按鈕渲染所有連結；Google Sheets 端由安全的 `buildRichTextFromResult()` 轉換，杜絕 `setLinkUrl` `start >= end` 越界崩潰。
2. **Gemini 模型穩定化與資安重構**：
   - 程式碼**零明文 API Key**，改由 `PropertiesService.getScriptProperties()` 安全存取，並以 `x-goog-api-key` HTTP header 傳遞。
   - 預設現行穩定 **`gemini-2.5-flash`**（可透過選單切換或覆寫 `GEMINI_MODEL`），啟用 `responseMimeType: "application/json"` + `responseSchema` 強制分離 `titles` 與 `composer`。
   - 內建 `CacheService` 快取（6 小時）、`checkAvailableModels()` 診斷工具與無 Key／HTTP 404／逾時無縫降級（內建中英日常見管樂曲別名小字典）。
3. **貼合真實 `管樂譜櫃` 命名與異常處理**（已對照實際快照 500 筆資料驗證）：
   - 同時相容 **`A01-曲名`**（實況 205/205 主力格式）、`[A01] 曲名` 與 `[JP51-アイドル]`。
   - 同時識別 **`-總譜.pdf` / ` 總譜.pdf` / `-總譜2.pdf`** 與 `Score.pdf`，**總譜永遠置頂**、**`譜況.txt` 排最末**。
   - 過濾 `.DS_Store` 與 **`.icloud` 幽靈佔位檔**，並在 `_DB_Unindexed_Report` 主動列出提醒補上傳實體檔，杜絕無聲漏搜。
   - 正確辨識分部子資料夾（`01-Flute`～`10-Bass`，含拼寫 `05-Basson`）不誤報為缺總譜。
   - 正確同時列出重複曲目（例如 `B03-Beyond The Horizon` 與 `B04-Beyond The Horizon`）。
4. **外校譜單遞迴與多分頁掃描**：支援遞迴子資料夾與 Google Sheets **所有分頁**，並對未轉檔之 `.xlsx` / `.pdf` / `.docx` 寫入 `_DB_Unindexed_Report` 提醒轉存。
5. **現代化手機友善 Web App (`Index.html`)**：深淺色切換、單首／批量搜尋、AI 別名開關、同時查外校勾選、缺總譜警示徽章、**一鍵複製借譜清單**，以及免後端即可在瀏覽器預覽的 `?demo=1` 離線示範模式。

## 專案結構

```text
CMU-Wind-Music-Scout/
├── apps_script/
│   ├── appsscript.json      # V8 runtime、drive.readonly 唯讀權限、Web App 設定
│   ├── Config.gs            # 常數、Script Properties API Key 存取、NFKC 正規化
│   ├── Indexer.gs           # 斷點續傳 BFS 索引、外校多分頁掃描、缺總譜/.icloud 報表
│   ├── GeminiClient.gs      # gemini-2.5-flash、JSON schema、快取、診斷與本地降級
│   ├── SearchEngine.gs      # 結構化搜尋、防樂器/同作曲家誤配、安全 RichText 組裝
│   ├── Menu.gs              # 試算表自訂選單「🎵 CMU 譜務系統」
│   ├── WebApp.gs            # doGet / getSystemStatusForWeb 入口
│   └── Index.html           # 響應式手機友善搜尋網頁（含離線 ?demo=1 預覽模式）
├── scripts/
│   └── verify_logic.py      # 秘密掃描、manifest/JS 語法驗證、真實譜櫃快照驗證
├── tests/
│   └── test_music_scout.py  # pytest（直接以 Node.js 執行真實 .gs 檔驗證核心邏輯）
├── DEPLOYMENT_GUIDE.md      # 網頁複製貼上版 ＋ clasp CLI 部署、安全與排解教學
└── .gitignore               # 排除 migration_sources/、快取與本機機密
```

## 本機驗證方式

需要 Python 3.12（含 `pytest`）與 Node.js（用於直接執行 `.gs` 檔與語法檢查）：

```powershell
python scripts\verify_logic.py
pytest -v
```

若要直接預覽 Web App UI，用瀏覽器開啟 `apps_script\Index.html` 即可自動進入**離線預覽模式（範例資料）**。

## 部署與資安

請詳閱 [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md)。

> **重要資安提醒**：請務必親自前往 Google AI Studio / Google Cloud Console **撤銷並輪替**舊對話 `cf6ebe6c372a6761` 曾貼出過的舊 API Key！
