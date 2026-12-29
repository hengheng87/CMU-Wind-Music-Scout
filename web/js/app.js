/* ============================================================================
   CMU 管樂譜庫 v11.0 — app.js
   Main SPA controller: data loading, theme toggle, view routing, live search
   card grid with incremental rendering, and module wiring.
   ============================================================================ */
(function (global) {
  'use strict';

  var THEME_KEY = 'cmu_wind_theme_v11';
  var PAGE_SIZE = 48;

  var appState = {
    view: 'library',
    query: '',
    series: '全部',
    status: 'all',
    instrument: '',
    sort: 'code',
    visibleLimit: PAGE_SIZE
  };

  var dataStore = {
    catalog: [],
    catalogById: {},
    catalogIndex: [],
    schools: null,
    schoolIndex: [],
    audit: null,
    meta: null
  };

  var lastFilteredItems = [];
  var toastTimer = null;

  function escapeHtml(s) { return global.CMUSearch.escapeHtml(s); }

  function showToast(msg) {
    var container = document.getElementById('toastContainer');
    if (!container) return;
    container.innerHTML = '<div class="toast">' + escapeHtml(msg) + '</div>';
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      container.innerHTML = '';
    }, 2400);
  }

  function showNotice(msg, isError) {
    var el = document.getElementById('globalNotice');
    if (!el) return;
    if (!msg) {
      el.classList.add('is-hidden');
      return;
    }
    el.textContent = msg;
    el.classList.toggle('is-error', !!isError);
    el.classList.remove('is-hidden');
  }

  /* ---- Theme ---- */
  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    try { global.localStorage.setItem(THEME_KEY, theme); } catch (_e) {}
    var metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', theme === 'dark' ? '#0c1322' : '#14213D');
  }

  function initTheme() {
    var saved = '';
    try { saved = global.localStorage.getItem(THEME_KEY) || ''; } catch (_e) {}
    if (saved === 'light' || saved === 'dark') {
      applyTheme(saved);
    } else if (global.matchMedia && global.matchMedia('(prefers-color-scheme: dark)').matches) {
      applyTheme('dark');
    } else {
      applyTheme('light');
    }
    var btn = document.getElementById('themeToggleBtn');
    if (btn) {
      btn.addEventListener('click', function () {
        var cur = document.documentElement.getAttribute('data-theme') || 'light';
        applyTheme(cur === 'dark' ? 'light' : 'dark');
      });
    }
  }

  /* ---- View Routing ---- */
  function switchView(viewName) {
    var allowed = { library: true, cart: true, audit: true };
    if (!allowed[viewName]) viewName = 'library';
    appState.view = viewName;

    document.querySelectorAll('.nav-tab').forEach(function (btn) {
      btn.classList.toggle('is-active', btn.getAttribute('data-view') === viewName);
    });
    document.getElementById('viewLibrary').classList.toggle('is-active', viewName === 'library');
    document.getElementById('viewCart').classList.toggle('is-active', viewName === 'cart');
    document.getElementById('viewAudit').classList.toggle('is-active', viewName === 'audit');

    if (viewName === 'cart') {
      global.CMUCart.renderCartLists();
    } else if (viewName === 'audit') {
      global.CMUAudit.render();
    }

    if (global.location.hash !== '#' + viewName && global.location.hash.indexOf('#piece=') !== 0) {
      try { global.history.replaceState(null, '', '#' + viewName); } catch (_e) {}
    }
  }

  function updateCartBadge(counts) {
    var badge = document.getElementById('cartBadgeCount');
    if (!badge) return;
    var total = counts ? counts.total : global.CMUCart.getCounts().total;
    badge.textContent = String(total);
    badge.classList.toggle('is-hidden', total === 0);
  }

  /* ---- Filter Pill Rendering ---- */
  function buildFilterPills() {
    var seriesCounts = { '全部': dataStore.catalog.length };
    var statusCounts = { all: dataStore.catalog.length, has_score: 0, missing_score: 0, icloud: 0 };
    dataStore.catalog.forEach(function (it) {
      var sg = it.seriesGroup || '其他';
      seriesCounts[sg] = (seriesCounts[sg] || 0) + 1;
      if (it.hasScore) statusCounts.has_score++;
      if (it.missingScore) statusCounts.missing_score++;
      if (it.hasIcloud) statusCounts.icloud++;
    });

    var seriesRail = document.getElementById('seriesFilterRail');
    if (seriesRail) {
      seriesRail.innerHTML = global.CMUSearch.SERIES_GROUPS.map(function (sg) {
        var cnt = seriesCounts[sg] || 0;
        var active = appState.series === sg ? ' is-active' : '';
        return '<button type="button" class="filter-pill' + active + '" data-series="' + escapeHtml(sg) + '">' + escapeHtml(sg) + ' <span class="pill-num">' + cnt + '</span></button>';
      }).join('');
    }

    var statusRail = document.getElementById('statusFilterRail');
    if (statusRail) {
      statusRail.innerHTML = global.CMUSearch.STATUS_FILTERS.map(function (sf) {
        var cnt = statusCounts[sf.id] || 0;
        var active = appState.status === sf.id ? ' is-active' : '';
        return '<button type="button" class="filter-pill' + active + '" data-status="' + escapeHtml(sf.id) + '">' + escapeHtml(sf.label) + ' <span class="pill-num">' + cnt + '</span></button>';
      }).join('');
    }

    var instRail = document.getElementById('instrumentFilterRail');
    if (instRail) {
      instRail.innerHTML =
        '<button type="button" class="filter-pill' + (appState.instrument === '' ? ' is-active' : '') + '" data-instrument="">不限</button>' +
        global.CMUSearch.INSTRUMENT_FILTERS.map(function (ins) {
          var active = appState.instrument === ins.id ? ' is-active' : '';
          return '<button type="button" class="filter-pill' + active + '" data-instrument="' + escapeHtml(ins.id) + '">' + escapeHtml(ins.label) + '</button>';
        }).join('');
    }
  }

  /* ---- Card Grid Rendering ---- */
  function renderCardHtml(piece) {
    var inCart = global.CMUCart.hasPiece(piece.id);
    var aliasHint = (Array.isArray(piece.aliases) && piece.aliases[0]) ? piece.aliases[0] : '';
    var badges = [];
    if (piece.hasScore) {
      badges.push('<span class="status-badge badge-ok">⭐ 有總譜</span>');
    } else if (piece.missingScore) {
      badges.push('<span class="status-badge badge-warn">⚠️ 缺總譜</span>');
    } else if (piece.scanStatus === 'shallow') {
      badges.push('<span class="status-badge badge-neutral">待掃描</span>');
    }
    if (piece.hasIcloud) {
      badges.push('<span class="status-badge badge-danger">☁️ .icloud</span>');
    }
    if (piece.duplicateGroupId) {
      badges.push('<span class="status-badge badge-dup">🔁 重複</span>');
    }
    if (Array.isArray(piece.schoolMatches) && piece.schoolMatches.length > 0) {
      badges.push('<span class="status-badge badge-info">🏫 ' + piece.schoolMatches.length + ' 校有譜</span>');
    }

    var partSummaryParts = [];
    if (piece.partFolderCount > 0) partSummaryParts.push(piece.partFolderCount + ' 分部夾');
    if (piece.partFileCount > 0) partSummaryParts.push(piece.partFileCount + ' 分譜');
    var partSummary = partSummaryParts.length > 0
      ? partSummaryParts.join(' · ')
      : (piece.scanStatus === 'shallow' ? '點擊開啟譜夾詳情' : '無分譜檔');

    return (
      '<article class="piece-card" role="listitem" tabindex="0" data-piece-id="' + escapeHtml(piece.id) + '">' +
        '<div class="card-top">' +
          '<div class="card-code-group">' +
            '<span class="code-badge">' + escapeHtml(piece.catalogCode || '—') + '</span>' +
            '<span class="series-chip">' + escapeHtml(piece.seriesName || piece.seriesGroup || '其他') + '</span>' +
          '</div>' +
        '</div>' +
        '<h3 class="card-title">' + escapeHtml(piece.title || piece.originalFolderName || '未命名曲目') + '</h3>' +
        (aliasHint ? '<div class="card-alias">' + escapeHtml(aliasHint) + '</div>' : '') +
        '<div class="card-composer">' + escapeHtml(piece.composer || '作曲家未標註') + (piece.arranger ? ' · 編：' + escapeHtml(piece.arranger) : '') + '</div>' +
        '<div class="card-badges">' + badges.join('') + '</div>' +
        '<div class="card-footer">' +
          '<span class="card-part-summary">' + escapeHtml(partSummary) + '</span>' +
          '<button type="button" class="card-cart-btn' + (inCart ? ' is-in-cart' : '') + '" data-cart-piece-id="' + escapeHtml(piece.id) + '">' +
            (inCart ? '✓ 已選' : '+ 選曲籃') +
          '</button>' +
        '</div>' +
      '</article>'
    );
  }

  function renderLibraryResults(resetLimit) {
    if (resetLimit) appState.visibleLimit = PAGE_SIZE;

    var res = global.CMUSearch.filterCatalog(dataStore.catalogIndex, appState);
    lastFilteredItems = res.items;

    var summary = document.getElementById('resultsSummary');
    var perfChip = document.getElementById('searchPerfChip');
    var grid = document.getElementById('pieceGrid');
    var empty = document.getElementById('libraryEmptyState');
    var loadMoreWrap = document.getElementById('loadMoreWrap');
    var loadMoreBtn = document.getElementById('loadMoreBtn');

    if (summary) {
      summary.innerHTML = '找到 <strong>' + res.items.length + '</strong> / ' + dataStore.catalog.length + ' 首曲目';
    }
    if (perfChip) {
      perfChip.textContent = res.elapsedMs.toFixed(1) + ' ms';
      perfChip.classList.remove('is-hidden');
    }

    if (res.items.length === 0) {
      grid.classList.add('is-hidden');
      loadMoreWrap.classList.add('is-hidden');
      empty.classList.remove('is-hidden');
      return;
    }

    empty.classList.add('is-hidden');
    grid.classList.remove('is-hidden');

    var slice = res.items.slice(0, appState.visibleLimit);
    grid.innerHTML = slice.map(renderCardHtml).join('');

    var remaining = res.items.length - slice.length;
    if (remaining > 0) {
      loadMoreWrap.classList.remove('is-hidden');
      loadMoreBtn.textContent = '顯示更多曲目（還有 ' + remaining + ' 首）';
    } else {
      loadMoreWrap.classList.add('is-hidden');
    }
  }

  function resetAllFilters() {
    appState.query = '';
    appState.series = '全部';
    appState.status = 'all';
    appState.instrument = '';
    var inp = document.getElementById('librarySearchInput');
    var clearBtn = document.getElementById('searchClearBtn');
    if (inp) inp.value = '';
    if (clearBtn) clearBtn.classList.add('is-hidden');
    buildFilterPills();
    renderLibraryResults(true);
  }

  function openPieceById(id) {
    var piece = dataStore.catalogById[id];
    if (piece) {
      global.CMUDrawer.open(piece);
    } else {
      showToast('找不到曲目資料');
    }
  }

  /* ---- Data Loading ---- */
  function fetchJsonWithFallback(filename) {
    var primary = './data/' + filename;
    var fallback = '../data/' + filename;
    return fetch(primary, { cache: 'no-cache' })
      .then(function (resp) {
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        return resp.json();
      })
      .catch(function () {
        return fetch(fallback, { cache: 'no-cache' }).then(function (r2) {
          if (!r2.ok) throw new Error('HTTP ' + r2.status);
          return r2.json();
        });
      });
  }

  function loadAllData() {
    Promise.all([
      fetchJsonWithFallback('catalog.json'),
      fetchJsonWithFallback('schools.json'),
      fetchJsonWithFallback('audit.json'),
      fetchJsonWithFallback('meta.json')
    ])
      .then(function (results) {
        var catalogJson = results[0] || {};
        var schoolsJson = results[1] || {};
        var auditJson = results[2] || {};
        var metaJson = results[3] || {};

        dataStore.catalog = Array.isArray(catalogJson.items) ? catalogJson.items : [];
        dataStore.catalogById = {};
        dataStore.catalog.forEach(function (item) {
          if (item && item.id) dataStore.catalogById[item.id] = item;
        });
        dataStore.catalogIndex = global.CMUSearch.buildCatalogSearchIndex(dataStore.catalog);

        dataStore.schools = schoolsJson;
        dataStore.schoolIndex = global.CMUSearch.buildSchoolSearchIndex(
          Array.isArray(schoolsJson.items) ? schoolsJson.items : []
        );
        dataStore.audit = auditJson;
        dataStore.meta = metaJson;

        var subtitle = document.getElementById('headerMetaSubtitle');
        if (subtitle) {
          var schCount = (schoolsJson.summary && schoolsJson.summary.totalSchools) || (metaJson.counts && metaJson.counts.schools) || 0;
          subtitle.textContent = dataStore.catalog.length + ' 首本團曲目 · ' + schCount + ' 校外校譜單';
        }

        if (metaJson && metaJson.fullFileScanComplete === false && metaJson.scanProgressPercent != null) {
          showNotice(
            '資料狀態：目錄清單已 100% 同步；實體檔案深度掃描進度 ' +
            Number(metaJson.scanProgressPercent).toFixed(1) +
            '%（尚未深度掃描之曲目標記為「待掃描」，不會誤報缺總譜）。',
            false
          );
        }

        var skel = document.getElementById('librarySkeleton');
        if (skel) skel.classList.add('is-hidden');

        buildFilterPills();
        renderLibraryResults(true);
        global.CMUAudit.render(dataStore);

        // Handle deep link #piece=<id> or #cart / #audit
        var hash = global.location.hash || '';
        if (hash === '#cart') switchView('cart');
        else if (hash === '#audit') switchView('audit');
        else if (hash.indexOf('#piece=') === 0) {
          var pid = decodeURIComponent(hash.slice(7));
          if (dataStore.catalogById[pid]) global.CMUDrawer.open(dataStore.catalogById[pid]);
        }
      })
      .catch(function (err) {
        var skel = document.getElementById('librarySkeleton');
        if (skel) skel.classList.add('is-hidden');
        var summary = document.getElementById('resultsSummary');
        if (summary) summary.textContent = '無法載入資料檔';
        showNotice(
          '無法讀取 ./data/*.json（' + (err && err.message ? err.message : '網路或路徑錯誤') +
          '）。若於本機測試，請先執行 python -m sync.build_site 並透過本機 HTTP 伺服器預覽（例如 python -m http.server -d dist/site）。',
          true
        );
      });
  }

  /* ---- Event Wiring ---- */
  function bindEvents() {
    document.querySelectorAll('.nav-tab').forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchView(btn.getAttribute('data-view'));
      });
    });

    var brandHome = document.getElementById('brandHome');
    if (brandHome) {
      brandHome.addEventListener('click', function () { switchView('library'); });
      brandHome.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); switchView('library'); }
      });
    }

    var searchInput = document.getElementById('librarySearchInput');
    var clearBtn = document.getElementById('searchClearBtn');
    if (searchInput) {
      searchInput.addEventListener('input', function () {
        appState.query = searchInput.value;
        if (clearBtn) clearBtn.classList.toggle('is-hidden', !searchInput.value);
        renderLibraryResults(true);
      });
    }
    if (clearBtn) {
      clearBtn.addEventListener('click', function () {
        appState.query = '';
        searchInput.value = '';
        clearBtn.classList.add('is-hidden');
        renderLibraryResults(true);
        searchInput.focus();
      });
    }

    var sortSelect = document.getElementById('sortSelect');
    if (sortSelect) {
      sortSelect.addEventListener('change', function () {
        appState.sort = sortSelect.value;
        renderLibraryResults(true);
      });
    }

    var resetBtn = document.getElementById('resetFiltersBtn');
    if (resetBtn) resetBtn.addEventListener('click', resetAllFilters);

    var emptyReset = document.getElementById('emptyResetBtn');
    if (emptyReset) emptyReset.addEventListener('click', resetAllFilters);

    var emptyGoBatch = document.getElementById('emptyGoBatchBtn');
    if (emptyGoBatch) emptyGoBatch.addEventListener('click', function () { switchView('cart'); });

    var loadMoreBtn = document.getElementById('loadMoreBtn');
    if (loadMoreBtn) {
      loadMoreBtn.addEventListener('click', function () {
        appState.visibleLimit += PAGE_SIZE;
        renderLibraryResults(false);
      });
    }

    // Filter pill delegation
    var seriesRail = document.getElementById('seriesFilterRail');
    if (seriesRail) {
      seriesRail.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-series]');
        if (!btn) return;
        appState.series = btn.getAttribute('data-series');
        buildFilterPills();
        renderLibraryResults(true);
      });
    }

    var statusRail = document.getElementById('statusFilterRail');
    if (statusRail) {
      statusRail.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-status]');
        if (!btn) return;
        appState.status = btn.getAttribute('data-status');
        buildFilterPills();
        renderLibraryResults(true);
      });
    }

    var instRail = document.getElementById('instrumentFilterRail');
    if (instRail) {
      instRail.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-instrument]');
        if (!btn) return;
        var next = btn.getAttribute('data-instrument');
        appState.instrument = appState.instrument === next ? '' : next;
        buildFilterPills();
        renderLibraryResults(true);
      });
    }

    // Card grid delegation
    var grid = document.getElementById('pieceGrid');
    if (grid) {
      grid.addEventListener('click', function (e) {
        var cartBtn = e.target.closest('[data-cart-piece-id]');
        if (cartBtn) {
          e.stopPropagation();
          var pid = cartBtn.getAttribute('data-cart-piece-id');
          var piece = dataStore.catalogById[pid];
          if (piece) {
            var nowIn = global.CMUCart.togglePiece(piece);
            cartBtn.classList.toggle('is-in-cart', nowIn);
            cartBtn.textContent = nowIn ? '✓ 已選' : '+ 選曲籃';
          }
          return;
        }
        var card = e.target.closest('.piece-card');
        if (card) openPieceById(card.getAttribute('data-piece-id'));
      });

      grid.addEventListener('keydown', function (e) {
        if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('piece-card')) {
          e.preventDefault();
          openPieceById(e.target.getAttribute('data-piece-id'));
        }
      });
    }
  }

  function bootstrap() {
    initTheme();
    global.CMUCart.init({
      getCatalogIndex: function () { return dataStore.catalogIndex; },
      getSchoolIndex: function () { return dataStore.schoolIndex; },
      onChange: function (counts) {
        updateCartBadge(counts);
        // Sync card button states softly if visible
        document.querySelectorAll('.card-cart-btn[data-cart-piece-id]').forEach(function (btn) {
          var inC = global.CMUCart.hasPiece(btn.getAttribute('data-cart-piece-id'));
          btn.classList.toggle('is-in-cart', inC);
          btn.textContent = inC ? '✓ 已選' : '+ 選曲籃';
        });
      },
      onOpenPiece: openPieceById,
      toast: showToast
    });
    global.CMUDrawer.init({
      onCartToggle: function () { renderLibraryResults(false); },
      onBorrowAdd: function () { updateCartBadge(); }
    });
    global.CMUAudit.init({
      onOpenPiece: openPieceById,
      onCartChanged: function () { updateCartBadge(); }
    });
    bindEvents();
    loadAllData();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
})(window);
