/**
 * CMU 管樂團譜務智慧搜尋系統 v10.0 — GeminiClient.gs
 *
 * 修正歷史問題：
 * - 預設使用現行穩定版 gemini-2.5-flash（可透過 Script Properties 覆寫）。
 * - 使用 x-goog-api-key HTTP header 傳遞金鑰，避免金鑰出現在 URL 日誌。
 * - 使用 responseMimeType: "application/json" + responseSchema 強制輸出結構化 JSON。
 * - 程式層再次強制過濾，嚴禁作曲家姓名混入 titles。
 * - 內建 CacheService 快取、checkAvailableModels() 診斷函式、以及無 Key/HTTP 異常時之本地小字典降級。
 */

var LOCAL_ALIAS_DICTIONARY = [
  { titles: ['來自莫道克的最後一封信', '莫道克', 'マードックからの最後の手紙', 'The Last Letter from Murdoch', 'Last Letter from Murdoch'], composer: '樽屋雅徳' },
  { titles: ['アイドル', 'Idol', '偶像', '我推的孩子'], composer: 'Ayase' },
  { titles: ['First Suite in Eb', 'First Suite in E-flat', '第一組曲', '降E大調第一組曲', 'First Suite'], composer: 'Gustav Holst' },
  { titles: ['Second Suite in F', '第二組曲', 'F大調第二組曲'], composer: 'Gustav Holst' },
  { titles: ['寶島', 'Takarajima', '宝島'], composer: '和泉宏隆' },
  { titles: ['El Camino Real', '王者之道', '皇家大道'], composer: 'Alfred Reed' },
  { titles: ['Armenian Dances', '亞美尼亞舞曲'], composer: 'Alfred Reed' },
  { titles: ['Sing, Sing, Sing', 'Sing Sing Sing', '唱唱唱'], composer: 'Louis Prima' },
  { titles: ['夜に駆ける', '向夜晚奔去', 'Racing into the Night'], composer: 'Ayase' },
  { titles: ['紅蓮華', 'Gurenge', '鬼滅之刃'], composer: '草野華余子' },
  { titles: ['神隱少女', '千と千尋の神隠し', 'Spirited Away'], composer: '久石讓' },
  { titles: ['霍爾的移動城堡', 'ハウルの動く城', 'Howl\'s Moving Castle'], composer: '久石讓' },
  { titles: ['龍貓', 'となりのトトロ', 'My Neighbor Totoro'], composer: '久石讓' },
  { titles: ['魔法公主', 'もののけ姫', 'Princess Mononoke'], composer: '久石讓' },
  { titles: ['魔笛', 'The Magic Flute', 'Die Zauberflote', 'Die Zauberflöte'], composer: 'Wolfgang Amadeus Mozart' },
  { titles: ['威風凜凜', '威風堂々', 'Pomp and Circumstance'], composer: 'Edward Elgar' },
  { titles: ['拉德茨基進行曲', 'Radetzky March', 'ラデツキー行進曲'], composer: 'Johann Strauss' },
  { titles: ['查爾達斯', 'Czardas', 'Csárdás', 'Csardas'], composer: 'Vittorio Monti' },
  { titles: ['天堂與地獄', 'Orpheus in the Underworld', '天国と地獄'], composer: 'Jacques Offenbach' },
  { titles: ['藍色狂想曲', 'Rhapsody in Blue'], composer: 'George Gershwin' },
  { titles: ['西城故事', 'West Side Story'], composer: 'Leonard Bernstein' },
  { titles: ['星際大戰', 'Star Wars'], composer: 'John Williams' },
  { titles: ['哈利波特', 'Harry Potter'], composer: 'John Williams' },
  { titles: ['不可能的任務', 'Mission Impossible', 'Mission: Impossible'], composer: 'Lalo Schifrin' },
  { titles: ['殘酷天使的行動綱領', '残酷な天使のテーゼ', 'Cruel Angel\'s Thesis'], composer: '佐藤英敏' },
  { titles: ['群青', 'Gunjou', 'Gunjo'], composer: 'Ayase' },
  { titles: ['怪獸的花唄', '怪獣の花唄', 'Kaiju no Hanauta'], composer: 'Vaundy' }
];

/**
 * 解析 Gemini 回傳文字（相容可能夾帶 Markdown code fence 的情況）。
 * @param {string} rawText
 * @return {Object|null}
 */
function parseGeminiJsonText_(rawText) {
  if (!rawText) return null;
  var text = String(rawText).trim();
  // 移除 ```json ... ```
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  try {
    return JSON.parse(text);
  } catch (e) {
    // 嘗試擷取第一個 {...} 區塊
    var start = text.indexOf('{');
    var end = text.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(text.slice(start, end + 1));
      } catch (e2) {
        return null;
      }
    }
    return null;
  }
}

/**
 * 清理並強制分離 titles 與 composer：
 * 1. 保留原始輸入曲名（放第一位）。
 * 2. NFKC 去重。
 * 3. 若 titles 中出現作曲家全名，強制剔除，避免同作曲家誤配。
 * @param {Object|null} payload
 * @param {string} inputName
 * @return {{titles: string[], composer: string}}
 */
function sanitizeAliasPayload_(payload, inputName) {
  var original = String(inputName || '').trim();
  var composer = '';
  var rawTitles = [];

  if (payload && typeof payload === 'object') {
    if (typeof payload.composer === 'string') {
      composer = payload.composer.trim();
    }
    if (Array.isArray(payload.titles)) {
      rawTitles = payload.titles;
    }
  }

  var normComposer = normalizeText_(composer);
  var composerParts = normComposer
    ? normComposer.split(/[\s,;/()]+/).filter(function (p) { return p.length >= 3; })
    : [];

  var seen = {};
  var cleanedTitles = [];

  var pushTitle = function (candidate, isOriginal) {
    var s = String(candidate || '').trim();
    if (!s) return;
    var norm = normalizeText_(s);
    if (!norm) return;

    // 嚴格防線：非原始輸入時，絕不讓作曲家姓名混入 titles
    if (!isOriginal && normComposer) {
      if (norm === normComposer) return;
      // 若候選詞恰好等於作曲家姓或名（例如只有 "Holst" 或 "Reed" 或 "久石讓"），剔除
      if (composerParts.indexOf(norm) !== -1) return;
    }
    // 剔除純樂器單字或單純檔案字眼
    if (!isOriginal && typeof isInstrumentOrFileNoise_ === 'function' && isInstrumentOrFileNoise_(norm)) {
      return;
    }
    if (seen[norm]) return;
    seen[norm] = true;
    cleanedTitles.push(s);
  };

  pushTitle(original, true);
  for (var i = 0; i < rawTitles.length; i++) {
    pushTitle(rawTitles[i], false);
  }

  return {
    titles: cleanedTitles.slice(0, 12),
    composer: composer
  };
}

/**
 * 本地別名小字典查詢（當無 API Key、配額用盡或 HTTP 非 200 時的無縫降級）。
 * @param {string} inputName
 * @return {{titles: string[], composer: string, matchedDict: boolean}}
 */
function getLocalFallbackAliases_(inputName) {
  var normInput = normalizeText_(inputName);
  if (!normInput) {
    return { titles: [], composer: '', matchedDict: false };
  }

  for (var i = 0; i < LOCAL_ALIAS_DICTIONARY.length; i++) {
    var entry = LOCAL_ALIAS_DICTIONARY[i];
    for (var j = 0; j < entry.titles.length; j++) {
      var aliasNorm = normalizeText_(entry.titles[j]);
      if (aliasNorm === normInput || (normInput.length >= 3 && aliasNorm.indexOf(normInput) !== -1) ||
          (aliasNorm.length >= 3 && normInput.indexOf(aliasNorm) !== -1)) {
        var sanitized = sanitizeAliasPayload_(entry, inputName);
        sanitized.matchedDict = true;
        return sanitized;
      }
    }
  }

  return {
    titles: [String(inputName).trim()],
    composer: '',
    matchedDict: false
  };
}

/**
 * 計算快取鍵值（避免超過 CacheService 250 字元鍵長上限）。
 */
function buildAliasCacheKey_(model, inputName) {
  var norm = normalizeText_(inputName);
  var hash = norm;
  if (typeof Utilities !== 'undefined' && Utilities.computeDigest) {
    var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, model + '::' + norm);
    hash = digest.map(function (b) {
      var v = (b < 0 ? b + 256 : b).toString(16);
      return v.length === 1 ? '0' + v : v;
    }).join('');
  }
  return 'alias_v10_' + model.slice(0, 20) + '_' + hash.slice(0, 48);
}

/**
 * 透過 Gemini 2.5 Flash 取得曲目的中/英/日別名與作曲家（嚴格分離）。
 * 任何錯誤（缺 Key / 404 / 429 / 逾時 / JSON 解析失敗）都會安全降級至本地小字典。
 *
 * @param {string} inputName
 * @param {{forceRefresh?: boolean}=} options
 * @return {{titles: string[], composer: string, source: 'gemini'|'cache'|'fallback', model: string, warning: string}}
 */
function getAliasesFromGemini(inputName, options) {
  var opts = options || {};
  var query = String(inputName || '').trim();
  var model = getGeminiModel();

  if (!query) {
    return { titles: [], composer: '', source: 'fallback', model: model, warning: '' };
  }

  var cache = (typeof CacheService !== 'undefined' && CacheService.getScriptCache)
    ? CacheService.getScriptCache()
    : null;
  var cacheKey = buildAliasCacheKey_(model, query);

  if (cache && !opts.forceRefresh) {
    var cachedRaw = cache.get(cacheKey);
    if (cachedRaw) {
      try {
        var cachedObj = JSON.parse(cachedRaw);
        return {
          titles: cachedObj.titles || [query],
          composer: cachedObj.composer || '',
          source: 'cache',
          model: model,
          warning: ''
        };
      } catch (e) {
        // 忽略損壞的快取
      }
    }
  }

  var apiKey = getApiKey();
  if (!apiKey) {
    var noKeyFb = getLocalFallbackAliases_(query);
    return {
      titles: noKeyFb.titles,
      composer: noKeyFb.composer,
      source: 'fallback',
      model: model,
      warning: '尚未設定 Gemini API Key，已自動使用本地別名規則降級搜尋。'
    };
  }

  if (typeof UrlFetchApp === 'undefined') {
    var envFb = getLocalFallbackAliases_(query);
    return {
      titles: envFb.titles,
      composer: envFb.composer,
      source: 'fallback',
      model: model,
      warning: '非 Apps Script 執行環境，已改用本地別名規則。'
    };
  }

  var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
  var promptText =
    '你是台灣大學管樂團的專業譜務助理。請針對以下輸入的樂曲名稱，提供常見的繁體中文、英文、日文譯名、原文名與簡稱，並獨立填寫作曲家姓名。\n' +
    '嚴格規則：\n' +
    '1. titles 陣列只能放「樂曲名稱／別名／譯名」，絕對禁止放入作曲家或編曲家姓名！\n' +
    '2. 不要放入樂器名稱（如 Clarinet, Flute, Score, PDF）。\n' +
    '3. 若不確定作曲家，composer 留空字串 ""。\n' +
    '4. 最多提供 8 個最精準的曲名。\n' +
    '輸入曲名：' + query;

  var requestBody = {
    contents: [
      {
        role: 'user',
        parts: [{ text: promptText }]
      }
    ],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          titles: {
            type: 'ARRAY',
            items: { type: 'STRING' }
          },
          composer: {
            type: 'STRING'
          }
        },
        required: ['titles', 'composer']
      }
    }
  };

  try {
    var resp = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      headers: {
        'x-goog-api-key': apiKey
      },
      payload: JSON.stringify(requestBody),
      muteHttpExceptions: true
    });

    var code = resp.getResponseCode();
    var bodyText = resp.getContentText();

    if (code !== 200) {
      var httpFb = getLocalFallbackAliases_(query);
      return {
        titles: httpFb.titles,
        composer: httpFb.composer,
        source: 'fallback',
        model: model,
        warning: 'Gemini API 回傳 HTTP ' + code + '（模型：' + model + '），已自動降級為本地搜尋。'
      };
    }

    var envelope = JSON.parse(bodyText);
    var text = envelope &&
      envelope.candidates &&
      envelope.candidates[0] &&
      envelope.candidates[0].content &&
      envelope.candidates[0].content.parts &&
      envelope.candidates[0].content.parts[0] &&
      envelope.candidates[0].content.parts[0].text;

    var parsed = parseGeminiJsonText_(text);
    if (!parsed) {
      var parseFb = getLocalFallbackAliases_(query);
      return {
        titles: parseFb.titles,
        composer: parseFb.composer,
        source: 'fallback',
        model: model,
        warning: 'Gemini 回傳格式無法解析為 JSON，已自動降級為本地搜尋。'
      };
    }

    var sanitized = sanitizeAliasPayload_(parsed, query);
    // 若本地小字典有已知對應譯名且 AI 剛好漏掉，順手補齊去重
    var localBoost = getLocalFallbackAliases_(query);
    if (localBoost.matchedDict) {
      var merged = sanitizeAliasPayload_({
        titles: sanitized.titles.concat(localBoost.titles),
        composer: sanitized.composer || localBoost.composer
      }, query);
      sanitized = merged;
    }

    if (cache) {
      try {
        cache.put(cacheKey, JSON.stringify(sanitized), CONFIG.LIMITS.AI_CACHE_TTL_SEC);
      } catch (cacheErr) {
        // 快取失敗不阻斷搜尋
      }
    }

    return {
      titles: sanitized.titles,
      composer: sanitized.composer,
      source: 'gemini',
      model: model,
      warning: ''
    };
  } catch (err) {
    var netFb = getLocalFallbackAliases_(query);
    return {
      titles: netFb.titles,
      composer: netFb.composer,
      source: 'fallback',
      model: model,
      warning: '呼叫 Gemini API 失敗（' + err + '），已自動降級為本地搜尋。'
    };
  }
}

/**
 * 診斷函式：查詢目前 API Key 可使用的 generateContent Gemini 模型清單。
 * 協助排除歷史上反覆發生的 404 模型失效問題。
 * @return {{ok: boolean, currentModel: string, hasCurrentModel: boolean, models: string[], message: string}}
 */
function checkAvailableModels() {
  var currentModel = getGeminiModel();
  var apiKey = getApiKey();
  if (!apiKey) {
    return {
      ok: false,
      currentModel: currentModel,
      hasCurrentModel: false,
      models: [],
      message: '尚未設定 Gemini API Key，請先由選單「設定 Gemini API Key」填入。'
    };
  }

  try {
    var resp = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models', {
      method: 'get',
      headers: {
        'x-goog-api-key': apiKey
      },
      muteHttpExceptions: true
    });
    var code = resp.getResponseCode();
    if (code !== 200) {
      return {
        ok: false,
        currentModel: currentModel,
        hasCurrentModel: false,
        models: [],
        message: '查詢模型失敗（HTTP ' + code + '）。請確認 API Key 是否有效或未遭撤銷。'
      };
    }

    var data = JSON.parse(resp.getContentText());
    var models = (data.models || [])
      .filter(function (m) {
        return Array.isArray(m.supportedGenerationMethods) &&
          m.supportedGenerationMethods.indexOf('generateContent') !== -1 &&
          /^models\/gemini/i.test(m.name || '');
      })
      .map(function (m) { return String(m.name).replace(/^models\//, ''); })
      .sort();

    var hasCurrent = models.indexOf(currentModel) !== -1;
    var summary = '目前設定模型：' + currentModel + (hasCurrent ? '（可用 ✅）' : '（不在此金鑰可用清單中 ⚠️）') +
      '\n可用 Gemini 模型（共 ' + models.length + ' 個）：\n' +
      models.slice(0, 20).join('\n');

    return {
      ok: true,
      currentModel: currentModel,
      hasCurrentModel: hasCurrent,
      models: models,
      message: summary
    };
  } catch (err) {
    return {
      ok: false,
      currentModel: currentModel,
      hasCurrentModel: false,
      models: [],
      message: '診斷過程發生例外：' + err
    };
  }
}
