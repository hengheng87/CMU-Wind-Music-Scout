# CMU 管樂團譜務智慧搜尋系統 v10.0 — 部署與維運指南

> [!CAUTION]
> **第一步必做資安動作：立即撤銷並輪替舊 API Key！**  
> 舊版網頁對話（來源編號：`cf6ebe6c372a6761`）曾出現明文 Gemini API Key。雖然 v10.0 程式碼已**完全移除所有硬編碼金鑰**，請團長／譜務務必**親自**前往：
> - [Google AI Studio — API Keys](https://aistudio.google.com/app/apikey) 或 Google Cloud Console → API 與服務 → 憑證  
> 1. 找到並**刪除／停用**該組舊金鑰（來源 `cf6ebe6c372a6761`）。  
> 2. **重新產生一組新金鑰**（建議設定「API 限制」僅允許 Generative Language API）。  
> 3. **絕不**將新金鑰貼進程式碼、LINE 群組或 Git 儲存庫，僅透過試算表選單填入 `PropertiesService`！

---

## 方法 A：網頁複製貼上部署（最推薦，免裝工具）

1. 開啟你的 CMU 譜務搜尋 Google 試算表（確認有 `Sheet1` 或 `工作表1`）。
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
   3. `🎵 CMU 譜務系統 → 🔄 重建本團譜庫索引（斷點續傳）` → 初次授權（會要求唯讀 Drive 與試算表讀寫權限；若超過 5 分鐘會自動設觸發器 1 分鐘後接續完成）。
   4. `🎵 CMU 譜務系統 → 🏫 重建外校譜單索引（含多分頁）` → 掃描完成後建議點選 `⚠️ 查看缺總譜與未轉檔報表` 檢查是否有 `.icloud` 佔位檔或外校未轉檔 `.xlsx`/`.pdf`。
   5. （選用）`⏰ 建立每日自動索引排程` → 每日凌晨 03:00 / 04:00 自動更新。

---

## 方法 B：`clasp` CLI 自動化部署（進階）

若本機安裝 Node.js 與 `@google/clasp`：

```powershell
npm install -g @google/clasp
clasp login
cd D:\CMU-Wind-Music-Scout\apps_script
clasp clone "<你的 Apps Script Script ID>"   # 或 clasp create --type sheets --title "CMU 譜務系統 v10"
clasp push
```

> 提醒：`.clasp.json` 與 `.clasprc.json` 已列入 `.gitignore`，請勿提交至版控。

---

## 部署 Web App（分享給團員前必讀！）

1. 在 Apps Script 編輯器右上角點選 **`部署 → 新增部署作業`**。
2. 齒輪圖示選擇 **`網頁應用程式`**。
3. 設定：
   - **說明**：`CMU 譜務搜尋 v10.0`
   - **執行身分**：`我`（讓團員不必個自授權雲端硬碟讀取）
   - **誰可以存取**：依團務政策選擇（如「所有知道連結的人」或「僅限機構／登入 Google 帳號者」）。
4. 點選 **`部署`** 並複製 **`/exec`** 結尾的正式網址。

> [!WARNING]
> **切勿分享 `/dev` 測試網址！**  
> `/dev` 網址只有專案編輯者打得開，其他人點開會顯示權限不足或空白。請一律分享 **`/exec`** 結尾的網址！  
> 另外提醒：若日後修改了 `.gs` 或 `Index.html`，必須到 **`部署 → 管理部署作業 → 編輯 → 版本選「新版本」→ 部署`**，正式 `/exec` 網址才會更新。

### 版權提醒（參考 `樂譜須知.pdf`）
本系統之 `drive.readonly` 索引與 `管樂譜櫃` 內之數位版權樂譜（如 Bravo Music / Brain Co. 購買之下載版樂譜）**僅限本團合法授權成員內部團練與盤點使用**，請勿將 Web App 連結或樂譜下載連結公開散布至團外或公開社群。

---

## 常見問題排解

### 1. 多重 Google 帳號衝突（開啟顯示「需要權限」或「找不到檔案」）
- Google Web App 與 Drive 連結在瀏覽器同時登入學校信箱＋個人信箱時常出現 `authuser` 錯亂。
- 解法：改用**無痕視窗**登入單一帳號開啟，或點選系統提供的連結前先將瀏覽器切換至有權限的帳號。

### 2. LINE 內建瀏覽器開啟異常／無法複製清單
- LINE 內建瀏覽器常阻擋剪貼簿 API、新分頁開啟 Google Drive PDF 或產生登入異常。
- 解法：點擊 LINE 右下角 **`⋮` →「以預設瀏覽器開啟」（Chrome / Safari）**。

### 3. Gemini 呼叫失敗或回傳 HTTP 404
- 請先點選選單 **`🩺 檢查可用 Gemini 模型`**，確認金鑰有效且支援 `gemini-2.5-flash`。
- 即使暫時沒設定 API Key 或遇到 429 配額限制，系統仍會**自動降級使用本地規則與內建常見樂曲別名小字典**，不影響基本搜尋與外校查詢。

### 4. 外校譜單明明有這首曲子卻搜不到？
- 請開啟試算表 **`_DB_Unindexed_Report`** 分頁，檢查該外校檔案是否為未轉檔之 **`.xlsx` / `.pdf` / `.docx`**。
- 將該檔案於 Google Drive 開啟後「另存為 Google 試算表」，再重跑一次 **`重建外校譜單索引`** 即可納入。

### 5. 本團曲目資料夾明明有檔名卻搜不到 / 顯示無結果？
- 請檢查 **`_DB_Unindexed_Report`** 的 `ICLOUD_PLACEHOLDER` 清單！實際 `管樂譜櫃` 內有部分檔案為 macOS iCloud 未完成同步的 `.icloud` 幽靈佔位檔（如 `A01-A Christmas Festival`），必須由原電腦下載實體 PDF 後重新上傳。

### 6. 快速體驗離線預覽模式
在 Web App 網址後方加上 `?demo=1`（或直接用瀏覽器雙擊開啟本機 `apps_script/Index.html`），即可載入脫敏範例資料驗證介面與互動。
