/* ============================================================================
   CMU 管樂譜庫 v11.0 — drawer.js
   Right slide-over detail drawer on desktop, bottom sheet on mobile (<=768px).
   Pinned ⭐ 總譜 PDF CTA, part PDFs, section folders, -譜況.txt, .icloud warning,
   cross-reference partner schools, and cart actions.
   ============================================================================ */
(function (global) {
  'use strict';

  var currentPiece = null;
  var lastFocusedEl = null;
  var closeTimer = null;

  var deps = {
    onCartToggle: function () {},
    onBorrowAdd: function () {}
  };

  function escapeHtml(s) { return global.CMUSearch.escapeHtml(s); }
  function safeUrl(u) { return global.CMUSearch.safeUrl(u); }

  function formatInstrumentLabel(inst) {
    return inst === 'Bass' ? 'Bass/Tuba' : inst;
  }

  function renderBadges(piece) {
    var badges = [];
    if (piece.hasScore) {
      badges.push('<span class="status-badge badge-ok">⭐ 有總譜</span>');
    } else if (piece.missingScore) {
      badges.push('<span class="status-badge badge-warn">⚠️ 缺總譜</span>');
    } else if (piece.scanStatus === 'shallow') {
      badges.push('<span class="status-badge badge-neutral">待深度掃描</span>');
    }
    if (piece.hasIcloud) {
      badges.push('<span class="status-badge badge-danger">☁️ .icloud (' + (piece.icloudCount || 1) + ')</span>');
    }
    if (piece.duplicateGroupId) {
      badges.push('<span class="status-badge badge-dup">🔁 疑似重複</span>');
    }
    return badges.join('');
  }

  function renderScoreButtons(piece) {
    var scores = (piece.scoreFiles || []).filter(function (f) { return f && safeUrl(f.url); });
    if (scores.length === 0) {
      if (piece.missingScore) {
        return '<div class="alert-box alert-box-warn">⚠️ 此曲已完成實體檔案掃描，但尚未偵測到含「總譜 / Score / Conductor」之 PDF。請譜務幹部確認是否需補上傳或確認檔名。</div>';
      }
      if (piece.scanStatus === 'shallow') {
        return '<div class="alert-box alert-box-warn">ℹ️ 此曲目資料夾已完成目錄盤點（可點擊下方 Drive 資料夾查看），尚未執行 depth-2 檔案級掃描。</div>';
      }
      return '<div class="drawer-kv-value" style="color:var(--text-muted);font-weight:500;">暫無總譜 PDF 連結</div>';
    }
    return (
      '<div class="score-cta-list">' +
      scores.map(function (f) {
        var label = f.name || '總譜 PDF';
        return (
          '<a class="score-cta-btn" href="' + escapeHtml(safeUrl(f.url)) + '" target="_blank" rel="noopener noreferrer">' +
            '<span class="score-cta-name">⭐ ' + escapeHtml(label) + '</span>' +
            '<span aria-hidden="true">開啟 ↗</span>' +
          '</a>'
        );
      }).join('') +
      '</div>'
    );
  }

  function renderLinkGrid(items, icon, emptyText) {
    var valid = (items || []).filter(function (f) { return f && safeUrl(f.url); });
    if (valid.length === 0) {
      return emptyText ? '<div style="font-size:12.5px;color:var(--text-muted);">' + escapeHtml(emptyText) + '</div>' : '';
    }
    return (
      '<div class="link-btn-grid">' +
      valid.map(function (f) {
        var display = f.instrument
          ? formatInstrumentLabel(f.instrument) + (f.name && f.name.indexOf(f.instrument) === -1 ? ' · ' + f.name : '')
          : (f.name || '連結');
        if (typeof f.fileCount === 'number' && f.fileCount > 0) {
          display = (f.name || formatInstrumentLabel(f.instrument || '')) + ' (' + f.fileCount + ')';
        }
        return (
          '<a class="resource-link-btn" href="' + escapeHtml(safeUrl(f.url)) + '" target="_blank" rel="noopener noreferrer" title="' + escapeHtml(f.name || display) + '">' +
            '<span>' + icon + ' ' + escapeHtml(display) + '</span>' +
            '<span aria-hidden="true">↗</span>' +
          '</a>'
        );
      }).join('') +
      '</div>'
    );
  }

  function updateFooterCartBtn() {
    var footer = document.getElementById('drawerFooter');
    if (!footer || !currentPiece) return;
    var inCart = global.CMUCart.hasPiece(currentPiece.id);
    var folderUrl = safeUrl(currentPiece.folderUrl);
    footer.innerHTML = (
      '<button type="button" class="btn ' + (inCart ? 'btn-accent' : 'btn-primary') + '" id="drawerCartBtn">' +
        (inCart ? '✓ 已在選曲籃（點擊移除）' : '+ 加入演出／排練籃') +
      '</button>' +
      (folderUrl
        ? '<a class="btn btn-outline" href="' + escapeHtml(folderUrl) + '" target="_blank" rel="noopener noreferrer">開啟 Drive 譜夾 ↗</a>'
        : '')
    );
    var btn = document.getElementById('drawerCartBtn');
    if (btn) {
      btn.addEventListener('click', function () {
        global.CMUCart.togglePiece(currentPiece);
        updateFooterCartBtn();
        deps.onCartToggle();
      });
    }
  }

  function open(piece) {
    if (!piece) return;
    currentPiece = piece;
    lastFocusedEl = document.activeElement;

    var overlay = document.getElementById('drawerOverlay');
    var drawer = document.getElementById('pieceDrawer');
    var codeEl = document.getElementById('drawerCode');
    var seriesEl = document.getElementById('drawerSeries');
    var badgesEl = document.getElementById('drawerStatusBadges');
    var bodyEl = document.getElementById('drawerBody');
    if (!overlay || !drawer || !bodyEl) return;

    if (closeTimer) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }

    if (codeEl) codeEl.textContent = piece.catalogCode || '未編號';
    if (seriesEl) seriesEl.textContent = piece.seriesName || piece.seriesGroup || '其他';
    if (badgesEl) badgesEl.innerHTML = renderBadges(piece);

    var aliases = Array.isArray(piece.aliases) ? piece.aliases.filter(Boolean) : [];
    var icloudFiles = Array.isArray(piece.icloudFiles) ? piece.icloudFiles : [];
    var schoolMatches = Array.isArray(piece.schoolMatches) ? piece.schoolMatches : [];
    var partFolders = Array.isArray(piece.partFolders) ? piece.partFolders : [];
    var partFiles = Array.isArray(piece.partFiles) ? piece.partFiles : [];
    var conditionFiles = Array.isArray(piece.conditionFiles) ? piece.conditionFiles : [];
    var otherFiles = Array.isArray(piece.otherFiles) ? piece.otherFiles : [];

    var html = [];

    // Title & Composer Header
    html.push(
      '<div>' +
        '<h2 class="drawer-title" id="drawerTitle">' + escapeHtml(piece.title || piece.originalFolderName || '未命名曲目') + '</h2>' +
        '<div class="drawer-composer">' +
          (piece.composer ? '作曲：' + escapeHtml(piece.composer) : '作曲：未登錄') +
          (piece.arranger ? ' · 編曲：' + escapeHtml(piece.arranger) : '') +
        '</div>' +
      '</div>'
    );

    // Pinned Score PDF Section
    html.push(
      '<div class="drawer-section">' +
        '<h3 class="drawer-section-title">總譜 PDF（置頂快速開啟）</h3>' +
        renderScoreButtons(piece) +
      '</div>'
    );

    // .icloud anomaly warning
    if (piece.hasIcloud && icloudFiles.length > 0) {
      html.push(
        '<div class="alert-box alert-box-danger">' +
          '<strong>☁️ 偵測到 ' + icloudFiles.length + ' 個 .icloud 幽靈佔位檔</strong><br />' +
          '以下檔案未從原電腦完成同步，需重新上傳實體 PDF：<br />' +
          icloudFiles.slice(0, 6).map(function (f) {
            return '• ' + escapeHtml(f.name || '') + (f.parentName ? '（' + escapeHtml(f.parentName) + '）' : '');
          }).join('<br />') +
          (icloudFiles.length > 6 ? '<br />…另有 ' + (icloudFiles.length - 6) + ' 筆，請至「幹部巡檢」查看完整清單。' : '') +
        '</div>'
      );
    }

    // Multilingual Aliases
    if (aliases.length > 0) {
      html.push(
        '<div class="drawer-section">' +
          '<h3 class="drawer-section-title">多語別名／檢索關鍵字</h3>' +
          '<div class="alias-tags">' +
            aliases.map(function (a) { return '<span class="alias-tag">' + escapeHtml(a) + '</span>'; }).join('') +
          '</div>' +
        '</div>'
      );
    }

    // Metadata KV Grid
    var kvItems = [
      { label: '原始資料夾', value: piece.originalFolderName || '—' },
      { label: '系列群組', value: piece.seriesGroup || '其他' },
      { label: '難度 / 級數', value: piece.grade || '—' },
      { label: '演出長度', value: piece.duration || '—' },
      { label: '出版社', value: piece.publisher || '—' },
      { label: '資料來源', value: piece.sourceSheet || 'Google Drive' }
    ];
    html.push(
      '<div class="drawer-section">' +
        '<h3 class="drawer-section-title">藏譜資訊</h3>' +
        '<div class="drawer-kv-grid">' +
          kvItems.map(function (kv) {
            return '<div class="drawer-kv"><div class="drawer-kv-label">' + escapeHtml(kv.label) + '</div><div class="drawer-kv-value">' + escapeHtml(kv.value) + '</div></div>';
          }).join('') +
        '</div>' +
        (piece.notes
          ? '<div class="drawer-kv"><div class="drawer-kv-label">藏譜主表備註</div><div class="drawer-kv-value">' + escapeHtml(piece.notes) + '</div></div>'
          : '') +
      '</div>'
    );

    // Instrument Section Folders
    if (partFolders.length > 0) {
      html.push(
        '<div class="drawer-section">' +
          '<h3 class="drawer-section-title">樂器分部資料夾（' + partFolders.length + '）</h3>' +
          renderLinkGrid(partFolders, '📁', '') +
        '</div>'
      );
    }

    // Part PDFs
    if (partFiles.length > 0) {
      html.push(
        '<div class="drawer-section">' +
          '<h3 class="drawer-section-title">分譜 PDF（' + partFiles.length + '）</h3>' +
          renderLinkGrid(partFiles.slice(0, 40), '📄', '') +
          (partFiles.length > 40 ? '<div style="font-size:12px;color:var(--text-muted);">僅顯示前 40 份，其餘請直接開啟 Drive 譜夾檢視。</div>' : '') +
        '</div>'
      );
    }

    // -譜況.txt & Other Files
    if (conditionFiles.length > 0) {
      html.push(
        '<div class="drawer-section">' +
          '<h3 class="drawer-section-title">譜況紀錄檔（-譜況.txt）</h3>' +
          renderLinkGrid(conditionFiles, '📝', '') +
        '</div>'
      );
    }

    if (otherFiles.length > 0) {
      html.push(
        '<div class="drawer-section">' +
          '<h3 class="drawer-section-title">其他附件（' + otherFiles.length + '）</h3>' +
          renderLinkGrid(otherFiles.slice(0, 12), '📎', '') +
        '</div>'
      );
    }

    // Cross-reference: Partner Schools
    html.push(
      '<div class="drawer-section">' +
        '<h3 class="drawer-section-title">哪些外校也有這首？（' + schoolMatches.length + '）</h3>' +
        (schoolMatches.length === 0
          ? '<div style="font-size:12.5px;color:var(--text-muted);">目前在 14 間外校譜單中尚未比對到同名曲目。</div>'
          : schoolMatches.map(function (sm, idx) {
              var sUrl = safeUrl(sm.sourceUrl);
              return (
                '<div class="school-match-item">' +
                  '<div style="min-width:0;flex:1;">' +
                    '<div style="font-weight:700;font-size:13px;">' + escapeHtml(sm.schoolName) + (sm.catalogCode ? ' · ' + escapeHtml(sm.catalogCode) : '') + '</div>' +
                    '<div style="font-size:12px;color:var(--text-muted);">' + escapeHtml(sm.title) + (sm.composer ? ' — ' + escapeHtml(sm.composer) : '') + '</div>' +
                  '</div>' +
                  '<div style="display:flex;gap:5px;flex-shrink:0;">' +
                    (sUrl ? '<a class="btn btn-outline btn-sm" href="' + escapeHtml(sUrl) + '" target="_blank" rel="noopener noreferrer">譜單 ↗</a>' : '') +
                    '<button type="button" class="btn btn-subtle btn-sm drawer-borrow-btn" data-school-idx="' + idx + '">+ 借譜籃</button>' +
                  '</div>' +
                '</div>'
              );
            }).join('')) +
      '</div>'
    );

    bodyEl.innerHTML = html.join('');
    updateFooterCartBtn();

    // Wire borrow buttons inside drawer
    bodyEl.querySelectorAll('.drawer-borrow-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var idx = Number(btn.getAttribute('data-school-idx'));
        var sm = schoolMatches[idx];
        if (sm) {
          global.CMUCart.addSchoolBorrow(sm);
          deps.onBorrowAdd();
        }
      });
    });

    overlay.classList.remove('is-hidden');
    overlay.setAttribute('aria-hidden', 'false');
    document.body.classList.add('drawer-open');
    // Force reflow for smooth transition
    void overlay.offsetWidth;
    overlay.classList.add('is-open');
    drawer.focus();
  }

  function close() {
    var overlay = document.getElementById('drawerOverlay');
    if (!overlay || overlay.classList.contains('is-hidden')) return;
    overlay.classList.remove('is-open');
    overlay.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('drawer-open');
    currentPiece = null;
    closeTimer = setTimeout(function () {
      overlay.classList.add('is-hidden');
      if (lastFocusedEl && typeof lastFocusedEl.focus === 'function') {
        lastFocusedEl.focus();
      }
    }, 220);
  }

  function init(options) {
    deps = Object.assign(deps, options || {});
    var overlay = document.getElementById('drawerOverlay');
    var closeBtn = document.getElementById('drawerCloseBtn');
    if (closeBtn) closeBtn.addEventListener('click', close);
    if (overlay) {
      overlay.addEventListener('click', function (e) {
        if (e.target === overlay) close();
      });
    }
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') close();
    });
  }

  global.CMUDrawer = {
    init: init,
    open: open,
    close: close
  };
})(window);
