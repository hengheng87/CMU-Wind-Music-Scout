/* ============================================================================
   CMU 管樂譜庫 v11.0 — search.js
   Sub-10ms live filtering, NFKC Japanese dakuten & curly-quote normalization,
   composer/title separation, instrument-keyword pollution guard, batch matcher.
   ============================================================================ */
(function (global) {
  'use strict';

  var SERIES_GROUPS = [
    '全部', 'A–Z', 'NB系列', 'JP日文', 'JH久石讓', 'CH中文', '風情畫', '協奏曲', '打擊/重奏', '其他'
  ];

  var STATUS_FILTERS = [
    { id: 'all', label: '全部' },
    { id: 'has_score', label: '⭐ 有總譜' },
    { id: 'missing_score', label: '⚠️ 缺總譜' },
    { id: 'icloud', label: '☁️ .icloud 異常' }
  ];

  // Key matches schema_v11.md INSTRUMENTS enum ("Bass" displayed as "Bass/Tuba")
  var INSTRUMENT_FILTERS = [
    { id: 'Flute', label: 'Flute' },
    { id: 'Oboe', label: 'Oboe' },
    { id: 'Clarinet', label: 'Clarinet' },
    { id: 'Sax', label: 'Sax' },
    { id: 'Bassoon', label: 'Bassoon' },
    { id: 'Horn', label: 'Horn' },
    { id: 'Trumpet', label: 'Trumpet' },
    { id: 'Trombone', label: 'Trombone' },
    { id: 'Euphonium', label: 'Euphonium' },
    { id: 'Bass', label: 'Bass/Tuba' },
    { id: 'Percussion', label: 'Percussion' }
  ];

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

  var SIMP_TO_TRAD = {
    '乐': '樂', '谱': '譜', '风': '風', '龙': '龍', '宫': '宮', '让': '讓',
    '爱': '愛', '梦': '夢', '选': '選', '协': '協', '组': '組', '响': '響',
    '号': '號', '长': '長', '传': '傳', '记': '記', '兰': '蘭', '飞': '飛',
    '华': '華', '团': '團', '师': '師', '声': '聲', '钟': '鐘', '铁': '鐵',
    '竖': '豎', '双': '雙', '单': '單', '萨': '薩', '简': '簡', '听': '聽',
    '灵': '靈', '欢': '歡', '庆': '慶', '节': '節', '圣': '聖', '诞': '誕',
    '贝': '貝', '门': '門', '蓝': '藍', '绿': '綠', '云': '雲', '电': '電',
    '时': '時', '间': '間', '来': '來', '这': '這', '个': '個', '们': '們',
    '实': '實', '战': '戰', '学': '學', '东': '東', '车': '車', '过': '過',
    '进': '進', '远': '遠', '边': '邊', '动': '動', '关': '關', '开': '開',
    '见': '見', '现': '現', '语': '語', '话': '話', '读': '讀', '写': '寫',
    '谁': '誰', '满': '滿', '温': '溫', '泽': '澤', '岛': '島', '岭': '嶺',
    '阳': '陽', '阴': '陰', '陆': '陸', '险': '險', '际': '際', '随': '隨',
    '隐': '隱', '难': '難', '离': '離', '鸟': '鳥', '鸣': '鳴', '鱼': '魚',
    '鲜': '鮮', '齐': '齊', '亚': '亞', '国': '國', '对': '對', '发': '發',
    '无': '無', '归': '歸', '岁': '歲', '画': '畫', '樱': '櫻', '星': '星',
    '书': '書', '圆': '圓', '铜': '銅', '管': '管', '键': '鍵', '盘': '盤'
  };

  var INSTRUMENT_WORD_SET = {};
  for (var i = 0; i < INSTRUMENT_WORDS.length; i++) {
    INSTRUMENT_WORD_SET[normalizeText(INSTRUMENT_WORDS[i])] = true;
  }

  function foldKanaAndCjk(value) {
    if (!value) return '';
    var out = '';
    for (var i = 0; i < value.length; i++) {
      var code = value.charCodeAt(i);
      if (code >= 0x30A1 && code <= 0x30F6) {
        // Katakana -> Hiragana so まーどっく <-> マードック match seamlessly
        out += String.fromCharCode(code - 0x60);
      } else {
        var ch = value.charAt(i);
        out += SIMP_TO_TRAD[ch] || ch;
      }
    }
    return out;
  }

  function hasCjkOrKana(value) {
    return /[\u3040-\u30ff\u3400-\u9fff]/.test(value);
  }

  function normalizeText(value) {
    if (value == null) return '';
    var s = String(value);
    if (typeof s.normalize === 'function') {
      // NFKC combines half-width katakana dakuten (e.g. ﾏｰﾄﾞｯｸ -> マードック) and full-width chars
      s = s.normalize('NFKC');
    }
    return foldKanaAndCjk(s)
      .replace(/[\u2018\u2019\u201A\u201B\u2032\u2035`´＇]/g, "'")
      .replace(/[\u201C\u201D\u201E\u201F\u2033\u2036＂]/g, '"')
      .replace(/[\u2010-\u2015\u2212\uFF0D]/g, '-')
      .replace(/[\u3000\s]+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function compactText(value) {
    return normalizeText(value).replace(/[\s\-_.,:;()\[\]{}/\\|"'!?・･~]+/g, '');
  }

  function tokenizeWords(normText) {
    if (!normText) return [];
    return normText.split(/[\s\-_.,:;()\[\]{}/\\|"'!?・･~]+/).filter(function (tk) {
      return tk.length >= 2 || hasCjkOrKana(tk);
    });
  }

  /**
   * Bounded Optimal String Alignment (Damerau-Levenshtein) distance.
   * Returns maxDist + 1 immediately when distance exceeds maxDist.
   */
  function damerauBounded(a, b, maxDist) {
    var la = a.length;
    var lb = b.length;
    if (a === b) return 0;
    if (Math.abs(la - lb) > maxDist) return maxDist + 1;
    if (la === 0) return lb;
    if (lb === 0) return la;

    var prevPrev = null;
    var prev = new Array(lb + 1);
    for (var j = 0; j <= lb; j++) prev[j] = j;

    for (var i = 1; i <= la; i++) {
      var curr = new Array(lb + 1);
      curr[0] = i;
      var rowMin = i;
      var ca = a.charCodeAt(i - 1);
      for (var k = 1; k <= lb; k++) {
        var cost = ca === b.charCodeAt(k - 1) ? 0 : 1;
        var val = Math.min(
          prev[k] + 1,
          curr[k - 1] + 1,
          prev[k - 1] + cost
        );
        if (i > 1 && k > 1 && ca === b.charCodeAt(k - 2) && a.charCodeAt(i - 2) === b.charCodeAt(k - 1)) {
          val = Math.min(val, prevPrev[k - 2] + 1);
        }
        curr[k] = val;
        if (val < rowMin) rowMin = val;
      }
      if (rowMin > maxDist) return maxDist + 1;
      prevPrev = prev;
      prev = curr;
    }
    return prev[lb];
  }

  function maxEditsForToken(len) {
    if (len <= 3) return 0;
    if (len <= 6) return 1;
    return 2;
  }

  /**
   * Returns distance (0..maxDist) if needle matches any token closely, else -1.
   */
  function bestTokenFuzzyDistance(needle, candidateTokens, maxDistOverride) {
    var nLen = needle.length;
    var maxDist = maxDistOverride != null ? maxDistOverride : maxEditsForToken(nLen);
    var best = maxDist + 1;
    for (var i = 0; i < candidateTokens.length; i++) {
      var cand = candidateTokens[i];
      if (!cand) continue;
      if (cand === needle) return 0;
      if (cand.indexOf(needle) !== -1 && nLen >= 2) return 0;
      if (maxDist <= 0) continue;
      if (Math.abs(cand.length - nLen) > maxDist) {
        // Also allow prefix-length typo matching for longer words (e.g. "christms" vs "christmas")
        if (cand.length > nLen + maxDist && nLen >= 5) {
          var pref = cand.slice(0, Math.min(cand.length, nLen + 1));
          var pd = damerauBounded(needle, pref, maxDist);
          if (pdistOk(pdistOrMax(pd), best, maxDist)) best = pd;
        }
        continue;
      }
      var d = damerauBounded(needle, cand, Math.min(maxDist, best - 1));
      if (d < best) {
        best = d;
        if (best === 1) return 1;
      }
    }
    return best <= maxDist ? best : -1;
  }

  function pdistOrMax(d) { return d; }
  function pdistOk(d, best, maxDist) { return d <= maxDist && d < best; }

  /**
   * Checks whether needle is an ordered subsequence of haystack (used for skipped CJK chars).
   * Returns compactness score in (0, 1] or 0 if not matched.
   */
  function orderedSubsequenceRatio(needle, haystack) {
    if (!needle || !haystack || needle.length > haystack.length) return 0;
    var ni = 0;
    var first = -1;
    var last = -1;
    for (var hi = 0; hi < haystack.length && ni < needle.length; hi++) {
      if (haystack.charCodeAt(hi) === needle.charCodeAt(ni)) {
        if (first === -1) first = hi;
        last = hi;
        ni++;
      }
    }
    if (ni < needle.length) return 0;
    var span = last - first + 1;
    return needle.length / span;
  }

  function makeBigrams(s) {
    var set = {};
    var count = 0;
    for (var i = 0; i < s.length - 1; i++) {
      var bg = s.slice(i, i + 2);
      if (!set[bg]) {
        set[bg] = true;
        count++;
      }
    }
    return { set: set, count: count };
  }

  function bigramDice(a, b) {
    if (a.length < 2 || b.length < 2) return 0;
    var ba = makeBigrams(a);
    var bb = makeBigrams(b);
    if (ba.count === 0 || bb.count === 0) return 0;
    var inter = 0;
    for (var k in ba.set) {
      if (Object.prototype.hasOwnProperty.call(ba.set, k) && bb.set[k]) inter++;
    }
    return (2 * inter) / (ba.count + bb.count);
  }

  function scoreCompactFuzzy(qCompact, targets) {
    if (!qCompact || qCompact.length < 3 || !targets.length) return 0;
    var qIsCjk = hasCjkOrKana(qCompact);
    var maxEdits = qCompact.length >= 10 ? 2 : (qCompact.length >= 5 ? 1 : 0);
    var best = 0;

    for (var i = 0; i < targets.length; i++) {
      var tgt = targets[i];
      if (!tgt) continue;

      if (qIsCjk && qCompact.length >= 3 && tgt.length >= qCompact.length) {
        var subRatio = orderedSubsequenceRatio(qCompact, tgt);
        if (subRatio >= 0.42) {
          var subScore = Math.round(230 + Math.min(subRatio, 1) * 80);
          if (subScore > best) best = subScore;
        }
      }

      if (maxEdits > 0 && Math.abs(tgt.length - qCompact.length) <= maxEdits) {
        var dist = damerauBounded(qCompact, tgt, maxEdits);
        if (dist <= maxEdits) {
          var editScore = 310 - dist * 35;
          if (editScore > best) best = editScore;
        }
      }

      if (qCompact.length >= 4 && tgt.length >= 4 && tgt.length <= qCompact.length * 2.5) {
        var dice = bigramDice(qCompact, tgt);
        var minDice = qIsCjk ? 0.50 : 0.56;
        if (dice >= minDice) {
          var diceScore = Math.round(205 + dice * 95);
          if (diceScore > best) best = diceScore;
        }
      }
    }
    return best;
  }

  function stripInstrumentNoise(text) {
    var norm = normalizeText(text);
    if (!norm) return '';
    var parts = norm.split(/[\s\-_.,:;()\[\]/|]+/).filter(Boolean);
    var kept = [];
    for (var idx = 0; idx < parts.length; idx++) {
      var tok = parts[idx];
      if (/^(in|of|the|for|and|a|an|bb|eb|f|c|no|arr|ver|version|pt|pts|pdf)$/.test(tok)) continue;
      if (/^\d+$/.test(tok)) continue;
      if (INSTRUMENT_WORD_SET[tok]) continue;
      kept.push(tok);
    }
    return kept.join(' ');
  }

  function analyzeTokens(text) {
    var norm = normalizeText(text);
    if (!norm) return { allTokens: [], coreTokens: [], instrumentTokens: [] };
    var tokens = norm.split(/[\s\-_.,:;()\[\]/|]+/).filter(Boolean);
    var coreTokens = [];
    var instrumentTokens = [];
    for (var idx = 0; idx < tokens.length; idx++) {
      var tok = tokens[idx];
      if (INSTRUMENT_WORD_SET[tok]) {
        instrumentTokens.push(tok);
        continue;
      }
      if (/^(in|of|the|for|and|a|an|bb|eb|no)$/.test(tok)) continue;
      if (tok.length <= 1 && !/[\u3040-\u30ff\u3400-\u9fff]/.test(tok)) continue;
      coreTokens.push(tok);
    }
    return { allTokens: tokens, coreTokens: coreTokens, instrumentTokens: instrumentTokens };
  }

  function splitTitleAndComposer(rawLine) {
    var s = String(rawLine || '')
      .replace(/^\s*(?:\d+[.)、．]\s*|[-*•●▪︎]\s*)/, '')
      .trim();
    if (!s) return { title: '', composer: '' };
    var composer = '';
    var title = s;
    var sepMatch = s.match(/\s*(?:\/|｜|\||—|–|\s-\s|by\s+)\s*/i);
    if (sepMatch && sepMatch.index > 0) {
      var left = s.slice(0, sepMatch.index).trim();
      var right = s.slice(sepMatch.index + sepMatch[0].length).trim();
      // Keep catalog prefixes like "A01 - Song Title" intact
      if (!/^[a-z]{1,4}\d{1,4}$/i.test(left) && right.length >= 2) {
        title = left;
        composer = right;
      }
    }
    return { title: title, composer: composer };
  }

  function buildCatalogSearchIndex(items) {
    return (items || []).map(function (item) {
      var codeNorm = normalizeText(item.catalogCode || '');
      var titleParts = [
        item.catalogCode || '',
        item.title || '',
        item.originalFolderName || ''
      ].concat(Array.isArray(item.aliases) ? item.aliases : []);
      var rawSearchTitle = item.searchTitle ? normalizeText(item.searchTitle) : normalizeText(titleParts.join(' '));
      var rawSearchComposer = item.searchComposer
        ? normalizeText(item.searchComposer)
        : normalizeText([item.composer || '', item.arranger || ''].join(' '));
      var rawSearchText = item.searchText
        ? normalizeText(item.searchText)
        : normalizeText([rawSearchTitle, rawSearchComposer, item.seriesName || '', item.notes || ''].join(' '));

      var instSet = {};
      var instList = Array.isArray(item.instruments) ? item.instruments : [];
      for (var k = 0; k < instList.length; k++) {
        instSet[instList[k]] = true;
      }

      var titleCompact = compactText(item.title || '');
      var aliasesCompact = (Array.isArray(item.aliases) ? item.aliases : []).map(compactText).filter(Boolean);
      var folderCompact = compactText(item.originalFolderName || '');
      var foldedTargets = [];
      if (titleCompact) foldedTargets.push(titleCompact);
      if (folderCompact && folderCompact !== titleCompact) foldedTargets.push(folderCompact);
      for (var ai = 0; ai < aliasesCompact.length; ai++) {
        if (aliasesCompact[ai] && foldedTargets.indexOf(aliasesCompact[ai]) === -1) {
          foldedTargets.push(aliasesCompact[ai]);
        }
      }

      return {
        item: item,
        codeNorm: codeNorm,
        codeCompact: compactText(codeNorm),
        titleNorm: rawSearchTitle,
        titleCore: stripInstrumentNoise(rawSearchTitle),
        titleTokens: tokenizeWords(rawSearchTitle),
        titleCompact: titleCompact,
        aliasesCompact: aliasesCompact,
        foldedTargets: foldedTargets,
        composerNorm: rawSearchComposer,
        composerTokens: tokenizeWords(rawSearchComposer),
        composerCompact: compactText(rawSearchComposer),
        seriesNorm: normalizeText((item.seriesName || '') + ' ' + (item.seriesGroup || '')),
        fullNorm: rawSearchText,
        fullCompact: compactText(rawSearchText),
        instrumentSet: instSet
      };
    });
  }

  function buildSchoolSearchIndex(schoolItems) {
    return (schoolItems || []).map(function (entry) {
      var tNorm = entry.searchTitle
        ? normalizeText(entry.searchTitle)
        : normalizeText((entry.catalogCode || '') + ' ' + (entry.title || ''));
      var cNorm = entry.searchComposer
        ? normalizeText(entry.searchComposer)
        : normalizeText((entry.composer || '') + ' ' + (entry.arranger || ''));
      var full = entry.searchText
        ? normalizeText(entry.searchText)
        : normalizeText((entry.schoolName || '') + ' ' + tNorm + ' ' + cNorm + ' ' + (entry.notes || ''));
      var tCompact = compactText(entry.title || '');
      return {
        item: entry,
        titleNorm: tNorm,
        titleCore: stripInstrumentNoise(tNorm),
        titleTokens: tokenizeWords(tNorm),
        titleCompact: tCompact,
        foldedTargets: tCompact ? [tCompact] : [],
        composerNorm: cNorm,
        composerTokens: tokenizeWords(cNorm),
        schoolNorm: normalizeText(entry.schoolName || ''),
        fullNorm: full,
        fullCompact: compactText(full)
      };
    });
  }

  /**
   * Score a single indexed catalog piece against query.
   * Guards against:
   * - instrument keyword pollution ("clarinet concerto" won't match "Idol - Clarinet 3")
   * - composer-only mismatch when explicit title + composer are both provided
   */
  function scoreIndexedPiece(indexed, queryTitle, queryComposer, allowComposerOnly) {
    var qTitle = normalizeText(queryTitle);
    var qComp = normalizeText(queryComposer);
    if (!qTitle && !qComp) return 1;

    var qCompact = compactText(qTitle);
    var tokInfo = analyzeTokens(qTitle);
    var titleScore = 0;

    if (qTitle) {
      // Exact catalog code boost
      if (indexed.codeCompact && qCompact === indexed.codeCompact) {
        titleScore = 1000;
      } else if (indexed.codeCompact && indexed.codeCompact.indexOf(qCompact) === 0 && qCompact.length >= 2) {
        titleScore = 460;
      }

      // Exact/substring title & alias matching
      if (indexed.titleCompact && qCompact && indexed.titleCompact === qCompact) {
        titleScore = Math.max(titleScore, 950);
      } else if (indexed.aliasesCompact.indexOf(qCompact) !== -1 && qCompact.length >= 2) {
        titleScore = Math.max(titleScore, 920);
      } else if (qTitle.length >= 2 && indexed.titleNorm.indexOf(qTitle) !== -1) {
        titleScore = Math.max(titleScore, 620);
      } else if (qCompact.length >= 2 && indexed.titleCompact.indexOf(qCompact) !== -1) {
        titleScore = Math.max(titleScore, 580);
      } else {
        for (var a = 0; a < indexed.aliasesCompact.length; a++) {
          if (qCompact.length >= 2 && indexed.aliasesCompact[a].indexOf(qCompact) !== -1) {
            titleScore = Math.max(titleScore, 560);
            break;
          }
        }
      }

      // Token-based matching using core tokens (excluding instrument words so "clarinet concerto" won't match "Idol Clarinet")
      // When the query contains BOTH instrument words and core words (e.g. "clarinet concerto"),
      // require the instrument words to also appear in the piece TITLE (never part filenames).
      var instOk = true;
      if (tokInfo.instrumentTokens.length > 0) {
        for (var iq = 0; iq < tokInfo.instrumentTokens.length; iq++) {
          var instTok = tokInfo.instrumentTokens[iq];
          if (indexed.titleNorm.indexOf(instTok) === -1) {
            // Allow 1-char typo only on longer instrument names (e.g. "clarnet")
            var instDist = instTok.length >= 5 ? bestTokenFuzzyDistance(instTok, indexed.titleTokens, 1) : -1;
            if (instDist === -1) {
              instOk = false;
              break;
            }
          }
        }
      }

      if (titleScore === 0 && tokInfo.coreTokens.length > 0 && instOk) {
        var coreMatches = 0;
        var fuzzyMatches = 0;
        var totalEdits = 0;
        for (var t = 0; t < tokInfo.coreTokens.length; t++) {
          var tok = tokInfo.coreTokens[t];
          if (indexed.titleCore.indexOf(tok) !== -1 || indexed.titleNorm.indexOf(tok) !== -1) {
            coreMatches++;
            fuzzyMatches++;
          } else {
            var fd = bestTokenFuzzyDistance(tok, indexed.titleTokens);
            if (fd !== -1) {
              fuzzyMatches++;
              totalEdits += fd;
            }
          }
        }
        if (coreMatches === tokInfo.coreTokens.length) {
          titleScore = 360 + coreMatches * 25;
        } else if (fuzzyMatches === tokInfo.coreTokens.length) {
          titleScore = Math.max(245, 340 + fuzzyMatches * 10 - totalEdits * 28);
        } else if (tokInfo.coreTokens.length >= 3 && fuzzyMatches >= tokInfo.coreTokens.length - 1) {
          titleScore = Math.max(175, 220 + fuzzyMatches * 12 - totalEdits * 22);
        }
      }

      // Fuzzy compact / CJK ordered subsequence / bigram Dice fallback (e.g. "莫道克最後一封信", "beyondthehorizn")
      if (titleScore === 0 && instOk && qCompact.length >= 3) {
        var compactFuzzy = scoreCompactFuzzy(qCompact, indexed.foldedTargets);
        if (compactFuzzy > 0) {
          titleScore = compactFuzzy;
        }
      }

      // If user typed ONLY instrument words (e.g. "clarinet"), allow matching piece title directly (never random part files)
      if (titleScore === 0 && tokInfo.coreTokens.length === 0 && tokInfo.instrumentTokens.length > 0 && instOk) {
        titleScore = 240;
      }

      // Composer / series fallback ONLY when user did NOT separate a composer explicitly (with fuzzy composer support)
      if (titleScore === 0 && allowComposerOnly && tokInfo.coreTokens.length > 0) {
        var compExactAll = true;
        var compFuzzyAll = true;
        var compEdits = 0;
        for (var c = 0; c < tokInfo.coreTokens.length; c++) {
          var cTok = tokInfo.coreTokens[c];
          var exactInComp = indexed.composerNorm.indexOf(cTok) !== -1 || indexed.seriesNorm.indexOf(cTok) !== -1;
          if (!exactInComp) {
            compExactAll = false;
            var cd = bestTokenFuzzyDistance(cTok, indexed.composerTokens);
            if (cd === -1) {
              compFuzzyAll = false;
              break;
            }
            compEdits += cd;
          }
        }
        if (compExactAll) {
          titleScore = 220;
        } else if (compFuzzyAll && indexed.composerTokens.length > 0) {
          titleScore = Math.max(155, 200 - compEdits * 20);
        }
      }

      // If a real title query failed completely, never match solely by composer!
      if (titleScore === 0) return 0;
    }

    var compScore = 0;
    if (qComp) {
      if (indexed.composerNorm && indexed.composerNorm.indexOf(qComp) !== -1) {
        compScore = 150;
      } else {
        var compToks = analyzeTokens(qComp).coreTokens;
        var compHits = 0;
        for (var ct = 0; ct < compToks.length; ct++) {
          if (indexed.composerNorm.indexOf(compToks[ct]) !== -1 ||
              bestTokenFuzzyDistance(compToks[ct], indexed.composerTokens) !== -1) {
            compHits++;
          }
        }
        if (compToks.length > 0 && compHits === compToks.length) compScore = 100;
      }
      if (!qTitle && compScore === 0) return 0;
    }

    return titleScore + compScore;
  }

  function scoreIndexedSchool(indexed, queryTitle, queryComposer) {
    var qTitle = normalizeText(queryTitle);
    var qComp = normalizeText(queryComposer);
    if (!qTitle && !qComp) return 1;
    var qCompact = compactText(qTitle);
    var titleScore = 0;

    if (qTitle) {
      if (qCompact && indexed.titleCompact === qCompact) {
        titleScore = 900;
      } else if (qTitle.length >= 2 && indexed.titleNorm.indexOf(qTitle) !== -1) {
        titleScore = 600;
      } else if (qCompact.length >= 2 && indexed.titleCompact.indexOf(qCompact) !== -1) {
        titleScore = 540;
      } else {
        var toks = analyzeTokens(qTitle).coreTokens;
        if (toks.length > 0) {
          var hits = 0;
          var fuzzyHits = 0;
          var edits = 0;
          for (var i = 0; i < toks.length; i++) {
            if (indexed.titleCore.indexOf(toks[i]) !== -1 || indexed.titleNorm.indexOf(toks[i]) !== -1) {
              hits++;
              fuzzyHits++;
            } else {
              var fd = bestTokenFuzzyDistance(toks[i], indexed.titleTokens);
              if (fd !== -1) {
                fuzzyHits++;
                edits += fd;
              }
            }
          }
          if (hits === toks.length) titleScore = 320 + hits * 20;
          else if (fuzzyHits === toks.length) titleScore = Math.max(230, 305 + fuzzyHits * 8 - edits * 25);
        }
      }
      if (titleScore === 0 && qCompact.length >= 3) {
        var scFuzzy = scoreCompactFuzzy(qCompact, indexed.foldedTargets);
        if (scFuzzy > 0) titleScore = scFuzzy;
      }
      if (titleScore === 0 && !qComp) {
        var fullToks = analyzeTokens(qTitle).coreTokens;
        if (fullToks.length > 0 && fullToks.every(function (tk) {
          return indexed.composerNorm.indexOf(tk) !== -1 ||
            indexed.schoolNorm.indexOf(tk) !== -1 ||
            bestTokenFuzzyDistance(tk, indexed.composerTokens) !== -1;
        })) {
          titleScore = 180;
        }
      }
      if (titleScore === 0) return 0;
    }

    var compScore = 0;
    if (qComp && indexed.composerNorm.indexOf(qComp) !== -1) compScore = 120;
    if (!qTitle && compScore === 0) return 0;
    return titleScore + compScore;
  }

  function filterCatalog(indexedList, state) {
    var t0 = (global.performance && global.performance.now) ? global.performance.now() : Date.now();
    var query = (state.query || '').trim();
    var series = state.series || '全部';
    var status = state.status || 'all';
    var instrument = state.instrument || '';
    var sortBy = state.sort || 'code';

    var parsed = query ? splitTitleAndComposer(query) : { title: '', composer: '' };
    var allowCompOnly = !parsed.composer;
    var results = [];

    for (var i = 0; i < indexedList.length; i++) {
      var entry = indexedList[i];
      var item = entry.item;

      if (series && series !== '全部' && item.seriesGroup !== series) continue;

      if (status === 'has_score' && !item.hasScore) continue;
      if (status === 'missing_score' && !item.missingScore) continue;
      if (status === 'icloud' && !item.hasIcloud) continue;

      if (instrument && !entry.instrumentSet[instrument]) continue;

      var score = 1;
      if (query) {
        score = scoreIndexedPiece(entry, parsed.title, parsed.composer, allowCompOnly);
        if (score <= 0) continue;
      }

      results.push({ item: item, score: score });
    }

    results.sort(function (a, b) {
      if (query && b.score !== a.score) return b.score - a.score;
      var ia = a.item;
      var ib = b.item;
      if (sortBy === 'title') {
        return String(ia.title || '').localeCompare(String(ib.title || ''), 'zh-Hant', { numeric: true, sensitivity: 'base' });
      }
      if (sortBy === 'composer') {
        var ca = ia.composer || '\uffff';
        var cb = ib.composer || '\uffff';
        var diff = String(ca).localeCompare(String(cb), 'zh-Hant', { numeric: true, sensitivity: 'base' });
        if (diff !== 0) return diff;
      }
      if (sortBy === 'parts') {
        var pa = (ia.partFileCount || 0) + (ia.partFolderCount || 0);
        var pb = (ib.partFileCount || 0) + (ib.partFolderCount || 0);
        if (pb !== pa) return pb - pa;
      }
      if (sortBy === 'score') {
        if (ia.hasScore !== ib.hasScore) return ia.hasScore ? -1 : 1;
      }
      var codeCmp = String(ia.catalogCode || ia.seriesCode || 'ZZZ').localeCompare(
        String(ib.catalogCode || ib.seriesCode || 'ZZZ'),
        'zh-Hant',
        { numeric: true, sensitivity: 'base' }
      );
      if (codeCmp !== 0) return codeCmp;
      return String(ia.title || '').localeCompare(String(ib.title || ''), 'zh-Hant', { numeric: true, sensitivity: 'base' });
    });

    var t1 = (global.performance && global.performance.now) ? global.performance.now() : Date.now();
    return {
      items: results.map(function (r) { return r.item; }),
      elapsedMs: Math.max(0, t1 - t0)
    };
  }

  function filterSchoolItems(indexedSchools, query, schoolId) {
    var q = (query || '').trim();
    var parsed = q ? splitTitleAndComposer(q) : { title: '', composer: '' };
    var out = [];
    for (var i = 0; i < indexedSchools.length; i++) {
      var entry = indexedSchools[i];
      if (schoolId && schoolId !== 'all' && entry.item.schoolId !== schoolId) continue;
      var score = 1;
      if (q) {
        score = scoreIndexedSchool(entry, parsed.title, parsed.composer);
        if (score <= 0) continue;
      }
      out.push({ item: entry.item, score: score });
    }
    if (q) {
      out.sort(function (a, b) { return b.score - a.score; });
    }
    return out.map(function (x) { return x.item; });
  }

  function matchBatchList(rawText, catalogIndex, schoolIndex) {
    var lines = String(rawText || '')
      .split(/\r?\n/)
      .map(function (ln) { return ln.trim(); })
      .filter(Boolean);

    var owned = [];
    var schoolBorrow = [];
    var missing = [];

    for (var i = 0; i < lines.length; i++) {
      var rawLine = lines[i];
      var parsed = splitTitleAndComposer(rawLine);
      if (!parsed.title) continue;

      var bestCatalog = [];
      for (var c = 0; c < catalogIndex.length; c++) {
        var cScore = scoreIndexedPiece(catalogIndex[c], parsed.title, parsed.composer, false);
        if (cScore >= 320 || (parsed.title.length >= 2 && cScore >= 240)) {
          bestCatalog.push({ item: catalogIndex[c].item, score: cScore });
        }
      }
      bestCatalog.sort(function (a, b) { return b.score - a.score; });

      if (bestCatalog.length > 0) {
        var topScore = bestCatalog[0].score;
        var tied = bestCatalog
          .filter(function (x) { return x.score >= topScore - 40; })
          .slice(0, 3)
          .map(function (x) { return x.item; });
        owned.push({ query: rawLine, matches: tied });
        continue;
      }

      var bestSchool = [];
      for (var s = 0; s < schoolIndex.length; s++) {
        var sScore = scoreIndexedSchool(schoolIndex[s], parsed.title, parsed.composer);
        if (sScore >= 240) {
          bestSchool.push({ item: schoolIndex[s].item, score: sScore });
        }
      }
      bestSchool.sort(function (a, b) { return b.score - a.score; });

      if (bestSchool.length > 0) {
        schoolBorrow.push({
          query: rawLine,
          matches: bestSchool.slice(0, 5).map(function (x) { return x.item; })
        });
      } else {
        missing.push({ query: rawLine });
      }
    }

    return { owned: owned, schoolBorrow: schoolBorrow, missing: missing, totalLines: lines.length };
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeUrl(url) {
    var s = String(url || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s) || /^\.\//.test(s) || /^\//.test(s)) return s;
    return '';
  }

  global.CMUSearch = {
    SERIES_GROUPS: SERIES_GROUPS,
    STATUS_FILTERS: STATUS_FILTERS,
    INSTRUMENT_FILTERS: INSTRUMENT_FILTERS,
    normalizeText: normalizeText,
    compactText: compactText,
    stripInstrumentNoise: stripInstrumentNoise,
    splitTitleAndComposer: splitTitleAndComposer,
    buildCatalogSearchIndex: buildCatalogSearchIndex,
    buildSchoolSearchIndex: buildSchoolSearchIndex,
    filterCatalog: filterCatalog,
    filterSchoolItems: filterSchoolItems,
    matchBatchList: matchBatchList,
    escapeHtml: escapeHtml,
    safeUrl: safeUrl
  };
})(window);
