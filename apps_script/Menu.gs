/**
 * CMU 管樂團譜務智慧搜尋系統 v10.0 — Menu.gs
 *
 * 試算表自訂選單「🎵 CMU 譜務系統」。
 */

function onOpen() {
  var ui = SpreadsheetApp.getUi();
  ui.createMenu('🎵 CMU 譜務系統')
    .addItem('🔍 執行單首搜尋 (E2)', 'performSingleSearch')
    .addItem('📋 執行批量搜尋 (B2+)', 'performBatchSearch')
    .addSeparator()
    .addItem('🔄 重建本團譜庫索引（斷點續傳）', 'menuRebuildLibraryIndex')
    .addItem('🏫 重建外校譜單索引（含多分頁）', 'menuRebuildSchoolsIndex')
    .addItem('⚠️ 查看缺總譜與未轉檔報表', 'openUnindexedReport')
    .addSeparator()
    .addItem('🔑 設定 Gemini API Key', 'promptSetApiKey')
    .addItem('🤖 切換 Gemini 模型', 'promptSetGeminiModel')
    .addItem('🩺 檢查可用 Gemini 模型', 'showAvailableModelsDialog')
    .addSeparator()
    .addItem('🌐 開啟 Web App 網址', 'showWebAppUrlDialog')
    .addItem('⏰ 建立每日自動索引排程', 'setupDailyIndexTriggers')
    .addItem('🛑 清除自動排程', 'removeDailyIndexTriggers')
    .addToUi();
}

function menuRebuildLibraryIndex() {
  var ui = SpreadsheetApp.getUi();
  var res = startFreshLibraryIndex();
  if (res && res.completed) {
    ui.alert(
      '本團譜庫索引完成 ✅',
      '共索引檔案：' + res.indexedFiles + ' 筆\n' +
      '掃描資料夾：' + res.processedFolders + ' 個\n' +
      '缺總譜資料夾：' + res.missingScoreCount + ' 個\n' +
      '空資料夾：' + res.emptyFolderCount + ' 個\n' +
      '（詳情請見 _DB_Unindexed_Report 分頁）',
      ui.ButtonSet.OK
    );
  } else {
    ui.alert(
      '斷點續傳進行中 ⏳',
      '因達 5 分鐘安全上限，已保存掃描進度並自動排定 1 分鐘後繼續執行！\n' +
      '目前已索引：' + (res ? res.indexedFiles : 0) + ' 筆\n' +
      '待掃描資料夾：' + (res ? res.remainingFolders : 0) + ' 個',
      ui.ButtonSet.OK
    );
  }
}

function menuRebuildSchoolsIndex() {
  var ui = SpreadsheetApp.getUi();
  var res = updateSchoolsIndex();
  ui.alert(
    '外校譜單索引完成 ✅',
    '共索引試算表分頁：' + res.indexedTabs + ' 筆\n' +
    '未轉檔 / 異常檔案：' + res.unindexedCount + ' 筆\n' +
    '（若有 .xlsx / .pdf 未納入搜尋，請至 _DB_Unindexed_Report 查看提醒）',
    ui.ButtonSet.OK
  );
}

function openUnindexedReport() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(CONFIG.SHEETS.UNINDEXED_REPORT);
  if (!sheet) {
    SpreadsheetApp.getUi().alert('尚無異常報表', '請先執行一次本團譜庫或外校譜單索引。', SpreadsheetApp.getUi().ButtonSet.OK);
    return;
  }
  ss.setActiveSheet(sheet);
}

function promptSetApiKey() {
  var ui = SpreadsheetApp.getUi();
  var hasKey = Boolean(getApiKey());
  var prompt = ui.prompt(
    '🔑 設定 Gemini API Key',
    (hasKey ? '目前狀態：已設定金鑰（輸入新值可覆寫，留空並按取消可保留原值）。\n' : '目前狀態：尚未設定。\n') +
    '金鑰將安全儲存於「指令碼屬性 (Script Properties)」，不會寫入程式碼：',
    ui.ButtonSet.OK_CANCEL
  );
  if (prompt.getSelectedButton() !== ui.Button.OK) return;
  var result = setApiKey(prompt.getResponseText());
  ui.alert(result.ok ? '設定成功 ✅' : '設定失敗 ⚠️', result.message, ui.ButtonSet.OK);
}

function promptSetGeminiModel() {
  var ui = SpreadsheetApp.getUi();
  var current = getGeminiModel();
  var prompt = ui.prompt(
    '🤖 切換 Gemini 模型',
    '目前模型：' + current + '\n建議選項：' + CONFIG.RECOMMENDED_MODELS.join(' / ') + '\n請輸入欲使用的模型名稱（留空將重設為 ' + CONFIG.DEFAULT_GEMINI_MODEL + '）：',
    ui.ButtonSet.OK_CANCEL
  );
  if (prompt.getSelectedButton() !== ui.Button.OK) return;
  var result = setGeminiModel(prompt.getResponseText());
  ui.alert('模型設定已更新', result.message, ui.ButtonSet.OK);
}

function showAvailableModelsDialog() {
  var ui = SpreadsheetApp.getUi();
  var report = checkAvailableModels();
  ui.alert('🩺 Gemini 模型診斷', report.message, ui.ButtonSet.OK);
}

function showWebAppUrlDialog() {
  var ui = SpreadsheetApp.getUi();
  var url = '';
  try {
    url = ScriptApp.getService().getUrl();
  } catch (e) {
    url = '';
  }
  if (!url) {
    ui.alert(
      '尚未部署 Web App',
      '請至 Apps Script 編輯器右上角點選「部署 → 新增部署作業 → 網頁應用程式」完成部署後再開啟。',
      ui.ButtonSet.OK
    );
    return;
  }
  var html = HtmlService.createHtmlOutput(
    '<div style="font-family:sans-serif;line-height:1.6;padding:8px;">' +
    '<p>請分享下方 <b>/exec</b> 正式網址給團員（⚠️ 切勿分享 <code>/dev</code> 測試網址）：</p>' +
    '<p><a href="' + url + '" target="_blank" rel="noopener">' + url + '</a></p>' +
    '<p style="font-size:12px;color:#666;">若使用 LINE 開啟遇到權限異常，請點右下角改以 Chrome / Safari 外部瀏覽器開啟。</p>' +
    '</div>'
  ).setWidth(460).setHeight(180);
  ui.showModalDialog(html, '🌐 CMU 譜務 Web App 網址');
}

function setupDailyIndexTriggers() {
  var ui = SpreadsheetApp.getUi();
  clearIndexTriggers_('startFreshLibraryIndex');
  clearIndexTriggers_('updateSchoolsIndex');

  ScriptApp.newTrigger('startFreshLibraryIndex')
    .timeBased()
    .everyDays(1)
    .atHour(3)
    .create();

  ScriptApp.newTrigger('updateSchoolsIndex')
    .timeBased()
    .everyDays(1)
    .atHour(4)
    .create();

  ui.alert(
    '已建立每日自動索引排程 ⏰',
    '• 每日 03:00 自動重建本團譜庫索引\n• 每日 04:00 自動更新外校譜單索引',
    ui.ButtonSet.OK
  );
}

function removeDailyIndexTriggers() {
  clearIndexTriggers_('startFreshLibraryIndex');
  clearIndexTriggers_('updateSchoolsIndex');
  clearIndexTriggers_('updateLibraryIndex');
  SpreadsheetApp.getUi().alert('已清除所有自動索引觸發器。');
}
