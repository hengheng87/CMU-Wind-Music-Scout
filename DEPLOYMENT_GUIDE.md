# CMU 管樂團譜務智慧系統 — 部署與維運指南

本指南以 **v11.0（靜態前端 SPA + Python 唯讀同步 + GitHub Pages）** 為主線教學，並在後半段完整保留 **v10.0（Google Apps Script）** 舊版參考章節。

> [!CAUTION]
> **第一步必做資安動作：立即撤銷並輪替舊 API Key！**  
> 舊版網頁對話（來源編號：`cf6ebe6c372a6761`）曾出現明文 Gemini API Key。v11.0 與 v10.0 程式碼均已**完全移除所有硬編碼金鑰**，請團長／譜務務必**親自**前往：
> - [Google AI Studio — API Keys](https://aistudio.google.com/app/apikey) 或 Google Cloud Console → API 與服務 → 憑證  
> 1. **刪除／停用**該組舊金鑰（來源 `cf6ebe6c372a6761`）。  
> 2. 若需使用選配的 `--use-gemini` 別名擴充功能，請產生新金鑰並**僅透過環境變數 `GEMINI_API_KEY` 傳入**，絕不寫入程式碼、LINE 群組或 Git 儲存庫。

---

## 主線：v11.0 靜態網站 + Python 唯讀同步 + GitHub Pages

### 1. 本機環境準備
- Python 3.12+（建議安裝 `pytest`、`openpyxl`、`pymupdf`、`python-docx`）
- Node.js 20+（用於前端 JS 語法檢查與 `tests/test_music_scout.py` 測試）
- 已授權唯讀帳號之 `gdrive` CLI（僅使用 `gdrive readonly ...`，嚴禁任何修改／刪除指令）

### 2. 更新譜庫與 14 間外校資料（唯讀同步）

```powershell
# PowerShell 5.1：確保使用官方 gdrive shim
$env:PATH = ($env:PATH -split ';' | Where-Object { $_ -notmatch 'antigravity[/\\]bin' }) -join ';'

# 同步本團譜櫃（支援斷點續傳）
python -m sync.drive_sync

# 解析全部 14 間外校譜單（自動保留較新版本去重）
python -m sync.schools_sync

# 更新中英日別名快取（預設零成本離線字典；選配 --use-gemini 需自設 GEMINI_API_KEY）
python -m sync.ai_aliases
```

> 同步完成後會更新 `data/catalog.json`、`data/schools.json`、`data/audit.json`、`data/meta.json`（符合 `data/schema_v11.md`）。  
> `migration_sources/` 已被 `.gitignore` 排除，原始匯出檔與本機 checkpoint 不會進入版控。

### 3. 本機驗證與建置

```powershell
# 1. 檢查全部前端 JS 模組語法
Get-ChildItem web\js\*.js | ForEach-Object { node --check $_.FullName }

# 2. 執行 v11.0 與 v10.0 全部測試
pytest -v

# 3. 建置完全獨立、零 CDN 的靜態網站至 dist/site/
python -m sync.build_site

# 4. 啟動本機 HTTP 伺服器預覽
python -m http.server 8080 -d dist/site
```

瀏覽器開啟 `http://127.0.0.1:8080` 即可測試：
- 即時搜尋、系列／譜況／樂器分部快篩
- 詳情抽屜（桌機右側滑出／手機 `390x844` 底部滑出）
- 選曲籃（`localStorage` 持久化、複製 LINE 清單、匯出 CSV/JSON、批量貼單比對）
- 幹部巡檢儀表板（掃描進度、缺總譜、`.icloud` 幽靈佔位檔、重複曲組、14 校譜單）

### 4. 部署至 GitHub Pages（自動化 CI/CD）

專案已內建 `.github/workflows/deploy-pages.yml`，流程為：  
`node --check web/js/*.js` → `pytest -v` → `python -m sync.build_site` → 上傳 `dist/site` → 部署至 GitHub Pages。

首次啟用步驟：
1. 將更新推送至 GitHub 儲存庫的 `main`（或 `master`）分支。
2. 前往 GitHub Repository → **`Settings → Pages`**。
3. 在 **Build and deployment → Source** 選擇 **`GitHub Actions`**。
4. 到 **`Actions`** 分頁確認 `Deploy CMU Wind Music Scout Pages (v11.0)` 執行成功（或手動按 **Run workflow**）。
5. 取得正式網址（通常為 `https://<帳號>.github.io/<repo>/`）即可分享給團員。

> [!WARNING]
> **版權與存取權限提醒（參考 `樂譜須知.pdf`）**  
> 本系統本身不包含任何樂譜 PDF 實體檔，僅索引 Google Drive 中繼資料與連結。所有數位版權樂譜（如 Bravo Music / Brain Co. 下載版）之讀取權限**必須維持由 Google Drive 僅限本團合法授權成員存取**；請勿將 Drive 資料夾設為公開散布。

### 5. v11.0 常見問題排解
- **開啟 `web/index.html` 直接雙擊看不到資料？**  
  瀏覽器基於安全限制會阻擋 `file://` 協定使用 `fetch()` 讀取 `./data/*.json`。請先執行 `python -m sync.build_site` 並用 `python -m http.server 8080 -d dist/site`（或透過 GitHub Pages `https://`）開啟。
- **LINE 內建瀏覽器點擊「複製 LINE 清單」無反應？**  
  `cart.js` 已內建 `execCommand('copy')` 備援；若特定版本 LINE 仍限制剪貼簿寫入，請點選 LINE 右下角 **`⋮` →「以預設瀏覽器開啟」（Chrome / Safari）**。
- **為什麼部分曲目標示「待掃描」而非「缺總譜」？**  
  為避免誤報，`missingScore` 僅會在該曲完成 depth-2 實體檔案掃描（`scanStatus === "scanned"`）且仍無總譜 PDF 時才成立。可於「幹部巡檢」卡片查看目前掃描進度，重跑 `python -m sync.drive_sync` 即可斷點續傳補齊。
- **發現 `.icloud` 幽靈佔位檔怎麼處理？**  
  這是 macOS iCloud 未下載實體 PDF 即上傳 Google Drive 所產生之佔位檔，請至「幹部巡檢 → .icloud 幽靈檔」查看路徑並由原電腦重新上傳實體檔案。

---

## 舊版參考：v10.0 Google Apps Script 部署教學

> 以下完整保留 v10.0（`apps_script/`）部署與維運步驟，供仍需使用 Google Sheets 內嵌選單與 Apps Script Web App 的情境參考。

### 方法 A：網頁複製貼上部署（免裝工具）

1. 開啟 CMU 譜務搜尋 Google 試算表（確認有 `Sheet1` 或 `工作表1`）。
2. 點選上方選單 **`擴充功能 → Apps Script`**。
3. 左側 **設定（齒輪圖示）** → 勾選 **`在編輯器中顯示「appsscript.json」資訊清單檔案`**。
4. 將本機 `apps_script\` 內檔案逐一貼入 Apps Script 專案：
   - `appsscript.json` → 覆蓋專案既有 `appsscript.json`
   - 新增指令碼檔（注意 Apps Script 會自動補 `.gs`）：`Config`、`Indexer`、`GeminiClient`、`SearchEngine`、`Menu`、`WebApp`
   - 新增 HTML 檔：`Index`（貼入 `Index.html`）
5. 按 **`Ctrl+S`** 全部儲存。
6. 回到 Google 試算表並**重新整理網頁**，上方選單列會出現 **`🎵 CMU 譜務系統`**。
7. 依序執行初次設定：
   1. `🎵 CMU 譜務系統 → 🔑 設定 Gemini API Key` → 貼上**新產生**的金鑰。
   2. `🎵 CMU 譜務系統 → 🩺 檢查可用 Gemini 模型` → 確認 `gemini-2.5-flash` 顯示 `可用 ✅`。
   3. `🎵 CMU 譜務系統 → 🔄 重建本團譜庫索引（斷點續傳）` → 初次授權（唯讀 Drive 與試算表讀寫權限）。
   4. `🎵 CMU 譜務系統 → 🏫 重建外校譜單索引（含多分頁）` → 掃描完成後建議點選 `⚠️ 查看缺總譜與未轉檔報表`。
   5. （選用）`⏰ 建立每日自動索引排程` → 每日凌晨 03:00 / 04:00 自動更新。

### 方法 B：`clasp` CLI 自動化部署（進階）

```powershell
npm install -g @google/clasp
clasp login
cd D:\CMU-Wind-Music-Scout\apps_script
clasp clone "<你的 Apps Script Script ID>"   # 或 clasp create --type sheets --title "CMU 譜務系統 v10"
clasp push
```

> 提醒：`.clasp.json` 與 `.clasprc.json` 已列入 `.gitignore`，請勿提交至版控。

### 部署 v10.0 Web App（分享給團員前必讀）

1. 在 Apps Script 編輯器右上角點選 **`部署 → 新增部署作業`**。
2. 齒輪圖示選擇 **`網頁應用程式`**。
3. 設定：
   - **說明**：`CMU 譜務搜尋 v10.0`
   - **執行身分**：`我`
   - **誰可以存取**：依團務政策選擇（如「所有知道連結的人」或「僅限機構／登入 Google 帳號者」）。
4. 點選 **`部署`** 並複製 **`/exec`** 結尾的正式網址（**切勿分享 `/dev` 測試網址**）。
5. 日後修改 `.gs` 或 `Index.html` 後，必須到 **`部署 → 管理部署作業 → 編輯 → 版本選「新版本」→ 部署`**，正式網址才會更新。

### v10.0 常見問題排解
- **多重 Google 帳號衝突**：改用無痕視窗登入單一帳號開啟。
- **LINE 內建瀏覽器異常**：點擊 **`⋮` →「以預設瀏覽器開啟」**。
- **Gemini 呼叫失敗或 HTTP 404**：點選 **`🩺 檢查可用 Gemini 模型`**；無 Key 或 429 時會自動降級為本地規則與內建別名小字典。
- **外校譜單搜不到**：查看 **`_DB_Unindexed_Report`**，將未轉檔 `.xlsx`/`.pdf`/`.docx` 另存為 Google 試算表後重跑索引（或改用 v11.0 Python 同步引擎直接解析全部格式！）。
- **離線預覽模式**：網址後方加 `?demo=1` 或直接雙擊 `apps_script/Index.html`。
