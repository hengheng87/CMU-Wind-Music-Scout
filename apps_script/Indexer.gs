/**
 * CMU 管樂團譜務智慧搜尋系統 v10.0 — Indexer.gs
 *
 * 功能：
 * 1. 本團譜櫃斷點續傳 BFS 索引（5 分鐘安全上限 + 分片 Queue 存 PropertiesService + 自動 trigger 續掃）
 * 2. 外校譜單遞迴子資料夾掃描 + Google Sheets 全分頁讀取
 * 3. 缺總譜（缺少 Score.pdf / 總譜）與未轉檔檔案（.xlsx / .pdf / .docx）異常報表
 *
 * 紅線：全程僅對 Google Drive 執行唯讀查詢，絕不建立、移動或修改任何雲端譜檔。
 */

var INDEXER_CONSTANTS = {
  GOOGLE_SHEET_MIME: 'application/vnd.google-apps.spreadsheet',
  GOOGLE_FOLDER_MIME: 'application/vnd.google-apps.folder',
  EXCEL_MIMES: [
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel'
  ],
  PDF_MIME: 'application/pdf',
  WORD_MIMES: [
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/msword'
  ]
};

/**
 * 解析曲目資料夾名稱中的曲號與乾淨曲名。
 * 支援格式：
 * - "[A01] First Suite in Eb"
 * - "[JP51-アイドル]"
 * - "[JP51-アイドル] YOASOBI"
 * - "［B02］來自莫道克的最後一封信"
 * @param {string} folderName
 * @return {{catalogCode: string, cleanTitle: string, rawName: string}}
 */
function parsePieceFolderMeta_(folderName) {
  var raw = String(folderName || '').trim();
  var norm = raw.normalize('NFKC');

  // Pattern 1: [JP51-アイドル] or [JP51-アイドル] extra
  var mHyphen = norm.match(/^\[([A-Za-z]{1,6}\d{1,4})\s*[-_–]\s*([^\]]+)\]\s*(.*)$/);
  if (mHyphen) {
    var code = mHyphen[1].toUpperCase();
    var insideTitle = mHyphen[2].trim();
    var trailing = (mHyphen[3] || '').trim();
    return {
      catalogCode: code,
      cleanTitle: trailing ? (insideTitle + ' ' + trailing).trim() : insideTitle,
      rawName: raw
    };
  }

  // Pattern 2: [A01] First Suite in Eb
  var mBracket = norm.match(/^\[([^\]]{1,16})\]\s*(.*)$/);
  if (mBracket) {
    var tag = mBracket[1].trim();
    var rest = (mBracket[2] || '').trim();
    if (/^[A-Za-z]{0,6}\d{1,4}[A-Za-z]?$/.test(tag) || /^[A-Za-z]{1,6}[-_]?\d{1,4}$/.test(tag)) {
      return {
        catalogCode: tag.toUpperCase(),
        cleanTitle: rest || tag,
        rawName: raw
      };
    }
    return {
      catalogCode: tag,
      cleanTitle: rest || tag,
      rawName: raw
    };
  }

  // Pattern 3: A01-Title, A01 - Title, A01_Title (真實管樂譜櫃主力格式 205/205!)
  var mPrefix = norm.match(/^([A-Za-z]{1,4}\d{2,4}[A-Za-z]?)\s*[-_–]\s*(.+)$/);
  if (mPrefix) {
    return {
      catalogCode: mPrefix[1].toUpperCase(),
      cleanTitle: mPrefix[2].trim(),
      rawName: raw
    };
  }

  return {
    catalogCode: '',
    cleanTitle: norm,
    rawName: raw
  };
}

/**
 * 判斷是否為 macOS / iCloud 系統垃圾檔或雲端空佔位檔。
 * 實際譜櫃含大量 .DS_Store 與 .<曲名>-總譜.pdf.icloud 幽靈檔。
 * @param {string} fileName
 * @return {'SYSTEM_JUNK'|'ICLOUD_PLACEHOLDER'|null}
 */
function classifyLibraryJunkFile_(fileName) {
  var raw = String(fileName || '').trim();
  var lower = raw.toLowerCase();
  if (!lower) return 'SYSTEM_JUNK';
  if (/\.icloud$/.test(lower)) {
    return 'ICLOUD_PLACEHOLDER';
  }
  if (lower === '.ds_store' || lower === 'thumbs.db' || lower === 'desktop.ini' || lower.indexOf('._') === 0) {
    return 'SYSTEM_JUNK';
  }
  return null;
}

/**
 * 判斷是否為分部子資料夾（例：01-Flute, 05-Basson, 10-Bass）。
 * 避免索引異常報表把分部子資料夾誤報為獨立缺總譜曲目。
 * @param {string} folderName
 * @return {boolean}
 */
function isPartSubfolderName_(folderName) {
  var norm = normalizeText_(folderName);
  return /^\d{1,2}\s*[-_]\s*(flute|fl|piccolo|oboe|ob|clarinet|cl|sax|saxophone|bassoon|basson|bsn|horn|hn|trumpet|trp|tpt|trombone|tbn|euphonium|euph|baritone|tuba|bass|percussion|perc|timpani|mallet|string|harp|piano|score|other|misc)/.test(norm);
}

/**
 * 判斷檔名是否為總譜檔（Score / Full Score / 總譜 / Conductor）。
 * 排除 underscore 等誤判。
 * @param {string} fileName
 * @return {boolean}
 */
function isScoreFileName_(fileName) {
  var norm = normalizeText_(fileName);
  if (!norm) return false;
  var base = norm.replace(/\.[a-z0-9]{1,5}$/i, '');

  // 中文關鍵字（支援 -總譜.pdf、 - 總譜.pdf、 總譜.pdf、-總譜2.pdf）
  if (/(總譜|全譜|指揮譜|總分譜|フルスコア|スコア)/.test(base)) {
    return true;
  }
  // 英文邊界比對（避免 underscore 誤中 score）
  if (/(^|[\s\-_.,()\[\]])(full\s*score|condensed\s*score|conductor\s*score|score|conductor|cond\.?\s*score|sc\.)($|[\s\-_.,()\[\]0-9])/.test(base)) {
    return true;
  }
  if (/^cond$/.test(base)) {
    return true;
  }
  return false;
}

/**
 * 分類外校譜單資料夾內的檔案類型。
 * @param {string} name
 * @param {string} mimeType
 * @return {'GSHEET'|'UNSUPPORTED_XLSX'|'UNSUPPORTED_PDF'|'UNSUPPORTED_DOC'|'OTHER'}
 */
function classifySchoolDriveItem_(name, mimeType) {
  var mime = String(mimeType || '').toLowerCase();
  var lowerName = normalizeText_(name);

  if (mime === INDEXER_CONSTANTS.GOOGLE_SHEET_MIME) {
    return 'GSHEET';
  }
  if (INDEXER_CONSTANTS.EXCEL_MIMES.indexOf(mime) !== -1 || /\.(xlsx|xls|xlsm|ods)$/.test(lowerName)) {
    return 'UNSUPPORTED_XLSX';
  }
  if (mime === INDEXER_CONSTANTS.PDF_MIME || /\.pdf$/.test(lowerName)) {
    return 'UNSUPPORTED_PDF';
  }
  if (INDEXER_CONSTANTS.WORD_MIMES.indexOf(mime) !== -1 || /\.(docx|doc)$/.test(lowerName)) {
    return 'UNSUPPORTED_DOC';
  }
  return 'OTHER';
}

/**
 * 純函式：分析所有已索引的本團檔案，找出缺總譜的曲目資料夾。
 * @param {Array<{fileName:string, url:string, folderName:string, relativePath:string, folderId?:string}>} rows
 * @param {Array<{folderName:string, relativePath:string, url?:string, isEmpty?:boolean}>=} emptyFolders
 * @return {Array<{type:string, source:string, itemName:string, relativePath:string, detail:string, action:string, url:string}>}
 */
function analyzeMissingScores_(rows, emptyFolders) {
  var groups = {};
  var icloudIssues = [];
  var i;
  for (i = 0; i < (rows || []).length; i++) {
    var row = rows[i];
    if (!row || !row.folderName) continue;

    // 偵測 .icloud 幽靈佔位檔（實際檔案未上傳至 Google Drive！）
    var junkKind = classifyLibraryJunkFile_(row.fileName);
    if (junkKind === 'ICLOUD_PLACEHOLDER') {
      icloudIssues.push({
        type: 'ICLOUD_PLACEHOLDER',
        source: 'LIBRARY',
        itemName: row.fileName,
        relativePath: row.relativePath || row.folderName,
        detail: '偵測到 iCloud 佔位檔（無實體 PDF 內容，僅為同步殘留）',
        action: '請從原 Mac / iCloud 下載完整實體 PDF 後重新上傳覆蓋',
        url: row.url || ''
      });
      continue;
    }
    if (junkKind === 'SYSTEM_JUNK') {
      continue;
    }

    // 分部子資料夾（01-Flute ~ 10-Bass / 05-Basson）歸屬上層曲目資料夾檢查，不單獨誤報缺總譜
    if (isPartSubfolderName_(row.folderName)) {
      continue;
    }

    var key = row.folderId || row.relativePath || row.folderName;
    if (!groups[key]) {
      groups[key] = {
        folderName: row.folderName,
        relativePath: row.relativePath || row.folderName,
        hasScore: false,
        fileCount: 0,
        pdfCount: 0,
        sampleUrl: row.url || ''
      };
    }
    groups[key].fileCount += 1;
    if (/\.pdf$/i.test(String(row.fileName || ''))) {
      groups[key].pdfCount += 1;
    }
    if (isScoreFileName_(row.fileName)) {
      groups[key].hasScore = true;
    }
  }

  var issues = icloudIssues.slice();
  var keys = Object.keys(groups);
  for (i = 0; i < keys.length; i++) {
    var g = groups[keys[i]];
    var meta = parsePieceFolderMeta_(g.folderName);
    var looksLikePieceFolder = Boolean(meta.catalogCode) || g.pdfCount >= 2 || (g.pdfCount >= 1 && g.fileCount >= 2);
    if (looksLikePieceFolder && !g.hasScore) {
      issues.push({
        type: 'MISSING_SCORE',
        source: 'LIBRARY',
        itemName: g.folderName,
        relativePath: g.relativePath,
        detail: '含 ' + g.fileCount + ' 個有效檔案（實體 PDF: ' + g.pdfCount + '），但找不到 Score / 總譜',
        action: '請補上傳 Score.pdf 或 -總譜.pdf（確認非 .icloud 佔位檔）',
        url: g.sampleUrl
      });
    }
  }

  for (i = 0; i < (emptyFolders || []).length; i++) {
    var ef = emptyFolders[i];
    issues.push({
      type: 'EMPTY_FOLDER',
      source: 'LIBRARY',
      itemName: ef.folderName,
      relativePath: ef.relativePath || ef.folderName,
      detail: '空資料夾（無子資料夾亦無檔案）',
      action: '請確認是否待補譜或整理空資料夾',
      url: ef.url || ''
    });
  }

  issues.sort(function (a, b) {
    if (a.type !== b.type) return a.type < b.type ? -1 : 1;
    return a.itemName < b.itemName ? -1 : (a.itemName > b.itemName ? 1 : 0);
  });
  return issues;
}

/**
 * 將大型 Queue JSON 分片存入 Script Properties，避免超過 9KB 單鍵限制。
 */
function saveChunkedQueue_(props, queue) {
  clearChunkedQueue_(props);
  var json = JSON.stringify(queue);
  var chunkSize = CONFIG.LIMITS.PROPERTY_CHUNK_SIZE;
  var count = Math.ceil(json.length / chunkSize);
  for (var i = 0; i < count; i++) {
    props.setProperty(
      CONFIG.PROPS.LIB_QUEUE_PREFIX + i,
      json.slice(i * chunkSize, (i + 1) * chunkSize)
    );
  }
  props.setProperty(CONFIG.PROPS.LIB_QUEUE_META, JSON.stringify({ chunks: count, length: queue.length }));
}

function loadChunkedQueue_(props) {
  var metaRaw = props.getProperty(CONFIG.PROPS.LIB_QUEUE_META);
  if (!metaRaw) return null;
  var meta = JSON.parse(metaRaw);
  var parts = [];
  for (var i = 0; i < meta.chunks; i++) {
    var chunk = props.getProperty(CONFIG.PROPS.LIB_QUEUE_PREFIX + i);
    if (chunk === null) return null;
    parts.push(chunk);
  }
  return JSON.parse(parts.join(''));
}

function clearChunkedQueue_(props) {
  var metaRaw = props.getProperty(CONFIG.PROPS.LIB_QUEUE_META);
  if (metaRaw) {
    try {
      var meta = JSON.parse(metaRaw);
      for (var i = 0; i < meta.chunks; i++) {
        props.deleteProperty(CONFIG.PROPS.LIB_QUEUE_PREFIX + i);
      }
    } catch (err) {
      // ignore corrupted metadata
    }
  }
  props.deleteProperty(CONFIG.PROPS.LIB_QUEUE_META);
}

/**
 * 清除指定處理函式的所有舊觸發器。
 * @param {string} handlerName
 */
function clearIndexTriggers_(handlerName) {
  if (typeof ScriptApp === 'undefined') return;
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === handlerName) {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
}

/**
 * 從頭開始重建本團譜庫索引（供選單與手動觸發呼叫）。
 */
function startFreshLibraryIndex() {
  var props = getScriptPropertiesSafe_();
  clearIndexTriggers_('updateLibraryIndex');
  clearChunkedQueue_(props);
  props.deleteProperty(CONFIG.PROPS.LIB_INDEX_META);
  updateLibraryIndex();
}

/**
 * 本團譜櫃斷點續傳 BFS 索引主函式。
 * 可由使用者啟動或由時間觸發器自動接續執行。
 */
function updateLibraryIndex() {
  var startMs = Date.now();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var props = getScriptPropertiesSafe_();
  var sheet = getOrCreateSheet_(ss, CONFIG.SHEETS.LIBRARY_INDEX, CONFIG.HEADERS.LIBRARY);

  clearIndexTriggers_('updateLibraryIndex');

  var queue = loadChunkedQueue_(props);
  var stateMetaRaw = props.getProperty(CONFIG.PROPS.LIB_INDEX_META);
  var stateMeta = stateMetaRaw ? JSON.parse(stateMetaRaw) : null;

  // 若無中斷狀態，則初始化全新掃描
  if (!queue || !stateMeta) {
    var rootFolder = DriveApp.getFolderById(CONFIG.LIBRARY_FOLDER_ID);
    queue = [{
      id: rootFolder.getId(),
      name: rootFolder.getName(),
      path: rootFolder.getName()
    }];
    stateMeta = {
      startedAt: formatTimestamp_(),
      processedFolders: 0,
      indexedFiles: 0,
      emptyFolders: [],
      visitedIds: {}
    };
    sheet.clearContents();
    sheet.getRange(1, 1, 1, CONFIG.HEADERS.LIBRARY.length).setValues([CONFIG.HEADERS.LIBRARY]);
    sheet.getRange(CONFIG.CELLS.LIB_UPDATED_CELL).setValue('Indexing since: ' + stateMeta.startedAt);
    sheet.setFrozenRows(1);
    SpreadsheetApp.flush();
  }

  var buffer = [];
  var flushBuffer = function () {
    if (buffer.length === 0) return;
    var startRow = Math.max(2, sheet.getLastRow() + 1);
    sheet.getRange(startRow, 1, buffer.length, CONFIG.HEADERS.LIBRARY.length).setValues(buffer);
    SpreadsheetApp.flush();
    buffer = [];
  };

  var timedOut = false;

  while (queue.length > 0) {
    if (Date.now() - startMs >= CONFIG.LIMITS.INDEX_TIME_LIMIT_MS) {
      timedOut = true;
      break;
    }

    var current = queue.shift();
    if (!current || stateMeta.visitedIds[current.id]) {
      continue;
    }
    stateMeta.visitedIds[current.id] = 1;
    stateMeta.processedFolders += 1;

    var folder;
    try {
      folder = DriveApp.getFolderById(current.id);
    } catch (err) {
      Logger.log('略過無法讀取資料夾 ' + current.name + ': ' + err);
      continue;
    }

    var subCount = 0;
    var fileCount = 0;

    var files = folder.getFiles();
    while (files.hasNext()) {
      var file = files.next();
      if (file.isTrashed && file.isTrashed()) continue;
      var fName = file.getName();
      if (classifyLibraryJunkFile_(fName) === 'SYSTEM_JUNK') continue;
      fileCount += 1;
      stateMeta.indexedFiles += 1;
      buffer.push([
        fName,
        file.getUrl(),
        current.name,
        current.path,
        '', // E 欄標題列保留 Last Updated
        current.id,
        file.getMimeType()
      ]);

      if (buffer.length >= CONFIG.LIMITS.INDEX_BATCH_SIZE) {
        flushBuffer();
      }
      if (Date.now() - startMs >= CONFIG.LIMITS.INDEX_TIME_LIMIT_MS) {
        timedOut = true;
        break;
      }
    }

    var subFolders = folder.getFolders();
    while (!timedOut && subFolders.hasNext()) {
      var sub = subFolders.next();
      if (sub.isTrashed && sub.isTrashed()) continue;
      subCount += 1;
      var subId = sub.getId();
      if (!stateMeta.visitedIds[subId]) {
        queue.push({
          id: subId,
          name: sub.getName(),
          path: current.path + ' / ' + sub.getName()
        });
      }
    }

    if (!timedOut && subCount === 0 && fileCount === 0 && current.id !== CONFIG.LIBRARY_FOLDER_ID) {
      if (stateMeta.emptyFolders.length < 200) {
        stateMeta.emptyFolders.push({
          folderName: current.name,
          relativePath: current.path,
          url: folder.getUrl()
        });
      }
    }
  }

  flushBuffer();

  if (timedOut && queue.length > 0) {
    saveChunkedQueue_(props, queue);
    props.setProperty(CONFIG.PROPS.LIB_INDEX_META, JSON.stringify(stateMeta));
    ScriptApp.newTrigger('updateLibraryIndex')
      .timeBased()
      .after(60 * 1000)
      .create();
    return {
      completed: false,
      indexedFiles: stateMeta.indexedFiles,
      processedFolders: stateMeta.processedFolders,
      remainingFolders: queue.length
    };
  }

  // 全部完成：更新時間戳、產生缺總譜報表、清除中斷狀態與 triggers
  var finishedAt = formatTimestamp_();
  sheet.getRange(CONFIG.CELLS.LIB_UPDATED_CELL).setValue('Last Updated: ' + finishedAt);
  props.setProperty(CONFIG.PROPS.LIB_LAST_UPDATED, finishedAt);

  var allRows = loadLibraryIndexRows_(ss);
  var libIssues = analyzeMissingScores_(allRows, stateMeta.emptyFolders || []);
  saveUnindexedSection_(props, CONFIG.PROPS.UNINDEXED_LIB_KEY, libIssues);
  rebuildUnindexedReportSheet_(ss, props);

  clearChunkedQueue_(props);
  props.deleteProperty(CONFIG.PROPS.LIB_INDEX_META);
  clearIndexTriggers_('updateLibraryIndex');

  return {
    completed: true,
    indexedFiles: stateMeta.indexedFiles,
    processedFolders: stateMeta.processedFolders,
    missingScoreCount: libIssues.filter(function (x) { return x.type === 'MISSING_SCORE'; }).length,
    emptyFolderCount: libIssues.filter(function (x) { return x.type === 'EMPTY_FOLDER'; }).length,
    finishedAt: finishedAt
  };
}

/**
 * 遞迴掃描外校譜單資料夾：
 * - 讀取所有子資料夾內的 Google Sheets「所有分頁」
 * - 將未轉檔之 .xlsx / .pdf / .docx 記入 _DB_Unindexed_Report 提醒表（避免無聲漏搜！）
 */
function updateSchoolsIndex() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var props = getScriptPropertiesSafe_();
  var sheet = getOrCreateSheet_(ss, CONFIG.SHEETS.SCHOOLS_INDEX, CONFIG.HEADERS.SCHOOLS);
  var updatedAt = formatTimestamp_();

  var rootFolder = DriveApp.getFolderById(CONFIG.SCHOOLS_FOLDER_ID);
  var queue = [{
    id: rootFolder.getId(),
    name: rootFolder.getName(),
    path: rootFolder.getName()
  }];
  var visited = {};
  var rows = [];
  var anomalies = [];

  while (queue.length > 0) {
    var current = queue.shift();
    if (!current || visited[current.id]) continue;
    visited[current.id] = true;

    var folder;
    try {
      folder = DriveApp.getFolderById(current.id);
    } catch (err) {
      anomalies.push({
        type: 'SCHOOL_FOLDER_ERROR',
        source: 'SCHOOLS',
        itemName: current.name,
        relativePath: current.path,
        detail: String(err),
        action: '請確認此資料夾的唯讀共用權限',
        url: ''
      });
      continue;
    }

    var files = folder.getFiles();
    while (files.hasNext()) {
      var file = files.next();
      if (file.isTrashed && file.isTrashed()) continue;
      var fName = file.getName();
      var fMime = file.getMimeType();
      var fUrl = file.getUrl();
      var kind = classifySchoolDriveItem_(fName, fMime);

      if (kind === 'GSHEET') {
        try {
          var schoolSs = SpreadsheetApp.openById(file.getId());
          var tabs = schoolSs.getSheets();
          for (var t = 0; t < tabs.length; t++) {
            var tab = tabs[t];
            var tabName = tab.getName();
            var values = tab.getDataRange().getDisplayValues();
            var lines = [];
            for (var r = 0; r < values.length; r++) {
              var line = values[r].join(' | ').trim();
              if (line.replace(/[|\s]+/g, '') !== '') {
                lines.push(line);
              }
            }
            if (lines.length === 0) continue;
            var schoolLabel = tabs.length > 1 ? (fName + ' [' + tabName + ']') : fName;
            // 單儲存格安全上限（Google Sheets 單格上限 50,000 字元）
            var joined = lines.join('\n');
            if (joined.length > 48000) {
              // 超大分頁自動切片存兩列以上，不丟失後半部曲目
              for (var chunkStart = 0; chunkStart < joined.length; chunkStart += 45000) {
                var partIdx = Math.floor(chunkStart / 45000) + 1;
                rows.push([
                  schoolLabel + ' (Part ' + partIdx + ')',
                  joined.slice(chunkStart, chunkStart + 45000),
                  fUrl,
                  tabName,
                  current.path,
                  updatedAt
                ]);
              }
            } else {
              rows.push([
                schoolLabel,
                joined,
                fUrl,
                tabName,
                current.path,
                updatedAt
              ]);
            }
          }
        } catch (sheetErr) {
          anomalies.push({
            type: 'SCHOOL_SHEET_ERROR',
            source: 'SCHOOLS',
            itemName: fName,
            relativePath: current.path,
            detail: '無法開啟 Google 試算表：' + sheetErr,
            action: '請檢查檔案共用權限或是否已損壞',
            url: fUrl
          });
        }
      } else if (kind === 'UNSUPPORTED_XLSX' || kind === 'UNSUPPORTED_PDF' || kind === 'UNSUPPORTED_DOC') {
        anomalies.push({
          type: 'NON_SHEET_SCHOOL_FILE',
          source: 'SCHOOLS',
          itemName: fName,
          relativePath: current.path,
          detail: fMime,
          action: kind === 'UNSUPPORTED_XLSX'
            ? '請於 Google Drive 開啟此 Excel，選擇「檔案 → 另存為 Google 試算表」以納入搜尋'
            : '非 Google 試算表格式，目前無法自動解析；建議轉存為 Google 試算表',
          url: fUrl
        });
      }
    }

    var subFolders = folder.getFolders();
    while (subFolders.hasNext()) {
      var sub = subFolders.next();
      if (sub.isTrashed && sub.isTrashed()) continue;
      if (!visited[sub.getId()]) {
        queue.push({
          id: sub.getId(),
          name: sub.getName(),
          path: current.path + ' / ' + sub.getName()
        });
      }
    }
  }

  sheet.clearContents();
  sheet.getRange(1, 1, 1, CONFIG.HEADERS.SCHOOLS.length).setValues([CONFIG.HEADERS.SCHOOLS]);
  if (rows.length > 0) {
    sheet.getRange(2, 1, rows.length, CONFIG.HEADERS.SCHOOLS.length).setValues(rows);
  }
  sheet.setFrozenRows(1);
  SpreadsheetApp.flush();

  props.setProperty(CONFIG.PROPS.SCHOOLS_LAST_UPDATED, updatedAt);
  saveUnindexedSection_(props, CONFIG.PROPS.UNINDEXED_SCHOOL_KEY, anomalies);
  rebuildUnindexedReportSheet_(ss, props);

  return {
    indexedTabs: rows.length,
    unindexedCount: anomalies.length,
    updatedAt: updatedAt
  };
}

/**
 * 將某區段（LIBRARY / SCHOOLS）的異常項目存入 PropertiesService（超過容量時自動截斷）。
 */
function saveUnindexedSection_(props, key, items) {
  if (!props) return;
  try {
    var trimmed = (items || []).slice(0, 150);
    var json = JSON.stringify(trimmed);
    while (json.length > CONFIG.LIMITS.PROPERTY_CHUNK_SIZE && trimmed.length > 10) {
      trimmed = trimmed.slice(0, Math.floor(trimmed.length * 0.8));
      json = JSON.stringify(trimmed);
    }
    props.setProperty(key, json);
  } catch (err) {
    Logger.log('無法保存異常清單區段 ' + key + ': ' + err);
  }
}

/**
 * 合併本團與外校異常報表並寫入 _DB_Unindexed_Report。
 */
function rebuildUnindexedReportSheet_(ss, props) {
  var sheet = getOrCreateSheet_(ss, CONFIG.SHEETS.UNINDEXED_REPORT, CONFIG.HEADERS.UNINDEXED);
  var recordedAt = formatTimestamp_();
  var libItems = [];
  var schoolItems = [];

  if (props) {
    try { libItems = JSON.parse(props.getProperty(CONFIG.PROPS.UNINDEXED_LIB_KEY) || '[]'); } catch (e) { libItems = []; }
    try { schoolItems = JSON.parse(props.getProperty(CONFIG.PROPS.UNINDEXED_SCHOOL_KEY) || '[]'); } catch (e) { schoolItems = []; }
  }

  var combined = schoolItems.concat(libItems);
  sheet.clearContents();
  sheet.getRange(1, 1, 1, CONFIG.HEADERS.UNINDEXED.length).setValues([CONFIG.HEADERS.UNINDEXED]);

  if (combined.length > 0) {
    var values = combined.map(function (item) {
      return [
        item.type || '',
        item.source || '',
        item.itemName || '',
        item.relativePath || '',
        item.detail || '',
        item.action || '',
        item.url || '',
        recordedAt
      ];
    });
    sheet.getRange(2, 1, values.length, CONFIG.HEADERS.UNINDEXED.length).setValues(values);
  }
  sheet.setFrozenRows(1);
  SpreadsheetApp.flush();
  return combined.length;
}

/**
 * 讀取 _DB_Library_Index（相容 v9.0 的 3 欄格式與 v10.0 的 7 欄格式）。
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @return {Array<{fileName:string, url:string, folderName:string, relativePath:string, folderId:string, mimeType:string}>}
 */
function loadLibraryIndexRows_(ss) {
  var sheet = ss.getSheetByName(CONFIG.SHEETS.LIBRARY_INDEX);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var lastCol = Math.max(3, sheet.getLastColumn());
  var raw = sheet.getRange(2, 1, sheet.getLastRow() - 1, lastCol).getValues();
  var out = [];
  for (var i = 0; i < raw.length; i++) {
    var r = raw[i];
    if (!r[0]) continue;
    var folderName = String(r[2] || '').trim();
    out.push({
      fileName: String(r[0] || '').trim(),
      url: String(r[1] || '').trim(),
      folderName: folderName,
      relativePath: String(r[3] || folderName).trim(),
      folderId: String(r[5] || '').trim(),
      mimeType: String(r[6] || '').trim()
    });
  }
  return out;
}

/**
 * 讀取 _DB_Schools_Index（相容舊版 3 欄與 v10.0 6 欄）。
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @return {Array<{schoolName:string, content:string, url:string, tabName:string, relativePath:string}>}
 */
function loadSchoolIndexRows_(ss) {
  var sheet = ss.getSheetByName(CONFIG.SHEETS.SCHOOLS_INDEX);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var lastCol = Math.max(3, sheet.getLastColumn());
  var raw = sheet.getRange(2, 1, sheet.getLastRow() - 1, lastCol).getValues();
  var out = [];
  for (var i = 0; i < raw.length; i++) {
    var r = raw[i];
    if (!r[0] && !r[1]) continue;
    out.push({
      schoolName: String(r[0] || '').trim(),
      content: String(r[1] || ''),
      url: String(r[2] || '').trim(),
      tabName: String(r[3] || '').trim(),
      relativePath: String(r[4] || '').trim()
    });
  }
  return out;
}

/**
 * 取得異常／未轉檔報表筆數。
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @return {number}
 */
function getUnindexedWarningCount_(ss) {
  var sheet = ss.getSheetByName(CONFIG.SHEETS.UNINDEXED_REPORT);
  if (!sheet) return 0;
  return Math.max(0, sheet.getLastRow() - 1);
}
