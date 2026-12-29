/**
 * CMU 管樂團譜務智慧搜尋系統 v10.0 — WebApp.gs
 *
 * Web App 入口與系統狀態 API（絕不回傳任何 API Key 明文）。
 */

/**
 * HTTP GET 入口。支援 `?demo=1` 開啟離線示範預覽模式。
 * @param {GoogleAppsScript.Events.DoGet=} e
 * @return {GoogleAppsScript.HTML.HtmlOutput}
 */
function doGet(e) {
  var template = HtmlService.createTemplateFromFile('Index');
  var isDemo = Boolean(e && e.parameter && String(e.parameter.demo) === '1');
  template.INITIAL_DEMO_MODE = isDemo;
  template.APP_VERSION = CONFIG.APP_VERSION;

  return template.evaluate()
    .setTitle(CONFIG.APP_TITLE)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

/**
 * 供前端載入系統索引狀態（僅回傳安全中繼資料，絕不包含 API Key）。
 * @return {Object}
 */
function getSystemStatusForWeb() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var props = getScriptPropertiesSafe_();
  var libSheet = ss.getSheetByName(CONFIG.SHEETS.LIBRARY_INDEX);
  var schoolSheet = ss.getSheetByName(CONFIG.SHEETS.SCHOOLS_INDEX);

  return {
    version: CONFIG.APP_VERSION,
    model: getGeminiModel(),
    apiKeyConfigured: Boolean(getApiKey()),
    libraryFileCount: libSheet ? Math.max(0, libSheet.getLastRow() - 1) : 0,
    schoolTabCount: schoolSheet ? Math.max(0, schoolSheet.getLastRow() - 1) : 0,
    unindexedWarningCount: getUnindexedWarningCount_(ss),
    libraryLastUpdated: props ? (props.getProperty(CONFIG.PROPS.LIB_LAST_UPDATED) || '') : '',
    schoolsLastUpdated: props ? (props.getProperty(CONFIG.PROPS.SCHOOLS_LAST_UPDATED) || '') : '',
    maxPieces: CONFIG.LIMITS.MAX_PIECES,
    maxFilesPerPiece: CONFIG.LIMITS.MAX_FILES_PER_PIECE
  };
}
