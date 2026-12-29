/**
 * CMU 管樂團譜務智慧搜尋系統 v10.0 — SearchEngine.gs
 *
 * 核心架構升級（解決 v9.0 Web App 只抓第一個連結的嚴重 Bug）：
 * 1. 所有搜尋統一先產出結構化物件（pieces[] 含所有總譜/分部獨立 URL、schoolMatches[] 含各校連結與摘要）。
 * 2. Web App 直接使用結構化 JSON 渲染每一個獨立按鈕連結。
 * 3. Google Sheets 使用安全的 buildRichTextFromResult() + appendLinkedLine_() 組裝 RichText，
 *    徹底杜絕 setLinkUrl(start, end, url) 的 start >= end 越界崩潰。
 * 4. 嚴格防線：NFKC 日文濁音正規化、作曲家分離不誤配、防樂器關鍵字誤配（如 clarinet concerto != Idol - Clarinet 3.pdf）。
 */

var INSTRUMENT_WORDS = [
  'piccolo', 'picc', 'flute', 'fl', 'oboe', 'ob', 'english horn', 'cor anglais',
  'bassoon', 'basson', 'bsn', 'contrabassoon', 'clarinet', 'cl', 'bass clarinet', 'bcl',
  'eb clarinet', 'alto clarinet', 'saxophone', 'sax', 'soprano sax', 'alto sax',
  'tenor sax', 'baritone sax', 'bari sax', 'horn', 'french horn', 'hn', 'hrn',
  'trumpet', 'trp', 'tpt', 'cornet', 'cnt', 'flugelhorn', 'trombone', 'tbn', 'trb',
  'bass trombone', 'euphonium', 'euph', 'baritone', 'bar', 'tuba', 'bass', 'string bass',
  'contrabass', 'double bass', 'timpani', 'timp', 'percussion', 'perc', 'mallet',
  'mallets', 'glockenspiel', 'xylophone', 'vibraphone', 'marimba', 'chimes', 'snare',
  'snare drum', 'bass drum', 'cymbal', 'cymbals', 'crash', 'suspended', 'tambourine',
  'triangle', 'harp', 'piano', 'keyboard', 'celesta', 'organ', 'drum set', 'drums',
  'score', 'full score', 'condensed score', 'conductor', 'cond', 'part', 'parts', 'pdf',
  '長笛', '短笛', '雙簧管', '低音管', '巴松管', '單簧管', '豎笛', '低音豎笛',
  '薩克斯風', '高音薩克斯風', '中音薩克斯風', '次中音薩克斯風', '上低音薩克斯風',
  '法國號', '圓號', '小號', '短號', '長號', '伸縮號', '上低音號', '低音號',
  '定音鼓', '打擊', '打擊樂', '鐵琴', '木琴', '馬林巴', '大鼓', '小鼓', '鈸',
  '豎琴', '鋼琴', '總譜', '指揮譜', '分譜', '樂譜'
];

var INSTRUMENT_WORD_SET = (function () {
  var map = {};
  for (var i = 0; i < INSTRUMENT_WORDS.length; i++) {
    map[normalizeText_(INSTRUMENT_WORDS[i])] = true;
  }
  return map;
})();

/**
 * 移除常見副檔名。
 * @param {string} name
 * @return {string}
 */
function stripFileExtension_(name) {
  return String(name || '').replace(/\.(pdf|sib|musx|mxl|musicxml|xml|mp3|wav|m4a|png|jpg|jpeg|zip|rar|xlsx|xls|docx|doc)$/i, '').trim();
}

/**
 * 移除檔名結尾的分部樂器編號後綴（如 "Idol - Clarinet 3" -> "Idol"、"First Suite Bb Trumpet 1" -> "First Suite"）。
 * @param {string} fileNameNoExt
 * @return {string}
 */
function stripInstrumentSuffix_(fileNameNoExt) {
  var s = normalizeText_(fileNameNoExt);
  if (!s) return '';

  // 優先處理 " - 樂器 [數字]" 形式
  var dashParts = s.split(/\s*-\s*/);
  if (dashParts.length >= 2) {
    var tail = dashParts[dashParts.length - 1].replace(/\s*(#\d+|\d+|i{1,3}|iv|v|a|b|bb|eb|f|c)\s*$/gi, '').trim();
    if (INSTRUMENT_WORD_SET[tail] || isInstrumentOrFileNoise_(tail)) {
      return dashParts.slice(0, dashParts.length - 1).join(' - ').trim();
    }
  }

  // 移除結尾的單字樂器+分部編號，例如 "idol clarinet 3" -> "idol"
  var sortedInst = INSTRUMENT_WORDS.slice().sort(function (a, b) { return b.length - a.length; });
  for (var i = 0; i < sortedInst.length; i++) {
    var w = sortedInst[i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    var re = new RegExp('\\s+' + w + '(\\s*(#|no\\.?)?\\s*\\d+[a-z]?|\\s+(bb|eb|f|c|i{1,3}|iv))?$', 'i');
    if (re.test(s)) {
      var stripped = s.replace(re, '').trim();
      if (stripped.length >= 2) {
        return stripped;
      }
    }
  }
  return s;
}

/**
 * 判斷某字串是否僅為樂器名稱／譜別／分部編號雜訊（不可獨立用於反向曲名比對）。
 * @param {string} text
 * @return {boolean}
 */
function isInstrumentOrFileNoise_(text) {
  var s = normalizeText_(text);
  if (!s) return true;
  if (INSTRUMENT_WORD_SET[s]) return true;
  // 如 "clarinet 3", "alto sax 1", "trumpet in bb 2", "horn in f 1&2", "flute 1,2"
  var stripped = s
    .replace(/\b(in\s+)?(bb|eb|f|c|ab|db)\b/gi, ' ')
    .replace(/\b(part|pts?|no\.?|all|only|ver\.?|version|arr\.?|full|condensed|score|conductor)\b/gi, ' ')
    .replace(/[0-9&,+/\-()\[\].]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!stripped) return true;
  if (INSTRUMENT_WORD_SET[stripped]) return true;
  return false;
}

/**
 * 將字串切為詞元並區分「樂器詞」與「核心識別詞」。
 * @param {string} text
 * @return {{allTokens: string[], coreTokens: string[]}}
 */
function analyzeQueryTokens_(text) {
  var norm = normalizeText_(text);
  if (!norm) return { allTokens: [], coreTokens: [] };
  var tokens = norm.split(/[\s\-_.,:;()\[\]/|]+/).filter(Boolean);
  var core = [];
  for (var i = 0; i < tokens.length; i++) {
    var tok = tokens[i];
    if (tok.length <= 1 && !/[\u3040-\u30ff\u3400-\u9fff]/.test(tok)) continue;
    if (INSTRUMENT_WORD_SET[tok]) continue;
    if (/^(in|of|the|for|and|a|an|bb|eb|no)$/.test(tok)) continue;
    core.push(tok);
  }
  return { allTokens: tokens, coreTokens: core };
}

/**
 * 自然排序比較器（讓 Clarinet 2 排在 Clarinet 10 前面）。
 */
function naturalCompare_(a, b) {
  return String(a || '').localeCompare(String(b || ''), 'zh-Hant', { numeric: true, sensitivity: 'base' });
}

/**
 * 計算單一檔案對 searchTitles + searchComposer 的匹配分數。
 * 嚴格保證：
 * - 未命中任何 title（titleScore === 0）時直接回傳 0，絕不因同作曲家誤配！
 * - 避免樂器關鍵字誤配（如 "clarinet concerto" 不誤中 "Idol - Clarinet 3.pdf"）。
 *
 * @param {{fileName:string, folderName:string, relativePath?:string}} row
 * @param {string[]} searchTitles
 * @param {string} searchComposer
 * @return {number}
 */
function scoreLibraryRow_(row, searchTitles, searchComposer) {
  var fileNameNorm = normalizeText_(row.fileName);
  var fNameNoExt = normalizeText_(stripFileExtension_(row.fileName));
  var coreFileName = stripInstrumentSuffix_(fNameNoExt);
  var folderMeta = parsePieceFolderMeta_(row.folderName);
  var folderNorm = normalizeText_(row.folderName);
  var folderClean = normalizeText_(folderMeta.cleanTitle);
  var relativePathNorm = normalizeText_(row.relativePath || row.folderName);

  // 供安全比對的曲名路徑（資料夾＋去除樂器後綴的核心檔名）
  var pieceSurface = (relativePathNorm + ' ' + folderClean + ' ' + coreFileName).trim();
  var fullPathNorm = (relativePathNorm + ' ' + fileNameNorm).trim();

  var titleScore = 0;

  for (var i = 0; i < searchTitles.length; i++) {
    var title = normalizeText_(searchTitles[i]);
    if (!title) continue;

    var tokInfo = analyzeQueryTokens_(title);
    var scoreForTitle = 0;

    // 1. 完整曲名命中安全曲名表面（避免 "Idol - Clarinet 3.pdf" 誤中 "clarinet concerto"）
    if (pieceSurface.indexOf(title) !== -1) {
      scoreForTitle += 50;
    } else if (fullPathNorm.indexOf(title) !== -1 && !isInstrumentOrFileNoise_(title)) {
      // 完整片語（如 "clarinet concerto"）真的完整出現在檔名裡才給分
      scoreForTitle += 50;
    }

    // 2. 檔名開頭精準命中
    if (coreFileName && coreFileName.indexOf(title) === 0) {
      scoreForTitle += 30;
    } else if (fNameNoExt.indexOf(title) === 0 && !isInstrumentOrFileNoise_(title)) {
      scoreForTitle += 30;
    }

    // 3. 資料夾名稱包含曲名
    if (folderNorm.indexOf(title) !== -1) {
      scoreForTitle += 20;
    }

    // 4. 反向短檔名匹配：禁止拿樂器字或 Score 當反向子字串！
    if (
      coreFileName &&
      coreFileName.length > 2 &&
      !isInstrumentOrFileNoise_(coreFileName) &&
      title.indexOf(coreFileName) !== -1
    ) {
      // 防護：若查詢含非樂器核心詞（如 concerto），而 coreFileName 沒包含它，則不得誤配
      var passesCoreGuard = true;
      if (tokInfo.coreTokens.length > 0 && title.indexOf(' ') !== -1) {
        var matchedCore = false;
        for (var c = 0; c < tokInfo.coreTokens.length; c++) {
          if (coreFileName.indexOf(tokInfo.coreTokens[c]) !== -1) {
            matchedCore = true;
            break;
          }
        }
        if (!matchedCore) passesCoreGuard = false;
      }
      if (passesCoreGuard) {
        scoreForTitle += 40;
      }
    }

    // 5. 反向資料夾乾淨曲名匹配（例：資料夾 [JP51-アイドル] 被英文/中文長曲名包含）
    if (
      folderClean &&
      folderClean.length > 2 &&
      !isInstrumentOrFileNoise_(folderClean) &&
      title.indexOf(folderClean) !== -1 &&
      scoreForTitle < 45
    ) {
      scoreForTitle += 45;
    }

    // 6. 曲號直接搜尋（如 "JP51" 或 "A01"）
    if (folderMeta.catalogCode && normalizeText_(folderMeta.catalogCode) === title) {
      scoreForTitle = Math.max(scoreForTitle, 90);
    }

    // 額外精準防護：若查詢有非樂器核心詞，但該檔案只有純樂器字命中（scoreForTitle 仍為 0），絕對保持 0
    if (scoreForTitle > titleScore) {
      titleScore = scoreForTitle;
    }
  }

  // 嚴禁單靠作曲家匹配！必須先命中曲名！
  if (titleScore === 0) {
    return 0;
  }

  var finalScore = titleScore;
  var composerNorm = normalizeText_(searchComposer);
  if (composerNorm) {
    var compTokens = composerNorm.split(/[\s,;/()]+/).filter(function (t) { return t.length > 2; });
    for (var k = 0; k < compTokens.length; k++) {
      if (fullPathNorm.indexOf(compTokens[k]) !== -1) {
        finalScore += 20;
        break;
      }
    }
  }

  return finalScore;
}

/**
 * 搜尋本團譜庫並依曲目資料夾群組化，Score.pdf / 總譜永遠置頂。
 * @param {Array} libraryRows
 * @param {string[]} searchTitles
 * @param {string} searchComposer
 * @return {Array}
 */
function searchLibraryGroups_(libraryRows, searchTitles, searchComposer) {
  var rows = libraryRows || [];
  var groups = {};
  var folderAllFiles = {}; // 預先建立同資料夾所有檔案索引（命中曲名後可完整列出總譜與分部！）
  var i;

  // 過濾純系統垃圾檔與未上傳之 .icloud 佔位檔（避免假性命中）
  for (i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (!r || !r.fileName) continue;
    if (typeof classifyLibraryJunkFile_ === 'function' && classifyLibraryJunkFile_(r.fileName) === 'SYSTEM_JUNK') {
      continue;
    }
    // .icloud 檔案仍不納入正常可用檔案清單（於報表提醒缺實體檔）
    if (typeof classifyLibraryJunkFile_ === 'function' && classifyLibraryJunkFile_(r.fileName) === 'ICLOUD_PLACEHOLDER') {
      continue;
    }

    // 若檔案位於分部子資料夾（如 01-Flute），以 relativePath 往前推算上層曲目資料夾名稱作群組顯示
    var groupFolderName = r.folderName || r.relativePath || '(未分類)';
    var fKey = r.folderId || groupFolderName;
    if (typeof isPartSubfolderName_ === 'function' && isPartSubfolderName_(r.folderName) && r.relativePath) {
      var pathParts = String(r.relativePath).split(/\s*\/\s*/).filter(Boolean);
      if (pathParts.length >= 2) {
        groupFolderName = pathParts[pathParts.length - 2];
        fKey = 'PARENT::' + groupFolderName;
      }
    }

    if (!folderAllFiles[fKey]) {
      folderAllFiles[fKey] = [];
    }
    folderAllFiles[fKey].push(r);

    var sc = scoreLibraryRow_(r, searchTitles, searchComposer);
    if (sc > CONFIG.LIMITS.MIN_MATCH_SCORE) {
      if (!groups[fKey]) {
        var meta = parsePieceFolderMeta_(groupFolderName);
        groups[fKey] = {
          key: fKey,
          catalogCode: meta.catalogCode,
          folderName: groupFolderName,
          relativePath: r.relativePath || groupFolderName,
          score: sc,
          directHitCount: 0
        };
      }
      groups[fKey].directHitCount += 1;
      if (sc > groups[fKey].score) {
        groups[fKey].score = sc;
      }
    }
  }

  var ranked = Object.keys(groups).map(function (k) { return groups[k]; });
  ranked.sort(function (a, b) {
    if (b.score !== a.score) return b.score - a.score;
    return naturalCompare_(a.folderName, b.folderName);
  });

  var topGroups = ranked.slice(0, CONFIG.LIMITS.MAX_PIECES);
  var results = [];

  for (i = 0; i < topGroups.length; i++) {
    var g = topGroups[i];
    var allInFolder = folderAllFiles[g.key] || [];
    var seenUrl = {};
    var deduped = [];
    var hasScore = false;
    var hasPlayablePdf = false;

    for (var j = 0; j < allInFolder.length; j++) {
      var item = allInFolder[j];
      var dedupKey = (item.url || '') + '::' + normalizeText_(item.fileName);
      if (seenUrl[dedupKey]) continue;
      seenUrl[dedupKey] = true;
      var itemIsScore = isScoreFileName_(item.fileName);
      if (itemIsScore) hasScore = true;
      if (/\.pdf$/i.test(String(item.fileName || ''))) hasPlayablePdf = true;
      deduped.push({
        name: item.fileName,
        url: isSafeHttpUrl_(item.url) ? item.url : '',
        isScore: itemIsScore,
        mimeType: item.mimeType || ''
      });
    }

    // Score / 總譜永遠置頂，譜況.txt 排最後，其餘依自然順序排序
    deduped.sort(function (a, b) {
      if (a.isScore !== b.isScore) return a.isScore ? -1 : 1;
      var aNote = /譜況\.txt$/i.test(a.name || '');
      var bNote = /譜況\.txt$/i.test(b.name || '');
      if (aNote !== bNote) return aNote ? 1 : -1;
      return naturalCompare_(a.name, b.name);
    });

    var totalFiles = deduped.length;
    var limitedFiles = deduped.slice(0, CONFIG.LIMITS.MAX_FILES_PER_PIECE);

    results.push({
      catalogCode: g.catalogCode,
      folderName: g.folderName,
      relativePath: g.relativePath,
      score: g.score,
      hasScore: hasScore,
      hasPlayablePdf: hasPlayablePdf,
      totalFiles: totalFiles,
      truncatedCount: Math.max(0, totalFiles - limitedFiles.length),
      files: limitedFiles
    });
  }

  return results;
}

/**
 * 搜尋外校譜單（_DB_Schools_Index），支援多別名比對並回傳摘要 snippet 與連結。
 * @param {Array} schoolRows
 * @param {string[]} searchTitles
 * @return {Array<{schoolName:string, tabName:string, snippet:string, url:string, matchedTitle:string}>}
 */
function searchSchools_(schoolRows, searchTitles) {
  var rows = schoolRows || [];
  var hits = [];
  var seen = {};

  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (!r || !r.content) continue;
    var contentStr = String(r.content);
    var normContent = contentStr.normalize('NFKC').toLowerCase();

    var matchedTitle = '';
    var matchIdx = -1;
    for (var j = 0; j < searchTitles.length; j++) {
      var t = normalizeText_(searchTitles[j]);
      if (!t || t.length < 2 || isInstrumentOrFileNoise_(t)) continue;
      var idx = normContent.indexOf(t);
      if (idx !== -1) {
        matchedTitle = searchTitles[j];
        matchIdx = idx;
        break;
      }
    }

    if (matchIdx === -1) continue;

    // 擷取命中段落摘要（盡量以整行為主）
    var lines = contentStr.split(/\r?\n/);
    var snippet = '';
    var normTarget = normalizeText_(matchedTitle);
    for (var l = 0; l < lines.length; l++) {
      if (normalizeText_(lines[l]).indexOf(normTarget) !== -1) {
        snippet = lines[l].trim();
        break;
      }
    }
    if (!snippet) {
      var start = Math.max(0, matchIdx - 25);
      snippet = contentStr.slice(start, start + CONFIG.LIMITS.MAX_SNIPPET_LENGTH).trim();
    }
    if (snippet.length > CONFIG.LIMITS.MAX_SNIPPET_LENGTH) {
      snippet = snippet.slice(0, CONFIG.LIMITS.MAX_SNIPPET_LENGTH) + '…';
    }

    var dedupKey = (r.schoolName || '') + '::' + (r.url || '') + '::' + (r.tabName || '');
    if (seen[dedupKey]) continue;
    seen[dedupKey] = true;

    hits.push({
      schoolName: r.schoolName || '未命名外校譜單',
      tabName: r.tabName || '',
      snippet: snippet,
      url: isSafeHttpUrl_(r.url) ? r.url : '',
      matchedTitle: matchedTitle
    });

    if (hits.length >= CONFIG.LIMITS.MAX_SCHOOL_MATCHES) {
      break;
    }
  }

  return hits;
}

/**
 * 統一結構化搜尋入口（供 Web App 與 Google Sheets 共用！）。
 *
 * @param {string} query
 * @param {{
 *   useAI?: boolean,
 *   includeSchools?: boolean,
 *   libraryRows?: Array,
 *   schoolRows?: Array,
 *   unindexedCount?: number,
 *   libraryLastUpdated?: string,
 *   schoolsLastUpdated?: string
 * }=} options
 * @return {Object} 結構化搜尋結果
 */
function searchStructured(query, options) {
  var startMs = Date.now();
  var opts = options || {};
  var rawQuery = String(query || '').trim();
  var useAI = opts.useAI !== false;
  var includeSchools = Boolean(opts.includeSchools);

  var ss = null;
  var props = getScriptPropertiesSafe_();
  if ((!opts.libraryRows || !opts.schoolRows) && typeof SpreadsheetApp !== 'undefined') {
    ss = SpreadsheetApp.getActiveSpreadsheet();
  }

  var libRows = opts.libraryRows || (ss ? loadLibraryIndexRows_(ss) : []);
  var schoolRows = opts.schoolRows || (ss ? loadSchoolIndexRows_(ss) : []);
  var unindexedCount = (typeof opts.unindexedCount === 'number')
    ? opts.unindexedCount
    : (ss ? getUnindexedWarningCount_(ss) : 0);
  var libUpdated = opts.libraryLastUpdated || (props ? (props.getProperty(CONFIG.PROPS.LIB_LAST_UPDATED) || '') : '');
  var schoolsUpdated = opts.schoolsLastUpdated || (props ? (props.getProperty(CONFIG.PROPS.SCHOOLS_LAST_UPDATED) || '') : '');

  if (!rawQuery) {
    return {
      query: '',
      status: 'empty',
      statusLabel: '請輸入曲名',
      aiUsed: false,
      aiSource: 'disabled',
      aiModel: getGeminiModel(),
      aiWarning: '',
      aliases: [],
      composer: '',
      pieces: [],
      schoolMatches: [],
      unindexedWarningCount: unindexedCount,
      searchedSchools: false,
      libraryLastUpdated: libUpdated,
      schoolsLastUpdated: schoolsUpdated,
      elapsedMs: Date.now() - startMs
    };
  }

  // 取得別名與作曲家（AI 或本地小字典降級）
  var aliasInfo;
  if (useAI) {
    aliasInfo = getAliasesFromGemini(rawQuery);
  } else {
    var localOnly = getLocalFallbackAliases_(rawQuery);
    aliasInfo = {
      titles: localOnly.titles,
      composer: localOnly.composer,
      source: 'disabled',
      model: getGeminiModel(),
      warning: ''
    };
  }

  var pieces = searchLibraryGroups_(libRows, aliasInfo.titles, aliasInfo.composer);
  var shouldSearchSchools = includeSchools || pieces.length === 0;
  var schoolMatches = shouldSearchSchools ? searchSchools_(schoolRows, aliasInfo.titles) : [];

  var status = 'not_found';
  var statusLabel = '無結果';
  if (pieces.length > 0) {
    status = 'found';
    statusLabel = '本團擁有';
  } else if (schoolMatches.length > 0) {
    status = 'school_found';
    statusLabel = '需外借';
  }

  return {
    query: rawQuery,
    status: status,
    statusLabel: statusLabel,
    aiUsed: useAI,
    aiSource: aliasInfo.source,
    aiModel: aliasInfo.model,
    aiWarning: aliasInfo.warning || '',
    aliases: aliasInfo.titles,
    composer: aliasInfo.composer,
    pieces: pieces,
    schoolMatches: schoolMatches,
    unindexedWarningCount: unindexedCount,
    searchedSchools: shouldSearchSchools,
    libraryLastUpdated: libUpdated,
    schoolsLastUpdated: schoolsUpdated,
    elapsedMs: Date.now() - startMs
  };
}

/**
 * Web App 單首搜尋 API（回傳完整結構化 JSON，含每個檔案獨立連結！）。
 * @param {string} query
 * @param {Object=} options
 * @return {Object}
 */
function searchForWeb(query, options) {
  return searchStructured(query, options || {});
}

/**
 * Web App 批量搜尋 API（支援換行分隔多首曲目，預先載入索引避免重複讀表）。
 * @param {string} inputText
 * @param {Object=} options
 * @return {{items: Array, summary: {total:number, owned:number, schoolOnly:number, notFound:number}}}
 */
function searchBatchForWeb(inputText, options) {
  var opts = Object.assign({}, options || {});
  var lines = String(inputText || '')
    .split(/\r?\n/)
    .map(function (s) { return s.trim(); })
    .filter(Boolean);

  if (!opts.libraryRows && typeof SpreadsheetApp !== 'undefined') {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    opts.libraryRows = loadLibraryIndexRows_(ss);
    opts.schoolRows = loadSchoolIndexRows_(ss);
    opts.unindexedCount = getUnindexedWarningCount_(ss);
  }

  var items = [];
  var summary = { total: lines.length, owned: 0, schoolOnly: 0, notFound: 0 };

  for (var i = 0; i < lines.length; i++) {
    var res = searchStructured(lines[i], opts);
    items.push(res);
    if (res.status === 'found') summary.owned += 1;
    else if (res.status === 'school_found') summary.schoolOnly += 1;
    else summary.notFound += 1;
  }

  return { items: items, summary: summary };
}

/**
 * 安全建立 RichText 片段紀錄（杜絕 start >= end 越界崩潰）。
 * @param {Array<{text:string, url:string, bold?:boolean}>} segments
 * @return {{fullText: string, links: Array<{start:number, end:number, url:string}>, bolds: Array<{start:number, end:number}>}}
 */
function buildRichTextPlan_(result) {
  var segments = [];
  var pushLine = function (text, url, bold) {
    if (!text) return;
    segments.push({ text: String(text), url: isSafeHttpUrl_(url) ? String(url) : '', bold: Boolean(bold) });
    segments.push({ text: '\n', url: '', bold: false });
  };

  if (!result || result.status === 'empty') {
    pushLine('請輸入曲名', '', true);
  } else {
    var header = '【' + result.statusLabel + '】' + result.query;
    if (result.composer) header += '（' + result.composer + '）';
    pushLine(header, '', true);

    if (result.pieces && result.pieces.length > 0) {
      for (var i = 0; i < result.pieces.length; i++) {
        var p = result.pieces[i];
        var folderLine = '📁 ' + p.folderName + (p.hasScore ? '' : ' ⚠️ 缺總譜');
        pushLine(folderLine, '', true);

        for (var j = 0; j < p.files.length; j++) {
          var f = p.files[j];
          var icon = f.isScore ? '⭐ ' : '📄 ';
          pushLine('  ↳ ' + icon + f.name, f.url, f.isScore);
        }
        if (p.truncatedCount > 0) {
          pushLine('  … 其餘 ' + p.truncatedCount + ' 個檔案請至 Web App 查看', '', false);
        }
      }
    }

    if (result.schoolMatches && result.schoolMatches.length > 0) {
      pushLine('🏫 外校譜單參考（最多 ' + CONFIG.LIMITS.MAX_SCHOOL_MATCHES + ' 筆）：', '', true);
      for (var s = 0; s < result.schoolMatches.length; s++) {
        var sm = result.schoolMatches[s];
        var sLabel = '  ↳ ' + sm.schoolName + (sm.snippet ? ' — ' + sm.snippet : '');
        pushLine(sLabel, sm.url, false);
      }
    }

    if (result.status === 'not_found') {
      pushLine('查無本團館藏與外校譜單紀錄。', '', false);
      if (result.unindexedWarningCount > 0) {
        pushLine('⚠️ 提醒：有 ' + result.unindexedWarningCount + ' 筆未轉檔或異常項目（詳見 _DB_Unindexed_Report）。', '', false);
      }
    }

    if (result.aiWarning) {
      pushLine('ℹ️ ' + result.aiWarning, '', false);
    }
  }

  // 組裝並精確計算 UTF-16 字元索引（完全對應 GAS RichTextValueBuilder）
  var fullText = '';
  var links = [];
  var bolds = [];
  for (var k = 0; k < segments.length; k++) {
    var seg = segments[k];
    // 最後一行去掉多餘換行
    if (k === segments.length - 1 && seg.text === '\n') continue;
    var start = fullText.length;
    fullText += seg.text;
    var end = fullText.length;
    if (end > start) {
      if (seg.url) links.push({ start: start, end: end, url: seg.url });
      if (seg.bold) bolds.push({ start: start, end: end });
    }
  }

  return { fullText: fullText, links: links, bolds: bolds };
}

/**
 * 將結構化搜尋結果安全轉換為 Google Sheets RichTextValue。
 * 絕對驗證 0 <= start < end <= fullText.length，徹底根除「無效的引數」錯誤。
 * @param {Object} result
 * @return {GoogleAppsScript.Spreadsheet.RichTextValue}
 */
function buildRichTextFromResult(result) {
  var plan = buildRichTextPlan_(result);
  var builder = SpreadsheetApp.newRichTextValue().setText(plan.fullText);
  var boldStyle = SpreadsheetApp.newTextStyle().setBold(true).build();
  var maxLen = plan.fullText.length;

  for (var i = 0; i < plan.bolds.length; i++) {
    var b = plan.bolds[i];
    if (b.start >= 0 && b.end > b.start && b.end <= maxLen) {
      builder.setTextStyle(b.start, b.end, boldStyle);
    }
  }
  for (var j = 0; j < plan.links.length; j++) {
    var lnk = plan.links[j];
    if (lnk.start >= 0 && lnk.end > lnk.start && lnk.end <= maxLen && isSafeHttpUrl_(lnk.url)) {
      builder.setLinkUrl(lnk.start, lnk.end, lnk.url);
    }
  }
  return builder.build();
}

/**
 * 單首搜尋（相容試算表 E2 輸入、E4 狀態、E5 結果 RichText）。
 */
function performSingleSearch() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = getMainSheet_(ss);
  var query = String(sheet.getRange(CONFIG.CELLS.SINGLE_QUERY).getValue() || '').trim();
  var statusCell = sheet.getRange(CONFIG.CELLS.SINGLE_STATUS);
  var resultCell = sheet.getRange(CONFIG.CELLS.SINGLE_RESULT);

  if (!query) {
    statusCell.setValue('請輸入曲名');
    resultCell.setValue('');
    return;
  }

  statusCell.setValue('🔍 搜尋中...');
  SpreadsheetApp.flush();

  var result = searchStructured(query, { useAI: true, includeSchools: false });
  statusCell.setValue(result.statusLabel);
  resultCell.setRichTextValue(buildRichTextFromResult(result));
}

/**
 * 批量搜尋（讀取 B2+ 曲目清單，結果輸出至 C2+）。
 */
function performBatchSearch() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = getMainSheet_(ss);
  var lastRow = sheet.getLastRow();
  if (lastRow < CONFIG.CELLS.BATCH_START_ROW) return;

  var numRows = lastRow - CONFIG.CELLS.BATCH_START_ROW + 1;
  var queries = sheet.getRange(CONFIG.CELLS.BATCH_START_ROW, CONFIG.CELLS.BATCH_INPUT_COL, numRows, 1).getValues();
  var libRows = loadLibraryIndexRows_(ss);
  var schoolRows = loadSchoolIndexRows_(ss);
  var unindexedCount = getUnindexedWarningCount_(ss);

  var outRichTexts = [];
  for (var i = 0; i < queries.length; i++) {
    var q = String(queries[i][0] || '').trim();
    if (!q) {
      outRichTexts.push([SpreadsheetApp.newRichTextValue().setText('').build()]);
      continue;
    }
    var res = searchStructured(q, {
      useAI: true,
      includeSchools: false,
      libraryRows: libRows,
      schoolRows: schoolRows,
      unindexedCount: unindexedCount
    });
    outRichTexts.push([buildRichTextFromResult(res)]);
  }

  sheet.getRange(CONFIG.CELLS.BATCH_START_ROW, CONFIG.CELLS.BATCH_OUTPUT_COL, outRichTexts.length, 1)
    .setRichTextValues(outRichTexts);
}
