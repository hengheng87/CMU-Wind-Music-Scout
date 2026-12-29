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

  var INSTRUMENT_WORD_SET = {};
  for (var i = 0; i < INSTRUMENT_WORDS.length; i++) {
    INSTRUMENT_WORD_SET[normalizeText(INSTRUMENT_WORDS[i])] = true;
  }

  function normalizeText(value) {
    if (value == null) return '';
    var s = String(value);
    if (typeof s.normalize === 'function') {
      // NFKC combines half-width katakana dakuten (e.g. ﾏｰﾄﾞｯｸ -> マードック) and full-width chars
      s = s.normalize('NFKC');
    }
    return s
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

      return {
        item: item,
        codeNorm: codeNorm,
        codeCompact: compactText(codeNorm),
        titleNorm: rawSearchTitle,
        titleCore: stripInstrumentNoise(rawSearchTitle),
        titleCompact: compactText(item.title || ''),
        aliasesCompact: (Array.isArray(item.aliases) ? item.aliases : []).map(compactText).filter(Boolean),
        composerNorm: rawSearchComposer,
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
      return {
        item: entry,
        titleNorm: tNorm,
        titleCore: stripInstrumentNoise(tNorm),
        titleCompact: compactText(entry.title || ''),
        composerNorm: cNorm,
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
      if (titleScore === 0 && tokInfo.coreTokens.length > 0) {
        var coreMatches = 0;
        for (var t = 0; t < tokInfo.coreTokens.length; t++) {
          var tok = tokInfo.coreTokens[t];
          if (indexed.titleCore.indexOf(tok) !== -1 || indexed.titleNorm.indexOf(tok) !== -1) {
            coreMatches++;
          }
        }
        var instOk = true;
        if (tokInfo.instrumentTokens.length > 0) {
          for (var iq = 0; iq < tokInfo.instrumentTokens.length; iq++) {
            if (indexed.titleNorm.indexOf(tokInfo.instrumentTokens[iq]) === -1) {
              instOk = false;
              break;
            }
          }
        }
        if (instOk && coreMatches === tokInfo.coreTokens.length) {
          titleScore = 360 + coreMatches * 25;
        } else if (instOk && tokInfo.coreTokens.length >= 3 && coreMatches >= tokInfo.coreTokens.length - 1) {
          titleScore = 180 + coreMatches * 15;
        }
      }

      // If user typed ONLY instrument words (e.g. "clarinet"), allow matching piece title directly (never random part files)
      if (titleScore === 0 && tokInfo.coreTokens.length === 0 && tokInfo.instrumentTokens.length > 0) {
        var allInstHit = true;
        for (var ii = 0; ii < tokInfo.instrumentTokens.length; ii++) {
          if (indexed.titleNorm.indexOf(tokInfo.instrumentTokens[ii]) === -1) {
            allInstHit = false;
            break;
          }
        }
        if (allInstHit) titleScore = 240;
      }

      // Composer / series fallback ONLY when user did NOT separate a composer explicitly
      if (titleScore === 0 && allowComposerOnly && tokInfo.coreTokens.length > 0) {
        var compMatchAll = true;
        for (var c = 0; c < tokInfo.coreTokens.length; c++) {
          var cTok = tokInfo.coreTokens[c];
          if (indexed.composerNorm.indexOf(cTok) === -1 && indexed.seriesNorm.indexOf(cTok) === -1) {
            compMatchAll = false;
            break;
          }
        }
        if (compMatchAll) {
          titleScore = 220;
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
          if (indexed.composerNorm.indexOf(compToks[ct]) !== -1) compHits++;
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
          for (var i = 0; i < toks.length; i++) {
            if (indexed.titleCore.indexOf(toks[i]) !== -1 || indexed.titleNorm.indexOf(toks[i]) !== -1) {
              hits++;
            }
          }
          if (hits === toks.length) titleScore = 320 + hits * 20;
        }
      }
      if (titleScore === 0 && !qComp) {
        var fullToks = analyzeTokens(qTitle).coreTokens;
        if (fullToks.length > 0 && fullToks.every(function (tk) {
          return indexed.composerNorm.indexOf(tk) !== -1 || indexed.schoolNorm.indexOf(tk) !== -1;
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
        if (sScore >= 320) {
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
