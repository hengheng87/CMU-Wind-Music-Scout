# CMU 管樂團譜務智慧系統 v11.0

以 **全新零外部 CDN 靜態前端 SPA (`web/`) + Python 唯讀 Google Drive 同步引擎 (`sync/`) + GitHub Pages 自動部署** 建置的管樂團數位譜務圖書館、選曲籃與外校借譜比對系統。

> 本版（v11.0）全程**100% 唯讀** Google Drive，絕不移動、刪除或修改任何雲端譜檔；同時**零硬編碼 API Key、零外部 CDN 依賴**，在 LINE 內建瀏覽器、手機 4G 與無外網環境皆可秒開。  
> 原 **v10.0 Google Apps Script 版**（`apps_script/` 與 `tests/test_music_scout.py`）完整保留作為舊版參考與相容備援。

---

## v11.0 核心特色

### 1. 全新三大整合視圖（`web/`）
- **譜庫總覽（主視圖）**
  - `<10ms` 頂部即時搜尋：支援中／英／日別名、作曲家、曲號、`NFKC` 日文濁音／彎引號正規化、作曲家與曲名分離防誤配、防樂器關鍵字汙染。
  - 系列膠囊篩選（`全部`、`A–Z`、`NB系列`、`JP日文`、`JH久石讓`、`CH中文`、`風情畫`、`協奏曲`、`打擊/重奏`、`其他`）＋ 譜況快篩（`⭐ 有總譜`、`⚠️ 缺總譜`、`☁️ .icloud 異常`）＋ **樂器分部快篩**（`Flute`、`Oboe`、`Clarinet`、`Sax`、`Bassoon`、`Horn`、`Trumpet`、`Trombone`、`Euphonium`、`Bass/Tuba`、`Percussion`）。
  - 響應式曲目卡片牆＋詳情抽屜（桌機右側滑出／手機 `≤768px` 底部滑出），**⭐ 總譜 PDF 置頂主按鈕**、分譜 PDF／樂器分部資料夾／`-譜況.txt` 獨立連結、以及「哪些外校也有這首」交叉比對。
- **選曲籃（Setlist & 借譜購物車）＋ 批量貼單比對器**
  - `localStorage` 自動持久化（分為「本團演出／排練曲目」與「需向友校借譜曲目」），支援備註、移除、清空、**一鍵複製 LINE 清單**（含 WebView fallback）、**匯出 UTF-8 BOM CSV／JSON**。
  - 多行貼單比對：立即分類 `本團擁有` / `外校可借` / `查無曲目`，支援「一鍵全部加入選曲籃」。
- **譜務幹部巡檢儀表板**
  - KPI 總覽卡片（總曲目數、實體掃描進度、已掃確認缺總譜數、`.icloud` 幽靈佔位檔數、疑似重複組數、已收錄外校數）。
  - 4 個子分頁：`⚠️ 缺總譜清單`、`☁️ .icloud 幽靈佔位檔`、`🔁 疑似重複曲目`（如 `B03` & `B04 Beyond The Horizon`）、`🏫 14 間外校譜單比對`（支援學校篩選膠囊＋跨校即時搜尋＋一鍵加入借譜籃）。

### 2. 視覺與體驗設計
- 現代俐落的「音樂廳／管樂數位圖書館」風格：**溫暖象牙白／深藍金（淺色預設）**＋**深夜排練室（深色主題）**。
- 手機 `390x844` 零水平溢出、LINE 內建瀏覽器友善、內建 SVG 圖示與系統字體堆疊（無外部字型／CDN）。

### 3. Python 唯讀同步與自動化建置（`sync/`）
- `data/schema_v11.md` 明確定義 `catalog.json`、`schools.json`、`audit.json`、`meta.json` 四份資料契約。
- 斷點續傳唯讀掃描本團 `管樂譜櫃`（含 35 個系列資料夾與藏譜主表交叉補齊），誠實標示 `scanStatus`（未深度掃描曲目不會誤報缺總譜）。
- 支援解析全部 **14 間外校譜單**（`.xlsx` / `.pdf` / `.docx`）並自動保留較新版本去重。
- `python -m sync.build_site` 一鍵打包 `dist/site/`，並附帶 `.github/workflows/deploy-pages.yml` 自動測試與部署至 GitHub Pages。

---

## 專案結構

```text
CMU-Wind-Music-Scout/
├── web/                       # v11.0 零外網 CDN 獨立靜態 SPA
│   ├── index.html
│   ├── styles.css
│   └── js/
│       ├── app.js             # SPA 主控、主題切換、路由、資料載入與卡片渲染
│       ├── search.js          # NFKC 多語正規化、防汙染評分、批量貼單比對引擎
│       ├── drawer.js          # 桌機右側／手機底部詳情抽屜（總譜置頂、外校比對）
│       ├── cart.js            # localStorage 選曲／借譜籃、LINE 複製、CSV/JSON 匯出
│       └── audit.js           # 幹部巡檢 KPI、缺總譜/.icloud/重複/14校分頁
├── sync/                      # v11.0 Python 唯讀 Google Drive 同步與建置引擎
│   ├── drive_sync.py          # 斷點續傳唯讀掃描本團譜櫃與主表合併
│   ├── schools_sync.py        # 14 間外校譜單解析與去重
│   ├── ai_aliases.py          # 離線中英日別名種子表（可選 --use-gemini）
│   └── build_site.py          # 建置 dist/site/（供 GitHub Pages 與本機預覽）
├── data/                      # v11.0 結構化資料契約與輸出 JSON
│   ├── schema_v11.md
│   ├── catalog.json
│   ├── schools.json
│   ├── audit.json
│   └── meta.json
├── .github/workflows/
│   └── deploy-pages.yml       # 自動化測試 → build_site → GitHub Pages 部署
├── tests/
│   ├── test_v11_sync.py       # v11.0 資料契約、搜尋、14 校解析與稽核測試
│   └── test_music_scout.py    # 保留 v10.0 Apps Script 核心邏輯測試
├── apps_script/               # [舊版保留] v10.0 Google Apps Script 版
├── scripts/verify_logic.py    # 秘密掃描與 Apps Script 快照驗證工具
├── DEPLOYMENT_GUIDE.md        # v11.0 主線部署指南 ＋ v10.0 舊版完整參考
└── README.md
```

---

## 快速開始（本機預覽與驗證）

```powershell
# 1. 前端 JS 語法檢查
Get-ChildItem web\js\*.js | ForEach-Object { node --check $_.FullName }

# 2. 執行全部自動化測試（含 v11.0 與保留的 v10.0 測試）
pytest -v

# 3. 建置靜態網站至 dist/site/
python -m sync.build_site

# 4. 啟動本機預覽伺服器
python -m http.server 8080 -d dist/site
```

瀏覽器開啟 `http://127.0.0.1:8080` 即可使用完整介面與真實資料。

---

## 部署與資安

完整步驟（GitHub Pages 自動部署、Drive 唯讀同步更新、舊 API Key 輪替與版權提醒）請詳閱 [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md)。

> **版權提醒**：數位版權樂譜（如購買之下載版總譜／分譜）僅限本團合法授權成員內部團練與盤點使用；若 GitHub 儲存庫為公開 repo，請務必確認 `data/*.json` 之網址權限仍由 Google Drive 共用權限嚴格控管。

---

## 舊版參考：v10.0 Google Apps Script 版

本儲存庫仍完整保留 `apps_script/`（V8 Apps Script + Google Sheets + Web App `doGet`）與 `tests/test_music_scout.py`：
- 解決舊版 v9.0 Web App 只抓第一個連結的 Bug（以結構化 JSON 渲染所有總譜／分部連結）。
- 零明文 API Key（`PropertiesService` + `gemini-2.5-flash` + `CacheService` 6 小時快取）。
- 若仍需維護試算表內嵌選單「🎵 CMU 譜務系統」或 `/exec` Web App，請參閱 [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md#舊版參考v100-google-apps-script-部署教學)。
