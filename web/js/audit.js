/* ============================================================================
   CMU 管樂譜庫 v11.0 — audit.js
   Officer Audit Dashboard: KPI cards + 4 sub-tabs
   (missing_score / icloud / duplicates / 14 partner schools)
   ============================================================================ */
(function (global) {
  'use strict';

  var activeTab = 'missing_score';
  var selectedSchoolId = 'all';
  var schoolQuery = '';
  var subFilter = '';
  var dataRef = {
    meta: null,
    audit: null,
    schools: null,
    schoolIndex: []
  };
  var deps = {
    onOpenPiece: function () {},
    onCartChanged: function () {}
  };

  function escapeHtml(s) { return global.CMUSearch.escapeHtml(s); }
  function safeUrl(u) { return global.CMUSearch.safeUrl(u); }

  function renderKpis() {
    var grid = document.getElementById('auditKpiGrid');
    var sub = document.getElementById('auditSyncSubtitle');
    if (!grid) return;

    var meta = dataRef.meta || {};
    var counts = meta.counts || {};
    var audit = dataRef.audit || {};
    var schoolsSummary = (dataRef.schools && dataRef.schools.summary) || {};
    var cov = audit.scanCoverage || {};

    var totalPieces = counts.pieces != null ? counts.pieces : (cov.piecesTotal || 0);
    var scannedPieces = counts.piecesScanned != null ? counts.piecesScanned : (cov.piecesDepth2Scanned || 0);
    var pct = meta.scanProgressPercent != null
      ? Number(meta.scanProgressPercent)
      : (totalPieces > 0 ? Math.round((scannedPieces / totalPieces) * 1000) / 10 : 0);

    var missingCount = (audit.missingScore || []).length;
    var icloudCount = (audit.icloudAnomalies || []).length;
    var dupCount = (audit.duplicates || []).length;
    var schoolsCount = schoolsSummary.totalSchools != null ? schoolsSummary.totalSchools : (counts.schools || 0);
    var schoolItemsCount = schoolsSummary.totalItems != null ? schoolsSummary.totalItems : (counts.schoolItems || 0);

    if (sub) {
      var ts = meta.generatedAt ? String(meta.generatedAt).replace('T', ' ').slice(0, 19) + ' UTC' : '本機快照';
      var modeLabel = meta.fullFileScanComplete ? '已完成全館深度掃描' : '部分深度掃描（未掃曲目不誤報缺總譜）';
      sub.textContent = '更新時間：' + ts + ' · ' + modeLabel + (meta.aiAliasMode ? ' · 別名模式：' + meta.aiAliasMode : '');
    }

    var cards = [
      { label: '總曲目數（本團）', value: totalPieces, cls: '', foot: '涵蓋 ' + (counts.series || cov.seriesTotal || '—') + ' 個系列資料夾' },
      {
        label: '實體檔案掃描進度',
        value: pct.toFixed(1) + '%',
        cls: meta.fullFileScanComplete ? 'is-ok' : 'is-info',
        foot: '已掃描 ' + scannedPieces + ' / ' + totalPieces + ' 首',
        progress: Math.min(100, Math.max(0, pct))
      },
      { label: '缺總譜數（已掃確認）', value: missingCount, cls: missingCount > 0 ? 'is-warn' : 'is-ok', foot: '僅統計 completed depth-2 曲目' },
      { label: '.icloud 幽靈佔位檔', value: icloudCount, cls: icloudCount > 0 ? 'is-danger' : 'is-ok', foot: '影響 ' + (counts.withIcloud || 0) + ' 首曲目' },
      { label: '疑似重複曲目組', value: dupCount, cls: dupCount > 0 ? 'is-dup' : 'is-ok', foot: '如 B03 & B04 Beyond The Horizon' },
      { label: '已收錄外校譜單', value: schoolsCount, cls: 'is-info', foot: '共解析 ' + schoolItemsCount + ' 筆友校曲目' }
    ];

    grid.innerHTML = cards.map(function (c) {
      return (
        '<div class="kpi-card">' +
          '<div class="kpi-label">' + escapeHtml(c.label) + '</div>' +
          '<div class="kpi-value ' + c.cls + '">' + escapeHtml(String(c.value)) + '</div>' +
          (typeof c.progress === 'number'
            ? '<div class="progress-track"><div class="progress-fill" style="width:' + c.progress + '%"></div></div>'
            : '') +
          '<div class="kpi-foot">' + escapeHtml(c.foot) + '</div>' +
        '</div>'
      );
    }).join('');

    // Update sub-tab counts
    var elM = document.getElementById('tabCountMissing');
    var elI = document.getElementById('tabCountIcloud');
    var elD = document.getElementById('tabCountDuplicates');
    var elS = document.getElementById('tabCountSchools');
    if (elM) elM.textContent = String(missingCount);
    if (elI) elI.textContent = String(icloudCount);
    if (elD) elD.textContent = String(dupCount);
    if (elS) elS.textContent = String(schoolsCount);
  }

  function renderMissingTab() {
    var list = ((dataRef.audit && dataRef.audit.missingScore) || []).slice();
    if (subFilter) {
      var q = global.CMUSearch.normalizeText(subFilter);
      list = list.filter(function (row) {
        return global.CMUSearch.normalizeText(
          (row.catalogCode || '') + ' ' + (row.title || '') + ' ' + (row.seriesName || '') + ' ' + (row.composer || '')
        ).indexOf(q) !== -1;
      });
    }

    var html = [
      '<div class="school-search-bar">' +
        '<input type="search" id="auditSubFilterInput" class="search-input" style="padding-left:14px;" value="' + escapeHtml(subFilter) + '" placeholder="篩選缺總譜曲號、曲名或系列…" />' +
      '</div>'
    ];

    if (list.length === 0) {
      html.push('<div class="empty-state"><div class="empty-icon">✅</div><h3 class="empty-title">目前沒有符合條件的缺總譜曲目</h3></div>');
      return html.join('');
    }

    html.push('<div class="audit-list">');
    list.forEach(function (row) {
      var folderUrl = safeUrl(row.folderUrl);
      html.push(
        '<div class="audit-row-card">' +
          '<div class="audit-row-main">' +
            '<div class="audit-row-title">' +
              (row.catalogCode ? '<span class="code-badge">' + escapeHtml(row.catalogCode) + '</span>' : '') +
              '<span>' + escapeHtml(row.title || '未命名') + '</span>' +
              '<span class="series-chip">' + escapeHtml(row.seriesName || '') + '</span>' +
              (row.hasIcloud ? '<span class="status-badge badge-danger">☁️ 含 .icloud</span>' : '') +
            '</div>' +
            '<div class="audit-row-sub">' +
              (row.composer ? escapeHtml(row.composer) + ' · ' : '') +
              '分譜檔：' + (row.partFileCount || 0) + ' · 分部夾：' + (row.partFolderCount || 0) +
              (row.reason ? ' · ' + escapeHtml(row.reason) : '') +
            '</div>' +
          '</div>' +
          '<div class="audit-row-actions">' +
            (row.catalogId ? '<button type="button" class="btn btn-subtle btn-sm audit-open-piece" data-piece-id="' + escapeHtml(row.catalogId) + '">詳情</button>' : '') +
            (folderUrl ? '<a class="btn btn-outline btn-sm" href="' + escapeHtml(folderUrl) + '" target="_blank" rel="noopener noreferrer">Drive 資料夾 ↗</a>' : '') +
          '</div>' +
        '</div>'
      );
    });
    html.push('</div>');
    return html.join('');
  }

  function renderIcloudTab() {
    var list = ((dataRef.audit && dataRef.audit.icloudAnomalies) || []).slice();
    if (subFilter) {
      var q = global.CMUSearch.normalizeText(subFilter);
      list = list.filter(function (row) {
        return global.CMUSearch.normalizeText(
          (row.catalogCode || '') + ' ' + (row.title || '') + ' ' + (row.fileName || '') + ' ' + (row.parentName || '')
        ).indexOf(q) !== -1;
      });
    }

    var html = [
      '<div class="alert-box alert-box-danger" style="margin-bottom:12px;">' +
        '☁️ <strong>什麼是 .icloud 幽靈佔位檔？</strong> macOS iCloud 尚未下載實體 PDF 時就上傳至 Google Drive，會留下數百位元組的佔位檔，導致團員打不開樂譜。請譜務聯絡原電腦補上傳實體 PDF。' +
      '</div>',
      '<div class="school-search-bar">' +
        '<input type="search" id="auditSubFilterInput" class="search-input" style="padding-left:14px;" value="' + escapeHtml(subFilter) + '" placeholder="篩選曲號、幽靈檔名或資料夾…" />' +
      '</div>'
    ];

    if (list.length === 0) {
      html.push('<div class="empty-state"><div class="empty-icon">🎉</div><h3 class="empty-title">沒有符合條件的 .icloud 幽靈佔位檔</h3></div>');
      return html.join('');
    }

    html.push('<div class="audit-list">');
    list.forEach(function (row) {
      var folderUrl = safeUrl(row.folderUrl);
      var fileUrl = safeUrl(row.url);
      html.push(
        '<div class="audit-row-card">' +
          '<div class="audit-row-main">' +
            '<div class="audit-row-title">' +
              (row.catalogCode ? '<span class="code-badge">' + escapeHtml(row.catalogCode) + '</span>' : '') +
              '<span>' + escapeHtml(row.fileName || '.icloud') + '</span>' +
            '</div>' +
            '<div class="audit-row-sub">' +
              escapeHtml(row.title || '') +
              (row.parentName ? ' · 位置：' + escapeHtml(row.parentName) : '') +
              (row.seriesName ? ' · ' + escapeHtml(row.seriesName) : '') +
            '</div>' +
          '</div>' +
          '<div class="audit-row-actions">' +
            (row.catalogId ? '<button type="button" class="btn btn-subtle btn-sm audit-open-piece" data-piece-id="' + escapeHtml(row.catalogId) + '">詳情</button>' : '') +
            (folderUrl ? '<a class="btn btn-outline btn-sm" href="' + escapeHtml(folderUrl) + '" target="_blank" rel="noopener noreferrer">譜夾 ↗</a>' : '') +
            (fileUrl ? '<a class="btn btn-outline btn-sm" href="' + escapeHtml(fileUrl) + '" target="_blank" rel="noopener noreferrer">佔位檔 ↗</a>' : '') +
          '</div>' +
        '</div>'
      );
    });
    html.push('</div>');
    return html.join('');
  }

  function renderDuplicatesTab() {
    var groups = (dataRef.audit && dataRef.audit.duplicates) || [];
    if (groups.length === 0) {
      return '<div class="empty-state"><div class="empty-icon">✨</div><h3 class="empty-title">目前沒有偵測到疑似重複曲目</h3></div>';
    }
    return (
      '<div class="audit-list">' +
      groups.map(function (grp) {
        var items = Array.isArray(grp.items) ? grp.items : [];
        return (
          '<div class="dup-group-card">' +
            '<h3 class="dup-group-title">' +
              '<span>🔁 ' + escapeHtml(grp.displayTitle || grp.normalizedKey || '重複曲組') + '</span>' +
              '<span class="status-badge badge-dup">' + items.length + ' 筆</span>' +
            '</h3>' +
            (grp.reason ? '<div class="audit-row-sub" style="margin:-6px 0 10px;">' + escapeHtml(grp.reason) + '</div>' : '') +
            '<div class="dup-items-grid">' +
              items.map(function (it) {
                var fUrl = safeUrl(it.folderUrl);
                return (
                  '<div class="dup-item">' +
                    '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">' +
                      '<span class="code-badge">' + escapeHtml(it.catalogCode || '—') + '</span>' +
                      '<span class="series-chip">' + escapeHtml(it.seriesName || '') + '</span>' +
                      (it.hasScore ? '<span class="status-badge badge-ok">有總譜</span>' : (it.scanStatus === 'scanned' ? '<span class="status-badge badge-warn">缺總譜</span>' : '<span class="status-badge badge-neutral">待掃</span>')) +
                    '</div>' +
                    '<div style="font-weight:700;font-size:13.5px;word-break:break-word;">' + escapeHtml(it.title || '') + '</div>' +
                    (it.composer ? '<div style="font-size:12px;color:var(--text-muted);">' + escapeHtml(it.composer) + '</div>' : '') +
                    '<div style="display:flex;gap:6px;margin-top:4px;">' +
                      (it.catalogId ? '<button type="button" class="btn btn-subtle btn-sm audit-open-piece" data-piece-id="' + escapeHtml(it.catalogId) + '">詳情</button>' : '') +
                      (fUrl ? '<a class="btn btn-outline btn-sm" href="' + escapeHtml(fUrl) + '" target="_blank" rel="noopener noreferrer">開啟 ↗</a>' : '') +
                    '</div>' +
                  '</div>'
                );
              }).join('') +
            '</div>' +
          '</div>'
        );
      }).join('') +
      '</div>'
    );
  }

  function renderSchoolsTab() {
    var schoolsData = dataRef.schools || {};
    var schools = Array.isArray(schoolsData.schools) ? schoolsData.schools : [];
    var dedupNotes = Array.isArray(schoolsData.dedupNotes) ? schoolsData.dedupNotes : [];
    var filtered = global.CMUSearch.filterSchoolItems(dataRef.schoolIndex, schoolQuery, selectedSchoolId);

    var html = [];

    // School metadata pills + search
    html.push(
      '<div class="school-search-bar">' +
        '<input type="search" id="schoolSearchInput" class="search-input" style="padding-left:14px;" value="' + escapeHtml(schoolQuery) + '" placeholder="跨校搜尋曲名、作曲家或校名（共 ' + (dataRef.schoolIndex.length) + ' 筆友校曲目）…" />' +
        '<div class="pill-rail" id="schoolFilterRail">' +
          '<button type="button" class="filter-pill ' + (selectedSchoolId === 'all' ? 'is-active' : '') + '" data-school-id="all">全部學校 <span class="pill-num">' + schools.length + '</span></button>' +
          schools.map(function (s) {
            return (
              '<button type="button" class="filter-pill ' + (selectedSchoolId === s.id ? 'is-active' : '') + '" data-school-id="' + escapeHtml(s.id) + '">' +
                escapeHtml(s.shortName || s.name) + ' <span class="pill-num">' + (s.itemCount || 0) + '</span>' +
              '</button>'
            );
          }).join('') +
        '</div>' +
      '</div>'
    );

    if (dedupNotes.length > 0 && selectedSchoolId === 'all' && !schoolQuery) {
      html.push(
        '<div class="alert-box alert-box-warn" style="margin-bottom:12px;">' +
          '🔁 <strong>外校譜單自動去重紀錄（' + dedupNotes.length + ' 組）</strong>：' +
          dedupNotes.map(function (d) {
            return escapeHtml(d.schoolName) + ' 保留 <code>' + escapeHtml(d.keptFile) + '</code>（忽略較舊之 ' + escapeHtml(d.droppedFile) + '）';
          }).join('；') +
        '</div>'
      );
    }

    // Compact school status strip when showing all and no query
    if (selectedSchoolId === 'all' && !schoolQuery && schools.length > 0) {
      html.push(
        '<div class="school-summary-strip">' +
          schools.map(function (s) {
            var sUrl = safeUrl(s.sourceUrl);
            var stBadge = s.parseStatus === 'ok'
              ? '<span class="status-badge badge-ok">OK</span>'
              : (s.parseStatus === 'partial' ? '<span class="status-badge badge-warn">部分</span>' : '<span class="status-badge badge-danger">' + escapeHtml(s.parseStatus) + '</span>');
            return (
              '<div class="school-meta-card">' +
                '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">' +
                  '<strong>' + escapeHtml(s.shortName || s.name) + '</strong>' + stBadge +
                '</div>' +
                '<div style="color:var(--text-muted);margin-top:2px;">' + escapeHtml(s.fileType || '') + ' · ' + (s.itemCount || 0) + ' 首</div>' +
                (sUrl ? '<a href="' + escapeHtml(sUrl) + '" target="_blank" rel="noopener noreferrer" style="color:var(--gold);font-weight:600;display:inline-block;margin-top:4px;">開啟原檔 ↗</a>' : '') +
              '</div>'
            );
          }).join('') +
        '</div>'
      );
    }

    html.push('<div class="audit-row-sub" style="margin-bottom:10px;">顯示 <strong>' + Math.min(filtered.length, 150) + '</strong> / ' + filtered.length + ' 筆友校曲目' + (filtered.length > 150 ? '（請輸入關鍵字或點選單一學校縮小範圍）' : '') + '</div>');

    if (filtered.length === 0) {
      html.push('<div class="empty-state"><div class="empty-icon">🏫</div><h3 class="empty-title">找不到相符的外校曲目</h3></div>');
      return html.join('');
    }

    var displayItems = filtered.slice(0, 150);
    html.push(
      '<div class="school-result-grid">' +
        displayItems.map(function (it, idx) {
          var sUrl = safeUrl(it.sourceUrl);
          return (
            '<div class="school-entry-card">' +
              '<div class="school-entry-head">' +
                '<span class="school-name-chip">' + escapeHtml(it.schoolName) + '</span>' +
                (it.catalogCode ? '<span class="code-badge">' + escapeHtml(it.catalogCode) + '</span>' : '') +
              '</div>' +
              '<div class="school-entry-title">' + escapeHtml(it.title || '未命名') + '</div>' +
              '<div class="school-entry-meta">' +
                (it.composer ? escapeHtml(it.composer) : '作曲未標註') +
                (it.arranger ? ' · 編：' + escapeHtml(it.arranger) : '') +
                (it.matchedCatalogIds && it.matchedCatalogIds.length > 0 ? ' · <span style="color:var(--ok);font-weight:600;">本團亦有</span>' : '') +
              '</div>' +
              '<div style="display:flex;gap:6px;margin-top:auto;padding-top:6px;">' +
                '<button type="button" class="btn btn-subtle btn-sm audit-borrow-btn" data-filtered-idx="' + idx + '">+ 借譜籃</button>' +
                (sUrl ? '<a class="btn btn-outline btn-sm" href="' + escapeHtml(sUrl) + '" target="_blank" rel="noopener noreferrer">譜單 ↗</a>' : '') +
              '</div>' +
            '</div>'
          );
        }).join('') +
      '</div>'
    );

    // Store current slice for button lookup
    global._auditLastSchoolSlice = displayItems;
    return html.join('');
  }

  function renderActiveTab() {
    var container = document.getElementById('auditTabContent');
    if (!container) return;

    document.querySelectorAll('.subtab-btn').forEach(function (btn) {
      var isAct = btn.getAttribute('data-audit-tab') === activeTab;
      btn.classList.toggle('is-active', isAct);
      btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
    });

    if (activeTab === 'missing_score') {
      container.innerHTML = renderMissingTab();
    } else if (activeTab === 'icloud') {
      container.innerHTML = renderIcloudTab();
    } else if (activeTab === 'duplicates') {
      container.innerHTML = renderDuplicatesTab();
    } else if (activeTab === 'schools') {
      container.innerHTML = renderSchoolsTab();
    }

    // Bind dynamic inputs with IME composition guard so CJK typing never breaks
    var subInp = document.getElementById('auditSubFilterInput');
    if (subInp) {
      var subComposing = false;
      var applySubFilter = function () {
        subFilter = subInp.value;
        var pos = subInp.selectionStart;
        renderActiveTab();
        var next = document.getElementById('auditSubFilterInput');
        if (next) {
          next.focus();
          try { next.setSelectionRange(pos, pos); } catch (_e) {}
        }
      };
      subInp.addEventListener('compositionstart', function () { subComposing = true; });
      subInp.addEventListener('compositionend', function () { subComposing = false; applySubFilter(); });
      subInp.addEventListener('input', function () { if (!subComposing) applySubFilter(); });
    }

    var schInp = document.getElementById('schoolSearchInput');
    if (schInp) {
      var schComposing = false;
      var applySchFilter = function () {
        schoolQuery = schInp.value;
        var pos = schInp.selectionStart;
        renderActiveTab();
        var next = document.getElementById('schoolSearchInput');
        if (next) {
          next.focus();
          try { next.setSelectionRange(pos, pos); } catch (_e) {}
        }
      };
      schInp.addEventListener('compositionstart', function () { schComposing = true; });
      schInp.addEventListener('compositionend', function () { schComposing = false; applySchFilter(); });
      schInp.addEventListener('input', function () { if (!schComposing) applySchFilter(); });
    }
  }

  function render(data) {
    if (data) dataRef = data;
    renderKpis();
    renderActiveTab();
  }

  function init(options) {
    deps = Object.assign(deps, options || {});

    document.querySelectorAll('.subtab-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        activeTab = btn.getAttribute('data-audit-tab') || 'missing_score';
        subFilter = '';
        renderActiveTab();
      });
    });

    var content = document.getElementById('auditTabContent');
    if (content) {
      content.addEventListener('click', function (e) {
        var pill = e.target.closest('[data-school-id]');
        if (pill) {
          selectedSchoolId = pill.getAttribute('data-school-id') || 'all';
          renderActiveTab();
          return;
        }
        var openBtn = e.target.closest('.audit-open-piece');
        if (openBtn) {
          deps.onOpenPiece(openBtn.getAttribute('data-piece-id'));
          return;
        }
        var borrowBtn = e.target.closest('.audit-borrow-btn');
        if (borrowBtn && global._auditLastSchoolSlice) {
          var idx = Number(borrowBtn.getAttribute('data-filtered-idx'));
          var entry = global._auditLastSchoolSlice[idx];
          if (entry) {
            global.CMUCart.addSchoolBorrow(entry);
            deps.onCartChanged();
          }
        }
      });
    }
  }

  global.CMUAudit = {
    init: init,
    render: render
  };
})(window);
