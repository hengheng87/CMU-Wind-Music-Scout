/* ============================================================================
   CMU 管樂譜庫 v11.0 — cart.js
   localStorage Setlist & Borrow Cart + LINE list copy + CSV/JSON export
   + Batch Paste Matcher UI
   ============================================================================ */
(function (global) {
  'use strict';

  var STORAGE_KEY = 'cmu_wind_cart_v11';

  var state = {
    rehearsal: [],
    borrow: []
  };
  var lastBatchResult = null;
  var deps = {
    getCatalogIndex: function () { return []; },
    getSchoolIndex: function () { return []; },
    onChange: function () {},
    onOpenPiece: function () {},
    toast: function () {}
  };

  function escapeHtml(s) { return global.CMUSearch.escapeHtml(s); }
  function safeUrl(u) { return global.CMUSearch.safeUrl(u); }

  function load() {
    try {
      var raw = global.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.rehearsal) && Array.isArray(parsed.borrow)) {
          state.rehearsal = parsed.rehearsal;
          state.borrow = parsed.borrow;
        }
      }
    } catch (_err) {
      state = { rehearsal: [], borrow: [] };
    }
  }

  function save() {
    try {
      global.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_err) {
      // ignore storage quota errors in restricted webviews
    }
    deps.onChange(getCounts());
  }

  function getCounts() {
    return {
      rehearsal: state.rehearsal.length,
      borrow: state.borrow.length,
      total: state.rehearsal.length + state.borrow.length
    };
  }

  function hasPiece(pieceId) {
    return state.rehearsal.some(function (x) { return x.key === 'piece:' + pieceId; });
  }

  function hasBorrow(borrowKey) {
    return state.borrow.some(function (x) { return x.key === borrowKey; });
  }

  function togglePiece(piece) {
    if (!piece || !piece.id) return false;
    var key = 'piece:' + piece.id;
    var idx = state.rehearsal.findIndex(function (x) { return x.key === key; });
    if (idx !== -1) {
      state.rehearsal.splice(idx, 1);
      save();
      renderCartLists();
      deps.toast('已從排練選曲籃移除：' + (piece.title || piece.catalogCode));
      return false;
    }
    var primaryScoreUrl = (piece.scoreFiles && piece.scoreFiles[0] && piece.scoreFiles[0].url) || '';
    state.rehearsal.push({
      key: key,
      type: 'rehearsal',
      catalogId: piece.id,
      catalogCode: piece.catalogCode || '',
      seriesName: piece.seriesName || '',
      title: piece.title || piece.originalFolderName || '未命名曲目',
      composer: piece.composer || '',
      schoolName: '',
      scoreUrl: primaryScoreUrl,
      folderUrl: piece.folderUrl || '',
      hasScore: !!piece.hasScore,
      missingScore: !!piece.missingScore,
      note: ''
    });
    save();
    renderCartLists();
    deps.toast('已加入排練選曲籃：' + (piece.catalogCode ? piece.catalogCode + ' ' : '') + (piece.title || ''));
    return true;
  }

  function addSchoolBorrow(entry) {
    if (!entry) return false;
    var key = 'borrow:' + (entry.id || ((entry.schoolId || entry.schoolName || '') + '|' + (entry.title || '')));
    if (hasBorrow(key)) {
      deps.toast('此曲已在借譜籃中：' + (entry.title || ''));
      return false;
    }
    state.borrow.push({
      key: key,
      type: 'borrow',
      catalogId: '',
      catalogCode: entry.catalogCode || '',
      seriesName: '',
      title: entry.title || '未命名曲目',
      composer: entry.composer || '',
      schoolName: entry.schoolName || '友校',
      scoreUrl: '',
      folderUrl: entry.sourceUrl || '',
      hasScore: false,
      missingScore: false,
      note: ''
    });
    save();
    renderCartLists();
    deps.toast('已加入借譜籃：' + (entry.schoolName ? '[' + entry.schoolName + '] ' : '') + (entry.title || ''));
    return true;
  }

  function removeItem(bucket, key) {
    if (!state[bucket]) return;
    state[bucket] = state[bucket].filter(function (x) { return x.key !== key; });
    save();
    renderCartLists();
  }

  function updateNote(bucket, key, note) {
    var list = state[bucket] || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].key === key) {
        list[i].note = note;
        save();
        break;
      }
    }
  }

  function clearAll() {
    if (getCounts().total === 0) {
      deps.toast('選曲籃目前是空的');
      return;
    }
    if (!global.confirm || global.confirm('確定要清空「本團排練」與「友校借譜」全部選曲嗎？')) {
      state.rehearsal = [];
      state.borrow = [];
      save();
      renderCartLists();
      deps.toast('已清空選曲籃');
    }
  }

  function formatLineText() {
    var lines = [];
    var now = new Date();
    var dateStr = now.getFullYear() + '/' + (now.getMonth() + 1) + '/' + now.getDate();
    lines.push('CMU 管樂團 選曲／借譜清單（' + dateStr + '）');
    lines.push('');

    if (state.rehearsal.length > 0) {
      lines.push('【本團演出／排練曲目】（' + state.rehearsal.length + ' 首）');
      state.rehearsal.forEach(function (item, idx) {
        var code = item.catalogCode ? '[' + item.catalogCode + '] ' : '';
        var comp = item.composer ? ' — ' + item.composer : '';
        var scoreFlag = item.missingScore ? ' ⚠️缺總譜' : (item.hasScore ? ' ⭐有總譜' : '');
        lines.push((idx + 1) + '. ' + code + item.title + comp + scoreFlag);
        if (item.note) lines.push('   備註：' + item.note);
        if (item.scoreUrl) lines.push('   總譜：' + item.scoreUrl);
        else if (item.folderUrl) lines.push('   譜夾：' + item.folderUrl);
      });
      lines.push('');
    }

    if (state.borrow.length > 0) {
      lines.push('【需向友校借譜曲目】（' + state.borrow.length + ' 首）');
      state.borrow.forEach(function (item, idx) {
        var comp = item.composer ? ' — ' + item.composer : '';
        var school = item.schoolName ? '（' + item.schoolName + '）' : '';
        lines.push((idx + 1) + '. ' + item.title + comp + school);
        if (item.note) lines.push('   備註：' + item.note);
        if (item.folderUrl) lines.push('   來源譜單：' + item.folderUrl);
      });
    }

    if (state.rehearsal.length === 0 && state.borrow.length === 0) {
      lines.push('（目前無選曲）');
    }

    return lines.join('\n');
  }

  function copyTextWithFallback(text) {
    if (global.navigator && global.navigator.clipboard && global.navigator.clipboard.writeText) {
      global.navigator.clipboard.writeText(text).then(function () {
        deps.toast('已複製 LINE 清單到剪貼簿！');
      }).catch(function () {
        fallbackExecCopy(text);
      });
    } else {
      fallbackExecCopy(text);
    }
  }

  function fallbackExecCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      if (ok) {
        deps.toast('已複製 LINE 清單！');
      } else {
        deps.toast('複製失敗，請改用預設瀏覽器開啟後重試');
      }
    } catch (_err) {
      deps.toast('此瀏覽器限制複製，請改用 Chrome / Safari 開啟');
    }
  }

  function csvCell(v) {
    var s = String(v == null ? '' : v).replace(/"/g, '""');
    return '"' + s + '"';
  }

  function downloadFile(filename, content, mimeType) {
    var blob = new Blob([content], { type: mimeType });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function exportCsv() {
    if (getCounts().total === 0) {
      deps.toast('選曲籃目前是空的，無法匯出');
      return;
    }
    var rows = [['類別', '曲號', '曲名', '作曲家', '來源學校', '總譜狀態', '備註', '連結']];
    state.rehearsal.forEach(function (item) {
      rows.push([
        '本團排練',
        item.catalogCode,
        item.title,
        item.composer,
        'CMU本團',
        item.missingScore ? '缺總譜' : (item.hasScore ? '有總譜' : '待掃描'),
        item.note || '',
        item.scoreUrl || item.folderUrl || ''
      ]);
    });
    state.borrow.forEach(function (item) {
      rows.push([
        '友校借譜',
        item.catalogCode,
        item.title,
        item.composer,
        item.schoolName,
        '外校',
        item.note || '',
        item.folderUrl || ''
      ]);
    });
    // UTF-8 BOM for clean Chinese/Japanese Excel display
    var csv = '\uFEFF' + rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n');
    downloadFile('CMU_選曲與借譜清單.csv', csv, 'text/csv;charset=utf-8');
    deps.toast('已匯出 CSV 檔案');
  }

  function exportJson() {
    if (getCounts().total === 0) {
      deps.toast('選曲籃目前是空的，無法匯出');
      return;
    }
    var payload = {
      exportedAt: new Date().toISOString(),
      rehearsal: state.rehearsal,
      borrow: state.borrow
    };
    downloadFile('CMU_選曲與借譜清單.json', JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
    deps.toast('已匯出 JSON 檔案');
  }

  function renderBucketList(containerId, bucketName, emptyMsg) {
    var el = document.getElementById(containerId);
    if (!el) return;
    var list = state[bucketName] || [];
    if (list.length === 0) {
      el.innerHTML = '<div class="cart-empty">' + escapeHtml(emptyMsg) + '</div>';
      return;
    }
    el.innerHTML = list.map(function (item) {
      var codeHtml = item.catalogCode ? '<span class="code-badge">' + escapeHtml(item.catalogCode) + '</span> ' : '';
      var metaParts = [];
      if (item.composer) metaParts.push(escapeHtml(item.composer));
      if (item.schoolName) metaParts.push('友校：' + escapeHtml(item.schoolName));
      if (item.missingScore) metaParts.push('⚠️ 缺總譜');
      else if (item.hasScore) metaParts.push('⭐ 有總譜');

      var scoreLink = safeUrl(item.scoreUrl);
      var folderLink = safeUrl(item.folderUrl);

      return (
        '<div class="cart-item" data-bucket="' + escapeHtml(bucketName) + '" data-key="' + escapeHtml(item.key) + '">' +
          '<div class="cart-item-head">' +
            '<div>' +
              '<div class="cart-item-title">' + codeHtml + escapeHtml(item.title) + '</div>' +
              '<div class="cart-item-meta">' + (metaParts.join(' · ') || '—') + '</div>' +
            '</div>' +
            '<button type="button" class="btn btn-subtle btn-sm cart-remove-btn" data-bucket="' + escapeHtml(bucketName) + '" data-key="' + escapeHtml(item.key) + '">移除</button>' +
          '</div>' +
          '<input type="text" class="cart-item-note" data-bucket="' + escapeHtml(bucketName) + '" data-key="' + escapeHtml(item.key) + '" value="' + escapeHtml(item.note || '') + '" placeholder="新增備註（例如：春季音樂會、缺法國號分譜）" />' +
          '<div class="cart-item-actions">' +
            (item.catalogId ? '<button type="button" class="btn btn-subtle btn-sm cart-open-piece-btn" data-piece-id="' + escapeHtml(item.catalogId) + '">開啟詳情</button>' : '') +
            (scoreLink ? '<a class="btn btn-outline btn-sm" href="' + escapeHtml(scoreLink) + '" target="_blank" rel="noopener noreferrer">總譜 PDF</a>' : '') +
            (folderLink ? '<a class="btn btn-outline btn-sm" href="' + escapeHtml(folderLink) + '" target="_blank" rel="noopener noreferrer">' + (bucketName === 'borrow' ? '來源譜單' : 'Drive 資料夾') + '</a>' : '') +
          '</div>' +
        '</div>'
      );
    }).join('');
  }

  function renderCartLists() {
    var counts = getCounts();
    var rPill = document.getElementById('rehearsalCountPill');
    var bPill = document.getElementById('borrowCountPill');
    if (rPill) rPill.textContent = String(counts.rehearsal);
    if (bPill) bPill.textContent = String(counts.borrow);
    renderBucketList('rehearsalCartList', 'rehearsal', '尚未加入本團曲目，可於「譜庫總覽」卡片點擊「+ 選曲籃」或使用上方批量比對。');
    renderBucketList('borrowCartList', 'borrow', '尚未加入友校借譜曲目，可透過批量比對或「幹部巡檢 → 14 間外校譜單」加入。');
  }

  function renderBatchResults(res) {
    var wrap = document.getElementById('batchResultsContainer');
    var addAllBtn = document.getElementById('batchAddAllBtn');
    var statusText = document.getElementById('batchStatusText');
    if (!wrap) return;

    if (!res || res.totalLines === 0) {
      wrap.classList.add('is-hidden');
      if (addAllBtn) addAllBtn.classList.add('is-hidden');
      if (statusText) statusText.textContent = '請先貼入至少一行曲目名稱。';
      return;
    }

    if (statusText) {
      statusText.textContent = '共 ' + res.totalLines + ' 行：本團 ' + res.owned.length + '、外校可借 ' + res.schoolBorrow.length + '、查無 ' + res.missing.length;
    }
    if (addAllBtn) {
      addAllBtn.classList.toggle('is-hidden', res.owned.length === 0 && res.schoolBorrow.length === 0);
    }

    var ownedHtml = res.owned.length === 0
      ? '<div class="batch-item-sub">無命中</div>'
      : res.owned.map(function (row) {
          var first = row.matches[0];
          return (
            '<div class="batch-item">' +
              '<div class="batch-item-query">' + escapeHtml(row.query) + '</div>' +
              '<div class="batch-item-sub">→ ' + (first.catalogCode ? '[' + escapeHtml(first.catalogCode) + '] ' : '') + escapeHtml(first.title) +
              (row.matches.length > 1 ? '（另有 ' + (row.matches.length - 1) + ' 筆）' : '') + '</div>' +
            '</div>'
          );
        }).join('');

    var schoolHtml = res.schoolBorrow.length === 0
      ? '<div class="batch-item-sub">無命中</div>'
      : res.schoolBorrow.map(function (row) {
          var first = row.matches[0];
          var schools = row.matches.map(function (m) { return m.schoolName; });
          var uniqSchools = schools.filter(function (v, idx) { return schools.indexOf(v) === idx; });
          return (
            '<div class="batch-item">' +
              '<div class="batch-item-query">' + escapeHtml(row.query) + '</div>' +
              '<div class="batch-item-sub">→ ' + escapeHtml(first.title) + '（' + escapeHtml(uniqSchools.join('、')) + '）</div>' +
            '</div>'
          );
        }).join('');

    var missHtml = res.missing.length === 0
      ? '<div class="batch-item-sub">全部都有結果！</div>'
      : res.missing.map(function (row) {
          return '<div class="batch-item"><div class="batch-item-query">' + escapeHtml(row.query) + '</div><div class="batch-item-sub">本團與外校均無相符資料</div></div>';
        }).join('');

    wrap.innerHTML = (
      '<div class="batch-bucket">' +
        '<h3 class="batch-bucket-title"><span>✅ 本團擁有</span><span>' + res.owned.length + '</span></h3>' + ownedHtml +
      '</div>' +
      '<div class="batch-bucket">' +
        '<h3 class="batch-bucket-title"><span>🏫 外校可借</span><span>' + res.schoolBorrow.length + '</span></h3>' + schoolHtml +
      '</div>' +
      '<div class="batch-bucket">' +
        '<h3 class="batch-bucket-title"><span>❓ 查無曲目</span><span>' + res.missing.length + '</span></h3>' + missHtml +
      '</div>'
    );
    wrap.classList.remove('is-hidden');
  }

  function runBatchMatch() {
    var input = document.getElementById('batchInput');
    if (!input) return;
    lastBatchResult = global.CMUSearch.matchBatchList(
      input.value,
      deps.getCatalogIndex(),
      deps.getSchoolIndex()
    );
    renderBatchResults(lastBatchResult);
  }

  function addAllBatchToCart() {
    if (!lastBatchResult) return;
    var addedOwned = 0;
    var addedBorrow = 0;

    lastBatchResult.owned.forEach(function (row) {
      var first = row.matches[0];
      if (first && !hasPiece(first.id)) {
        var primaryScoreUrl = (first.scoreFiles && first.scoreFiles[0] && first.scoreFiles[0].url) || '';
        state.rehearsal.push({
          key: 'piece:' + first.id,
          type: 'rehearsal',
          catalogId: first.id,
          catalogCode: first.catalogCode || '',
          seriesName: first.seriesName || '',
          title: first.title || first.originalFolderName || '未命名曲目',
          composer: first.composer || '',
          schoolName: '',
          scoreUrl: primaryScoreUrl,
          folderUrl: first.folderUrl || '',
          hasScore: !!first.hasScore,
          missingScore: !!first.missingScore,
          note: ''
        });
        addedOwned++;
      }
    });

    lastBatchResult.schoolBorrow.forEach(function (row) {
      var first = row.matches[0];
      if (!first) return;
      var key = 'borrow:' + (first.id || ((first.schoolId || first.schoolName || '') + '|' + (first.title || '')));
      if (!hasBorrow(key)) {
        state.borrow.push({
          key: key,
          type: 'borrow',
          catalogId: '',
          catalogCode: first.catalogCode || '',
          seriesName: '',
          title: first.title || '未命名曲目',
          composer: first.composer || '',
          schoolName: first.schoolName || '友校',
          scoreUrl: '',
          folderUrl: first.sourceUrl || '',
          hasScore: false,
          missingScore: false,
          note: ''
        });
        addedBorrow++;
      }
    });

    save();
    renderCartLists();
    deps.toast('已批次加入：本團 ' + addedOwned + ' 首、友校借譜 ' + addedBorrow + ' 首');
  }

  function init(options) {
    deps = Object.assign(deps, options || {});
    load();
    renderCartLists();
    deps.onChange(getCounts());

    var viewCart = document.getElementById('viewCart');
    if (viewCart) {
      viewCart.addEventListener('click', function (e) {
        var rmBtn = e.target.closest('.cart-remove-btn');
        if (rmBtn) {
          removeItem(rmBtn.getAttribute('data-bucket'), rmBtn.getAttribute('data-key'));
          return;
        }
        var openBtn = e.target.closest('.cart-open-piece-btn');
        if (openBtn) {
          deps.onOpenPiece(openBtn.getAttribute('data-piece-id'));
        }
      });

      viewCart.addEventListener('input', function (e) {
        if (e.target && e.target.classList.contains('cart-item-note')) {
          updateNote(
            e.target.getAttribute('data-bucket'),
            e.target.getAttribute('data-key'),
            e.target.value
          );
        }
      });
    }

    var copyBtn = document.getElementById('copyLineListBtn');
    if (copyBtn) copyBtn.addEventListener('click', function () { copyTextWithFallback(formatLineText()); });

    var csvBtn = document.getElementById('exportCsvBtn');
    if (csvBtn) csvBtn.addEventListener('click', exportCsv);

    var jsonBtn = document.getElementById('exportJsonBtn');
    if (jsonBtn) jsonBtn.addEventListener('click', exportJson);

    var clearBtn = document.getElementById('clearCartBtn');
    if (clearBtn) clearBtn.addEventListener('click', clearAll);

    var runBatchBtn = document.getElementById('runBatchMatchBtn');
    if (runBatchBtn) runBatchBtn.addEventListener('click', runBatchMatch);

    var addAllBtn = document.getElementById('batchAddAllBtn');
    if (addAllBtn) addAllBtn.addEventListener('click', addAllBatchToCart);

    var fillBtn = document.getElementById('batchFillSampleBtn');
    if (fillBtn) {
      fillBtn.addEventListener('click', function () {
        var inp = document.getElementById('batchInput');
        if (inp) {
          inp.value = [
            'A01 A Christmas Festival',
            'Beyond The Horizon',
            '來自莫道克的最後一封信',
            'アルヴァマー序曲 / James Barnes',
            '天空之城'
          ].join('\n');
          runBatchMatch();
        }
      });
    }

    var batchClearBtn = document.getElementById('batchClearBtn');
    if (batchClearBtn) {
      batchClearBtn.addEventListener('click', function () {
        var inp = document.getElementById('batchInput');
        var wrap = document.getElementById('batchResultsContainer');
        var addAll = document.getElementById('batchAddAllBtn');
        var st = document.getElementById('batchStatusText');
        if (inp) inp.value = '';
        if (wrap) wrap.classList.add('is-hidden');
        if (addAll) addAll.classList.add('is-hidden');
        if (st) st.textContent = '';
        lastBatchResult = null;
      });
    }
  }

  global.CMUCart = {
    init: init,
    getCounts: getCounts,
    hasPiece: hasPiece,
    hasBorrow: hasBorrow,
    togglePiece: togglePiece,
    addSchoolBorrow: addSchoolBorrow,
    renderCartLists: renderCartLists
  };
})(window);
