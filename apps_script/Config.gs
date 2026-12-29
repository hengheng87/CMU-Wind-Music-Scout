/**
 * CMU 管樂團譜務智慧搜尋系統 v10.0 — Config.gs
 *
 * 嚴格資安規範：
 * - 程式碼中嚴禁寫入任何明文 API Key。
 * - Gemini API Key 與可選模型覆寫一律存於 PropertiesService.getScriptProperties()。
 */

var CONFIG = {
  APP_VERSION: '10.0.0',
  APP_TITLE: 'CMU 管樂團譜務智慧搜尋系統 v10.0',

  // Google Drive 核心資料夾（唯讀掃描，絕不修改任何雲端檔案）
  LIBRARY_FOLDER_ID: '157jO2chz10pT_ZcwulrTcXX_JmJDZAal',
  SCHOOLS_FOLDER_ID: '1KXGinT_-XRDSRvHaj3mAo-9uKLSILU-M',

  // 預設 Gemini 模型（現行穩定版，可透過 Script Properties 的 GEMINI_MODEL 覆寫）
  DEFAULT_GEMINI_MODEL: 'gemini-2.5-flash',
  RECOMMENDED_MODELS: [
    'gemini-2.5-flash',
    'gemini-2.5-flash-lite',
    'gemini-2.5-pro'
  ],

  // Google Sheets 分頁名稱
  SHEETS: {
    MAIN: 'Sheet1',
    MAIN_FALLBACK: '工作表1',
    LIBRARY_INDEX: '_DB_Library_Index',
    SCHOOLS_INDEX: '_DB_Schools_Index',
    UNINDEXED_REPORT: '_DB_Unindexed_Report'
  },

  // 主介面欄位座標（相容 v9.0）
  CELLS: {
    SINGLE_QUERY: 'E2',
    SINGLE_STATUS: 'E4',
    SINGLE_RESULT: 'E5',
    BATCH_START_ROW: 2,
    BATCH_INPUT_COL: 2,  // B
    BATCH_OUTPUT_COL: 3, // C
    LIB_UPDATED_CELL: 'E1'
  },

  // 搜尋與顯示上限（全系統唯一真實來源，徹底消除 5 vs 6 不一致）
  LIMITS: {
    MAX_PIECES: 5,
    MAX_FILES_PER_PIECE: 12,
    MAX_SCHOOL_MATCHES: 5,
    MIN_MATCH_SCORE: 40,
    MAX_SNIPPET_LENGTH: 120,
    INDEX_TIME_LIMIT_MS: 5 * 60 * 1000, // 5 分鐘安全上限
    INDEX_BATCH_SIZE: 500,
    PROPERTY_CHUNK_SIZE: 7500,          // 低於 GAS 9KB/key 上限
    GEMINI_TIMEOUT_HINT_MS: 15000,
    AI_CACHE_TTL_SEC: 6 * 60 * 60       // 6 小時（CacheService 上限）
  },

  // Script Properties 鍵名
  PROPS: {
    GEMINI_API_KEY: 'GEMINI_API_KEY',
    GEMINI_MODEL: 'GEMINI_MODEL',
    LIB_LAST_UPDATED: 'LIB_LAST_UPDATED',
    SCHOOLS_LAST_UPDATED: 'SCHOOLS_LAST_UPDATED',
    LIB_QUEUE_META: 'LIB_INDEX_QUEUE_META',
    LIB_QUEUE_PREFIX: 'LIB_INDEX_QUEUE_CHUNK_',
    LIB_INDEX_META: 'LIB_INDEX_STATE_META',
    UNINDEXED_LIB_KEY: 'UNINDEXED_LIB_ITEMS_V10',
    UNINDEXED_SCHOOL_KEY: 'UNINDEXED_SCHOOL_ITEMS_V10'
  },

  // 索引分頁欄位（前 3 欄完全相容 v9.0）
  HEADERS: {
    LIBRARY: ['File Name', 'URL', 'Parent Folder', 'Relative Path', 'Last Updated', 'Folder ID', 'MIME Type'],
    SCHOOLS: ['School Name', 'Content', 'URL', 'Tab Name', 'Relative Path', 'Last Updated'],
    UNINDEXED: ['Type', 'Source', 'Item Name', 'Relative Path', 'MIME Type / Detail', 'Action Needed', 'URL', 'Recorded At']
  }
};

/**
 * 取得 Script Properties；在非 GAS 測試環境中回傳 null。
 * @return {GoogleAppsScript.Properties.Properties|null}
 */
function getScriptPropertiesSafe_() {
  if (typeof PropertiesService !== 'undefined' && PropertiesService.getScriptProperties) {
    return PropertiesService.getScriptProperties();
  }
  return null;
}

/**
 * 安全讀取 Gemini API Key（嚴禁寫死在程式碼中）。
 * @return {string}
 */
function getApiKey() {
  var props = getScriptPropertiesSafe_();
  if (!props) return '';
  var raw = props.getProperty(CONFIG.PROPS.GEMINI_API_KEY);
  return raw ? String(raw).trim() : '';
}

/**
 * 將 Gemini API Key 寫入 Script Properties。
 * @param {string} apiKey
 * @return {{ok: boolean, message: string}}
 */
function setApiKey(apiKey) {
  var cleaned = apiKey ? String(apiKey).trim() : '';
  if (!cleaned) {
    return { ok: false, message: 'API Key 不可為空。' };
  }
  if (cleaned.length < 20) {
    return { ok: false, message: 'API Key 長度異常，請確認是否複製完整。' };
  }
  var props = getScriptPropertiesSafe_();
  if (!props) {
    return { ok: false, message: '目前環境不支援 PropertiesService。' };
  }
  props.setProperty(CONFIG.PROPS.GEMINI_API_KEY, cleaned);
  return { ok: true, message: '已將 Gemini API Key 安全儲存至指令碼屬性。' };
}

/**
 * 清除已儲存的 Gemini API Key。
 * @return {void}
 */
function clearApiKey() {
  var props = getScriptPropertiesSafe_();
  if (props) {
    props.deleteProperty(CONFIG.PROPS.GEMINI_API_KEY);
  }
}

/**
 * 取得目前啟用的 Gemini 模型名稱。
 * @return {string}
 */
function getGeminiModel() {
  var props = getScriptPropertiesSafe_();
  if (!props) return CONFIG.DEFAULT_GEMINI_MODEL;
  var raw = props.getProperty(CONFIG.PROPS.GEMINI_MODEL);
  var model = raw ? String(raw).trim() : '';
  return model ? model.replace(/^models\//, '') : CONFIG.DEFAULT_GEMINI_MODEL;
}

/**
 * 設定 Gemini 模型名稱（自動移除 models/ 前綴）。
 * @param {string} modelName
 * @return {{ok: boolean, model: string, message: string}}
 */
function setGeminiModel(modelName) {
  var cleaned = modelName ? String(modelName).trim().replace(/^models\//, '') : '';
  if (!cleaned) {
    cleaned = CONFIG.DEFAULT_GEMINI_MODEL;
  }
  var props = getScriptPropertiesSafe_();
  if (!props) {
    return { ok: false, model: cleaned, message: '目前環境不支援 PropertiesService。' };
  }
  props.setProperty(CONFIG.PROPS.GEMINI_MODEL, cleaned);
  return { ok: true, model: cleaned, message: '已切換 Gemini 模型為：' + cleaned };
}

/**
 * 取得主搜尋分頁（Sheet1 優先，相容 工作表1）。
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @return {GoogleAppsScript.Spreadsheet.Sheet}
 */
function getMainSheet_(ss) {
  var sheet = ss.getSheetByName(CONFIG.SHEETS.MAIN) ||
    ss.getSheetByName(CONFIG.SHEETS.MAIN_FALLBACK);
  if (!sheet) {
    sheet = ss.getSheets()[0];
  }
  return sheet;
}

/**
 * 取得或建立指定分頁，必要時補齊標題列。
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {string} name
 * @param {string[]} headers
 * @return {GoogleAppsScript.Spreadsheet.Sheet}
 */
function getOrCreateSheet_(ss, name, headers) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  if (headers && headers.length > 0 && sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

/**
 * 統一文字正規化：
 * 1. NFKC（修正日文濁音/半濁音組合字元、全形英數與符號差異）
 * 2. 小寫化
 * 3. 統一常見破折號、彎引號與空白
 * @param {string} str
 * @return {string}
 */
function normalizeText_(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u2010-\u2015\u2212\uFF0D]/g, '-')
    .replace(/[\u2018\u2019\u2032\uFF07]/g, "'")
    .replace(/[\u201C\u201D\u2033\uFF02]/g, '"')
    .replace(/\u3000/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 驗證是否為安全的 http/https 連結。
 * @param {string} url
 * @return {boolean}
 */
function isSafeHttpUrl_(url) {
  if (!url) return false;
  var s = String(url).trim();
  return /^https?:\/\/\S+/i.test(s);
}

/**
 * 格式化時間字串（Asia/Taipei）。
 * @param {Date=} dateObj
 * @return {string}
 */
function formatTimestamp_(dateObj) {
  var d = dateObj || new Date();
  if (typeof Utilities !== 'undefined' && Utilities.formatDate) {
    return Utilities.formatDate(d, 'Asia/Taipei', 'yyyy-MM-dd HH:mm:ss');
  }
  var pad = function (n) { return n < 10 ? '0' + n : String(n); };
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
    ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}
