/* ==========================================================================
   i-will-read I Will Read · 交互原型逻辑
   说明：这是纯前端原型，用内存状态模拟浏览器页签、收藏库与存储目录。
   真实插件中对应的实现方式见根目录《技术方案.md》。
   ========================================================================== */
(function () {
  'use strict';

  /* ------------------------------------------------------------------------
     Small helpers
     ------------------------------------------------------------------------ */

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      if (ch === '&') return '&amp;';
      if (ch === '<') return '&lt;';
      if (ch === '>') return '&gt;';
      if (ch === '"') return '&quot;';
      return '&#39;';
    });
  }

  function icon(name, extraClass) {
    return '<svg class="ic ' + (extraClass || '') + '" aria-hidden="true"><use href="#i-' + name + '"/></svg>';
  }

  function brandSvg() {
    return '<svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="9" fill="currentColor"/><path d="M10 8.5h12v15.2l-6-4.3-6 4.3z" fill="#fff"/><path d="M12.8 12.2h6.4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';
  }

  function firstChar(text) {
    var arr = Array.from(String(text == null ? '' : text).trim());
    return arr.length ? arr[0] : '·';
  }

  function faviconHtml(meta, size, dot) {
    var cls = 'favicon';
    if (size === 'sm') cls += ' favicon--sm';
    else if (size === 'xs') cls += ' favicon--xs';
    if (dot) cls += ' has-dot';
    var bg = meta && meta.color ? meta.color : '#486056';
    var inner;
    if (meta && meta.isNewTab) {
      inner = '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M10 8.5h12v15.2l-6-4.3-6 4.3z" fill="#fff"/></svg>';
    } else {
      inner = esc(meta && meta.letter ? meta.letter : '·');
    }
    return '<span class="' + cls + '" style="--fav-bg:' + esc(bg) + '" aria-hidden="true">' + inner + '</span>';
  }

  function displayUrl(url) {
    return String(url || '').replace(/^https?:\/\//i, '').replace(/^www\./i, '');
  }

  function urlKey(raw) {
    var s = String(raw == null ? '' : raw).trim();
    if (!s) return '';
    try {
      var u = new URL(s);
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        return u.origin + u.pathname + u.search + u.hash;
      }
    } catch (err) {}
    return s;
  }

  function isCollectableUrl(url) {
    return /^https?:\/\//i.test(String(url || '').trim());
  }

  function isSameTag(a, b) {
    return String(a).toLocaleLowerCase() === String(b).toLocaleLowerCase();
  }

  function cleanTag(raw) {
    return String(raw == null ? '' : raw).trim().replace(/^#+/, '').replace(/\s+/g, ' ');
  }

  function matchesQuery(item, query) {
    var q = String(query || '').trim().toLowerCase();
    if (!q) return true;
    var tokens = q.split(/\s+/).filter(Boolean);
    if (!tokens.length) return true;
    var haystack = [item.title || '', item.url || '', item.note || ''].join('\n').toLowerCase();
    for (var i = 0; i < tokens.length; i++) {
      if (haystack.indexOf(tokens[i]) === -1) return false;
    }
    return true;
  }

  /* ------------------------------------------------------------------------
     Tag palette (colors are derived from the tag name; no tag table needed)
     ------------------------------------------------------------------------ */

  var TAG_STYLES = {
    '稍后读': { bg: '#fbf0dd', ink: '#8a5a16' },
    '设计': { bg: '#f2eaf7', ink: '#754592' },
    '前端': { bg: '#e6f0ec', ink: '#256450' },
    '工具': { bg: '#e8eef8', ink: '#365e99' },
    '阅读': { bg: '#fcedea', ink: '#9a4b3c' }
  };

  var TAG_PALETTE = [
    { bg: '#e8f0fb', ink: '#3e5f99' },
    { bg: '#f6ebdf', ink: '#845a2a' },
    { bg: '#eaeaf7', ink: '#4f53a0' },
    { bg: '#e9f2e3', ink: '#476b34' },
    { bg: '#f7e9ee', ink: '#8b4660' },
    { bg: '#e4f2f1', ink: '#2f6b67' }
  ];

  function tagStyle(tag) {
    if (TAG_STYLES[tag]) return TAG_STYLES[tag];
    var sum = 0;
    var text = String(tag || '');
    for (var i = 0; i < text.length; i++) sum = (sum + text.charCodeAt(i) * (i + 3)) % 9973;
    return TAG_PALETTE[sum % TAG_PALETTE.length];
  }

  /* ------------------------------------------------------------------------
     Seed data — a small reading list and a mock browser window
     ------------------------------------------------------------------------ */

  var SEED_TAG_ORDER = ['稍后读', '设计', '前端', '工具', '阅读'];

  var SEED_ITEMS = [
    {
      id: 'it-figma-tokens',
      title: '设计 Tokens 落地实践：从变量到主题',
      url: 'https://www.figma.com/blog/design-tokens-in-2026/',
      domain: 'figma.com',
      color: '#f05a2b',
      letter: 'F',
      tags: ['设计', '稍后读'],
      note: '重点看第 3 节的双层 Token 命名——基础变量和语义变量分开后，主题切换会轻很多，和我们现在的颜色变量可以一一对上。下次设计评审前过一遍。',
      fresh: false
    },
    {
      id: 'it-stateofjs',
      title: '2026 前端趋势：AI 时代的组件化',
      url: 'https://2026.stateofjs.com/',
      domain: '2026.stateofjs.com',
      color: '#5b5bd6',
      letter: 'S',
      tags: ['前端', '稍后读'],
      note: '',
      fresh: false
    },
    {
      id: 'it-mdn-url',
      title: 'MDN · URL API',
      url: 'https://developer.mozilla.org/zh-CN/docs/Web/API/URL',
      domain: 'developer.mozilla.org',
      color: '#23272f',
      letter: 'M',
      tags: ['前端', '工具'],
      note: 'URL 规范化时，hash 和末尾斜杠要分开考虑：SPA 的 # 路由不能直接丢掉，否则不同页面会被误判为同一条链接。',
      fresh: false
    },
    {
      id: 'it-webdev-idb',
      title: '用 IndexedDB 构建离线优先应用',
      url: 'https://web.dev/articles/indexeddb',
      domain: 'web.dev',
      color: '#2f7de1',
      letter: 'W',
      tags: ['前端'],
      note: '事务和索引的部分写得很清楚。我们如果把目录快照和图标放进 IndexedDB，可以直接参考里面的版本迁移方式。',
      fresh: false
    },
    {
      id: 'it-figma-kit',
      title: 'Figma 社区 · Dashboard UI Kit',
      url: 'https://www.figma.com/community/file/1405890252668321',
      domain: 'figma.com',
      color: '#e8472b',
      letter: 'F',
      tags: ['设计'],
      note: '表格密度和筛选栏的排布可以借鉴，但整体配色偏冷，我们只取结构。',
      fresh: false
    },
    {
      id: 'it-chrome-sidepanel',
      title: 'Chrome Side Panel API 官方文档',
      url: 'https://developer.chrome.com/docs/extensions/reference/api/sidePanel',
      domain: 'developer.chrome.com',
      color: '#2e74e6',
      letter: 'C',
      tags: ['前端', '工具'],
      note: 'sidePanel.open() 必须在用户手势里调用；右键菜单和工具栏图标点击是否都算手势，要放到目标浏览器里实测一下。',
      fresh: false
    },
    {
      id: 'it-wxt',
      title: 'GitHub · wxt-dev/wxt',
      url: 'https://github.com/wxt-dev/wxt',
      domain: 'github.com',
      color: '#2e353d',
      letter: 'W',
      tags: ['工具'],
      note: '自带 Side Panel 入口模板，manifest 和构建配置可以少写很多。',
      fresh: false
    },
    {
      id: 'it-css-has',
      title: 'CSS :has() 交互指南：少写一半 JS',
      url: 'https://ishadeed.com/article/css-has-pseudo-class/',
      domain: 'ishadeed.com',
      color: '#d9821b',
      letter: 'A',
      tags: ['前端', '设计'],
      note: '表单校验和卡片选中态可以用 :has() 收掉一批状态类；但备注卡片的悬停延迟还是交给 JS 更稳，不要硬塞进 CSS。',
      fresh: false
    },
    {
      id: 'it-douban',
      title: '豆瓣 2025 年度读书榜单',
      url: 'https://book.douban.com/annual/2025/',
      domain: 'book.douban.com',
      color: '#2f7d4b',
      letter: '豆',
      tags: ['阅读', '稍后读'],
      note: '非虚构类前 10 里还有 3 本没读；《看不见的中东》先加入下一季书单。',
      fresh: false
    },
    {
      id: 'it-smashing-drag',
      title: '指针事件驱动的拖拽排序：一个轻量实现',
      url: 'https://www.smashingmagazine.com/2025/03/pointer-events-drag-drop/',
      domain: 'smashingmagazine.com',
      color: '#e35b3d',
      letter: 'S',
      tags: ['前端'],
      note: '如果不想为侧栏引入完整的拖拽库，可以参考这套 pointer events + 占位线的实现，触控板也不容易误触。',
      fresh: false
    }
  ];

  var SEED_TABS = [
    {
      id: 'tab-mail',
      title: '收件箱 · 工作邮箱',
      url: 'https://mail.example.com/inbox',
      domain: 'mail.example.com',
      color: '#3b6fe0',
      letter: '邮',
      pinned: true
    },
    {
      id: 'tab-figma-tokens',
      title: '设计 Tokens 落地实践：从变量到主题',
      url: 'https://www.figma.com/blog/design-tokens-in-2026/',
      domain: 'figma.com',
      color: '#f05a2b',
      letter: 'F',
      pinned: false
    },
    {
      id: 'tab-stateofjs',
      title: '2026 前端趋势：AI 时代的组件化',
      url: 'https://2026.stateofjs.com/',
      domain: '2026.stateofjs.com',
      color: '#5b5bd6',
      letter: 'S',
      pinned: false
    },
    {
      id: 'tab-mdn-url',
      title: 'MDN · URL API',
      url: 'https://developer.mozilla.org/zh-CN/docs/Web/API/URL',
      domain: 'developer.mozilla.org',
      color: '#23272f',
      letter: 'M',
      pinned: false
    },
    {
      id: 'tab-playwright',
      title: 'Chrome 扩展的端到端测试',
      url: 'https://playwright.dev/docs/chrome-extensions',
      domain: 'playwright.dev',
      color: '#2ead33',
      letter: 'P',
      pinned: false
    },
    {
      id: 'tab-wxt',
      title: 'GitHub · wxt-dev/wxt',
      url: 'https://github.com/wxt-dev/wxt',
      domain: 'github.com',
      color: '#2e353d',
      letter: 'W',
      pinned: false
    },
    {
      id: 'tab-douban',
      title: '豆瓣 2025 年度读书榜单',
      url: 'https://book.douban.com/annual/2025/',
      domain: 'book.douban.com',
      color: '#2f7d4b',
      letter: '豆',
      pinned: false
    }
  ];

  /* ------------------------------------------------------------------------
     State
     ------------------------------------------------------------------------ */

  var state;
  var nextSeq = 0;
  var els = {};
  var lastFocusEl = null;
  var dragState = null;
  var toastTimer = null;
  var noteShowTimer = null;
  var noteHideTimer = null;
  var noteVisibleFor = null;
  var deleteConfirmTimer = null;
  var searchComposing = false;

  function makeInitialState() {
    return {
      layout: 'horizontal',
      items: SEED_ITEMS.map(function (item) {
        return {
          id: item.id,
          title: item.title,
          url: item.url,
          domain: item.domain,
          color: item.color,
          letter: item.letter,
          tags: item.tags.slice(),
          note: item.note,
          fresh: false
        };
      }),
      tabs: SEED_TABS.map(function (tab) {
        return Object.assign({}, tab);
      }),
      activeTabId: 'tab-figma-tokens',
      tagOrder: SEED_TAG_ORDER.slice(),
      query: '',
      selectedTags: [],
      settings: {
        skipPinned: true,
        backgroundReplay: true
      },
      directory: {
        name: 'i-will-read',
        path: '~/Documents/i-will-read'
      },
      sheet: null,
      editingId: null,
      draftTags: [],
      confirmDelete: false,
      contextTargetId: null
    };
  }

  function activeTab() {
    for (var i = 0; i < state.tabs.length; i++) {
      if (state.tabs[i].id === state.activeTabId) return state.tabs[i];
    }
    return null;
  }

  function findItem(id) {
    for (var i = 0; i < state.items.length; i++) {
      if (state.items[i].id === id) return state.items[i];
    }
    return null;
  }

  function editingItem() {
    return state.editingId ? findItem(state.editingId) : null;
  }

  function findItemByUrl(url) {
    var key = urlKey(url);
    for (var i = 0; i < state.items.length; i++) {
      if (urlKey(state.items[i].url) === key) return state.items[i];
    }
    return null;
  }

  function findOpenTabForItem(item) {
    var key = urlKey(item.url);
    for (var i = 0; i < state.tabs.length; i++) {
      if (urlKey(state.tabs[i].url) === key) return state.tabs[i];
    }
    return null;
  }

  function isItemOpen(item) {
    return !!findOpenTabForItem(item);
  }

  function findTab(id) {
    for (var i = 0; i < state.tabs.length; i++) {
      if (state.tabs[i].id === id) return state.tabs[i];
    }
    return null;
  }

  function allTagsInUse() {
    var used = {};
    var order = [];
    for (var i = 0; i < state.items.length; i++) {
      var tags = state.items[i].tags;
      for (var j = 0; j < tags.length; j++) {
        if (!used[tags[j]]) {
          used[tags[j]] = true;
          order.push(tags[j]);
        }
      }
    }
    order.sort(function (a, b) {
      var ia = state.tagOrder.indexOf(a);
      var ib = state.tagOrder.indexOf(b);
      if (ia === -1 && ib === -1) return a.localeCompare(b, 'zh-CN');
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    });
    return order;
  }

  function hasActiveFilter() {
    return state.query.trim().length > 0 || state.selectedTags.length > 0;
  }

  function canDragNow() {
    return !hasActiveFilter();
  }

  function getFilteredItems() {
    var result = [];
    for (var i = 0; i < state.items.length; i++) {
      var item = state.items[i];
      if (!matchesQuery(item, state.query)) continue;
      var ok = true;
      for (var j = 0; j < state.selectedTags.length; j++) {
        if (item.tags.indexOf(state.selectedTags[j]) === -1) {
          ok = false;
          break;
        }
      }
      if (ok) result.push(item);
    }
    return result;
  }

  function getReplayStats(filtered) {
    var stats = { newCount: 0, openCount: 0 };
    for (var i = 0; i < filtered.length; i++) {
      if (isItemOpen(filtered[i])) stats.openCount++;
      else stats.newCount++;
    }
    return stats;
  }

  function reconcileFilters() {
    var used = {};
    for (var i = 0; i < state.items.length; i++) {
      for (var j = 0; j < state.items[i].tags.length; j++) used[state.items[i].tags[j]] = true;
    }
    state.selectedTags = state.selectedTags.filter(function (tag) {
      return !!used[tag];
    });
  }

  function makeNewTab() {
    nextSeq += 1;
    return {
      id: 'tab-new-' + nextSeq,
      title: '新标签页',
      url: 'chrome://newtab',
      domain: '新标签页',
      color: '#1f6f58',
      letter: '拾',
      pinned: false,
      isNewTab: true
    };
  }

  function makeTabFromItem(item) {
    nextSeq += 1;
    return {
      id: 'tab-item-' + nextSeq,
      title: item.title,
      url: item.url,
      domain: item.domain,
      color: item.color,
      letter: item.letter,
      pinned: false
    };
  }

  function makeItemFromTab(tab) {
    nextSeq += 1;
    return {
      id: 'it-new-' + nextSeq,
      title: tab.title || tab.domain || '未命名页面',
      url: tab.url,
      domain: tab.domain || '',
      color: tab.color || '#486056',
      letter: tab.letter || firstChar(tab.title || tab.domain || '页'),
      tags: [],
      note: '',
      fresh: true
    };
  }

  /* ------------------------------------------------------------------------
     Rendering — browser chrome and page preview
     ------------------------------------------------------------------------ */

  function tabHtml(tab) {
    var cls = 'tab';
    if (tab.id === state.activeTabId) cls += ' is-active';
    if (tab.pinned) cls += ' pinned';
    if (tab.id === state.contextTargetId) cls += ' ctx-target';
    return '<div class="' + cls + '" role="tab" aria-selected="' + (tab.id === state.activeTabId ? 'true' : 'false') + '" data-tab-id="' + esc(tab.id) + '" tabindex="0" title="' + esc(tab.title) + '">' +
      faviconHtml(tab, 'sm', false) +
      '<span class="tab-title">' + esc(tab.title) + '</span>' +
      '<button type="button" class="tab-close" data-action="tab-close" data-tab-id="' + esc(tab.id) + '" aria-label="关闭页签：' + esc(tab.title) + '">' + icon('x') + '</button>' +
      '</div>';
  }

  function vrailHtml() {
    var pinned = [];
    var regular = [];
    for (var i = 0; i < state.tabs.length; i++) {
      if (state.tabs[i].pinned) pinned.push(state.tabs[i]);
      else regular.push(state.tabs[i]);
    }
    var out = '<div class="vrail-head"><span>标签页</span></div><div class="vrail-list" role="tablist" aria-label="标签页">';
    if (pinned.length) {
      out += '<div class="vrail-label"><span>固定</span><span>' + pinned.length + '</span></div>';
      for (var p = 0; p < pinned.length; p++) out += tabHtml(pinned[p]);
    }
    out += '<div class="vrail-label"><span>页签</span><span>' + regular.length + '</span></div>';
    for (var r = 0; r < regular.length; r++) out += tabHtml(regular[r]);
    out += '</div><button type="button" class="vrail-add" data-action="tab-plus">' + icon('plus') + '新建标签页</button>';
    return out;
  }

  function newTabViewHtml() {
    var shortcuts = '';
    for (var i = 0; i < state.items.length && i < 4; i++) {
      var item = state.items[i];
      var label = item.domain ? String(item.domain).replace(/^www\./, '').split('.')[0] : '页面';
      shortcuts += '<span class="newtab-shortcut">' + faviconHtml(item, 'sm', false) + '<span>' + esc(label) + '</span></span>';
    }
    return '<div class="newtab-view">' +
      '<div class="newtab-brand"><span class="brand-mark">' + brandSvg() + '</span><span>新标签页</span></div>' +
      '<div class="newtab-search">' + icon('search') + '<span>搜索或输入网址</span></div>' +
      (shortcuts ? '<div class="newtab-shortcuts">' + shortcuts + '</div>' : '') +
      '<div class="newtab-note">新标签页示意</div>' +
      '</div>';
  }

  function renderPage(active) {
    if (!active) {
      els.pageArea.innerHTML = '<div class="page-empty"><div class="page-empty-icon">' + icon('archive') + '</div><h3>没有打开的页签</h3><p>点击标签栏的 + 新建页签，或者用右侧的“重放”把收藏重新打开。</p></div>';
      return;
    }
    if (active.isNewTab) {
      els.pageArea.innerHTML = newTabViewHtml();
      return;
    }
    var domain = active.domain || '网页';
    var letter = active.letter || firstChar(active.title);
    els.pageArea.innerHTML = '<div class="page-scroll">' +
      '<span class="page-preview-tag"><i></i>网页示意</span>' +
      '<article class="page-doc" style="--accent:' + esc(active.color || '#1f6f58') + '">' +
        '<div class="page-domain">' + faviconHtml(active, 'sm', false) + '<span>' + esc(domain) + '</span><span class="page-domain-path">/ 文章</span></div>' +
        '<h1>' + esc(active.title || '未命名页面') + '</h1>' +
        '<div class="page-meta"><span>页面内容示意</span><i></i><span>非真实网页</span><i></i><span>约 8 分钟阅读</span></div>' +
        '<div class="page-hero"><span class="page-hero-label">PAGE PREVIEW</span><span class="page-hero-glyph">' + esc(letter) + '</span><span class="page-hero-bar"></span></div>' +
        '<p class="page-lede">这是当前网页的内容示意。收纳后，即使关掉这个页签，它的标题、图标和链接也会留在右侧的 I Will Read 侧栏里；需要时再打开，或把一组筛选结果一键重放。</p>' +
        '<div class="page-skeleton"><i></i><i></i><i></i><i></i></div>' +
      '</article>' +
      '</div>';
  }

  function renderChromeOnly() {
    hideNoteCardNow();
    var vertical = state.layout === 'vertical';
    els.browser.classList.toggle('is-vertical', vertical);
    var active = activeTab();
    var traffic = '<div class="traffic" aria-hidden="true"><i></i><i></i><i></i></div>';
    if (vertical) {
      els.chromeTop.innerHTML = traffic + '<div class="v-top-title">I Will Read · 浏览器原型</div><span class="v-top-tag">垂直标签栏</span>';
      els.vrail.innerHTML = vrailHtml();
    } else {
      var tabsHtml = '';
      for (var i = 0; i < state.tabs.length; i++) tabsHtml += tabHtml(state.tabs[i]);
      tabsHtml += '<button type="button" class="tab-plus" data-action="tab-plus" aria-label="新建标签页" title="新建标签页">' + icon('plus') + '</button>';
      els.chromeTop.innerHTML = traffic + '<div class="tabstrip" role="tablist" aria-label="标签页">' + tabsHtml + '</div>';
      els.vrail.innerHTML = '';
    }
    els.omniboxText.textContent = active ? (active.isNewTab ? '搜索或输入网址' : active.url) : '没有打开的页签';
    renderPage(active);
    scrollActiveTabIntoView();
    syncProtoControls();
  }

  function scrollActiveTabIntoView() {
    if (state.layout === 'vertical') {
      var activeVertical = els.vrail.querySelector('.tab.is-active');
      if (activeVertical) activeVertical.scrollIntoView({ block: 'nearest' });
      return;
    }
    var strip = els.chromeTop.querySelector('.tabstrip');
    var activeHorizontal = strip ? strip.querySelector('.tab.is-active') : null;
    if (!strip || !activeHorizontal) return;
    var stripRect = strip.getBoundingClientRect();
    var activeRect = activeHorizontal.getBoundingClientRect();
    if (activeRect.right > stripRect.right) strip.scrollLeft += activeRect.right - stripRect.right + 8;
    else if (activeRect.left < stripRect.left) strip.scrollLeft -= stripRect.left - activeRect.left + 8;
  }

  function updateSearchChrome() {
    var hasQuery = state.query.length > 0;
    els.searchClear.hidden = !hasQuery;
    els.searchKbd.hidden = hasQuery;
  }

  function renderHeader() {
    var openCount = 0;
    for (var i = 0; i < state.items.length; i++) if (isItemOpen(state.items[i])) openCount++;
    els.brandSub.textContent = state.items.length + ' 条收藏 · ' + openCount + ' 个页签已打开';
    var dirText = els.dirBar.querySelector('.dir-text');
    if (dirText) dirText.innerHTML = '本机目录 <span class="dir-sep">·</span> ' + esc(state.directory.path);
    els.dirBar.title = '存储目录：' + state.directory.path + '（点击查看设置）';
    updateSearchChrome();
    var collectTitle = state.settings.skipPinned ? '收纳本窗口全部页签（跳过固定页签）' : '收纳本窗口全部页签';
    els.collectAllBtn.title = collectTitle;
    els.collectAllBtn.setAttribute('aria-label', collectTitle);
  }

  function renderTags() {
    var tags = allTagsInUse();
    if (!tags.length) {
      els.tagRow.hidden = true;
      els.tagRow.innerHTML = '';
      return;
    }
    els.tagRow.hidden = false;
    var base = state.items.filter(function (item) { return matchesQuery(item, state.query); });
    var noneSelected = state.selectedTags.length === 0;
    var html = '<button type="button" class="tag-chip tag-chip--all' + (noneSelected ? ' is-selected' : '') + '" data-action="tag-toggle" data-tag="" aria-pressed="' + (noneSelected ? 'true' : 'false') + '">全部<span class="tag-count">' + base.length + '</span></button>';
    for (var i = 0; i < tags.length; i++) {
      var tag = tags[i];
      var selected = state.selectedTags.indexOf(tag) !== -1;
      var style = tagStyle(tag);
      var count = 0;
      for (var j = 0; j < base.length; j++) {
        if (base[j].tags.indexOf(tag) === -1) continue;
        var ok = true;
        for (var k = 0; k < state.selectedTags.length; k++) {
          var other = state.selectedTags[k];
          if (other !== tag && base[j].tags.indexOf(other) === -1) { ok = false; break; }
        }
        if (ok) count++;
      }
      html += '<button type="button" class="tag-chip' + (selected ? ' is-selected' : '') + '" style="--tag-bg:' + style.bg + ';--tag-ink:' + style.ink + '" data-action="tag-toggle" data-tag="' + esc(tag) + '" aria-pressed="' + (selected ? 'true' : 'false') + '">' + esc(tag) + '<span class="tag-count">' + count + '</span></button>';
    }
    els.tagRow.innerHTML = html;
  }

  function itemHtml(item, canDrag) {
    var open = !!findOpenTabForItem(item);
    var openTitle = open ? '跳转到已打开的页签：' + item.title : '打开网页：' + item.title;
    var tagsHtml = '';
    for (var i = 0; i < item.tags.length; i++) {
      var style = tagStyle(item.tags[i]);
      tagsHtml += '<span class="mini-tag" style="--tag-bg:' + style.bg + ';--tag-ink:' + style.ink + '">' + esc(item.tags[i]) + '</span>';
    }
    var noteHtml = item.note ? '<button type="button" class="note-badge" data-action="edit-item" data-id="' + esc(item.id) + '" aria-label="查看并编辑备注" title="悬停查看备注">' + icon('note') + '备注</button>' : '';
    var freshHtml = item.fresh ? '<span class="fresh-badge">新收纳</span>' : '';
    var gripTitle = canDrag ? '按住拖动排序' : '清除搜索和标签筛选后可拖动排序';
    return '<article class="item" role="listitem" data-id="' + esc(item.id) + '">' +
      '<button type="button" class="open-btn" data-action="open-item" data-id="' + esc(item.id) + '" aria-label="' + esc(openTitle) + '" title="' + esc(openTitle) + '">' +
        faviconHtml(item, 'md', open) +
        '<span class="open-overlay" aria-hidden="true">' + icon('arrow-up-right') + '</span>' +
      '</button>' +
      '<div class="item-main">' +
        '<div class="item-title-row"><span class="item-title">' + esc(item.title) + '</span>' + freshHtml + '</div>' +
        '<span class="item-url">' + esc(displayUrl(item.url)) + '</span>' +
        '<div class="item-meta">' + tagsHtml + noteHtml + '</div>' +
      '</div>' +
      '<div class="item-tools">' +
        '<button type="button" class="tool-btn" data-action="edit-item" data-id="' + esc(item.id) + '" aria-label="编辑收藏" title="编辑名称、标签与备注">' + icon('more') + '</button>' +
        '<button type="button" class="tool-btn item-grip' + (canDrag ? '' : ' is-disabled') + '" draggable="' + (canDrag ? 'true' : 'false') + '" aria-label="拖动排序" aria-disabled="' + (canDrag ? 'false' : 'true') + '" title="' + gripTitle + '">' + icon('grip') + '</button>' +
      '</div>' +
    '</article>';
  }

  function emptyListHtml(total) {
    if (total === 0) {
      return '<div class="empty-state">' +
        '<div class="empty-icon">' + icon('archive') + '</div>' +
        '<h3>还没有收藏</h3>' +
        '<p>右键任意页签，试试“收纳本窗口全部页签”或“收纳右侧全部页签”。</p>' +
        '<button type="button" class="btn-outline" data-action="collect-all">收纳本窗口全部页签</button>' +
        '</div>';
    }
    var detail = state.query.trim() ? '换个关键词' : '减少一两个标签条件';
    return '<div class="empty-state">' +
      '<div class="empty-icon">' + icon('search') + '</div>' +
      '<h3>没有找到匹配的收藏</h3>' +
      '<p>' + detail + '，或清除搜索与标签筛选后再试。</p>' +
      '<button type="button" class="btn-outline" data-action="clear-filters">清除搜索与筛选</button>' +
      '</div>';
  }

  function bindRowHoverEvents() {
    var rows = els.itemList.querySelectorAll('.item');
    for (var i = 0; i < rows.length; i++) {
      (function (row) {
        var item = findItem(row.getAttribute('data-id'));
        if (!item) return;
        row.addEventListener('mouseenter', function () {
          scheduleNoteShow(item, row);
        });
        row.addEventListener('mouseleave', function () {
          scheduleNoteHide();
        });
        row.addEventListener('focusin', function (event) {
          if (event.target && event.target.matches && event.target.matches(':focus-visible')) {
            scheduleNoteShow(item, row);
          }
        });
        row.addEventListener('focusout', function (event) {
          if (!row.contains(event.relatedTarget)) scheduleNoteHide();
        });
      })(rows[i]);
    }
  }

  function renderList(options) {
    options = options || {};
    hideNoteCardNow();
    var filtered = getFilteredItems();
    var total = state.items.length;
    var active = hasActiveFilter();
    var canDrag = canDragNow();
    var scrollTop = els.listScroll.scrollTop;

    els.listTitle.textContent = active ? '筛选结果' : '全部收藏';
    els.listCount.textContent = active ? filtered.length + ' / ' + total + ' 条' : total + ' 条';

    if (total === 0) {
      els.sortHint.hidden = true;
    } else {
      els.sortHint.hidden = false;
      els.sortHint.className = 'sort-hint' + (canDrag ? '' : ' is-disabled');
      els.sortHint.innerHTML = icon('grip') + '<span>' + (canDrag ? '拖动右侧手柄排序' : '清除筛选后可排序') + '</span>';
    }

    if (!filtered.length) {
      els.itemList.innerHTML = emptyListHtml(total);
    } else {
      var rowsHtml = '';
      for (var i = 0; i < filtered.length; i++) rowsHtml += itemHtml(filtered[i], canDrag);
      els.itemList.innerHTML = rowsHtml;
      bindRowHoverEvents();
    }

    var stats = getReplayStats(filtered);
    els.footTitle.textContent = filtered.length ? '当前结果 ' + filtered.length + ' 条' : (total === 0 ? '还没有收藏' : '没有符合条件的收藏');
    els.footSub.textContent = filtered.length ? '可重放 ' + stats.newCount + ' · 已打开 ' + stats.openCount : (total === 0 ? '从收纳页签开始' : '调整搜索或标签筛选');
    els.replayBtn.disabled = stats.newCount === 0;
    if (stats.newCount > 0) {
      els.replayLabel.textContent = '重放 ' + stats.newCount + ' 个页签';
      els.replayBtn.title = '按当前顺序打开 ' + stats.newCount + ' 个页签，已打开的 ' + stats.openCount + ' 个会自动跳过';
    } else if (filtered.length > 0) {
      els.replayLabel.textContent = '全部已打开';
      els.replayBtn.title = '当前结果对应的页签都已经打开';
    } else {
      els.replayLabel.textContent = '重放筛选结果';
      els.replayBtn.title = '当前没有可重放的内容';
    }

    els.listScroll.scrollTop = options.resetScroll ? 0 : scrollTop;
  }

  function renderAll(options) {
    options = options || {};
    hideNoteCardNow();
    renderChromeOnly();
    renderHeader();
    renderTags();
    renderList({ resetScroll: !!options.resetScroll });
    if (state.sheet && state.sheet !== 'edit') renderSheet();
  }


  /* ------------------------------------------------------------------------
     Hover note card
     ------------------------------------------------------------------------ */

  function cancelNoteShow() {
    if (noteShowTimer) {
      clearTimeout(noteShowTimer);
      noteShowTimer = null;
    }
  }

  function cancelNoteHide() {
    if (noteHideTimer) {
      clearTimeout(noteHideTimer);
      noteHideTimer = null;
    }
  }

  function hideNoteCardNow() {
    cancelNoteShow();
    cancelNoteHide();
    if (!els.noteCard) return;
    els.noteCard.hidden = true;
    els.noteCard.innerHTML = '';
    els.noteCard.classList.remove('is-floating');
    noteVisibleFor = null;
  }

  function scheduleNoteShow(item, row) {
    cancelNoteShow();
    cancelNoteHide();
    if (!item.note || state.sheet) {
      if (noteVisibleFor && noteVisibleFor !== item.id) hideNoteCardNow();
      return;
    }
    if (noteVisibleFor && noteVisibleFor !== item.id) hideNoteCardNow();
    if (noteVisibleFor === item.id && !els.noteCard.hidden) return;
    noteShowTimer = setTimeout(function () {
      noteShowTimer = null;
      if (state.sheet) return;
      showNoteCard(item, row);
    }, 380);
  }

  function scheduleNoteHide() {
    cancelNoteShow();
    cancelNoteHide();
    noteHideTimer = setTimeout(function () {
      noteHideTimer = null;
      hideNoteCardNow();
    }, 140);
  }

  function showNoteCard(item, row) {
    if (!item || !item.note || state.sheet) return;
    var rowRect = row.getBoundingClientRect();
    var sidebarRect = els.sidebar.getBoundingClientRect();
    els.noteCard.classList.remove('is-floating');
    els.noteCard.innerHTML = '<div class="note-head"><span class="note-title">' + icon('note') + '备注</span><button type="button" class="note-edit" data-action="edit-item" data-id="' + esc(item.id) + '">编辑</button></div><div class="note-body">' + esc(item.note) + '</div>';
    els.noteCard.hidden = false;
    noteVisibleFor = item.id;

    var cw = els.noteCard.offsetWidth;
    var ch = els.noteCard.offsetHeight;
    var gutter = 14;
    var left;
    var top;
    var floating = false;

    if (sidebarRect.left - cw - gutter >= 12) {
      left = sidebarRect.left - cw - gutter;
      top = rowRect.top - 8;
      top = Math.max(12, Math.min(top, window.innerHeight - ch - 12));
      var arrowTop = Math.max(16, Math.min(rowRect.top + 17 - top, ch - 28));
      els.noteCard.style.setProperty('--arrow-top', arrowTop + 'px');
    } else {
      floating = true;
      left = Math.min(Math.max(12, rowRect.left + rowRect.width - cw), window.innerWidth - cw - 12);
      top = rowRect.bottom + 8;
      if (top + ch > window.innerHeight - 12) top = Math.max(12, rowRect.top - ch - 8);
    }
    if (floating) els.noteCard.classList.add('is-floating');
    els.noteCard.style.left = left + 'px';
    els.noteCard.style.top = top + 'px';
  }

  /* ------------------------------------------------------------------------
     Toast
     ------------------------------------------------------------------------ */

  function clearToast() {
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    if (els.toastWrap) els.toastWrap.innerHTML = '';
  }

  function showToast(message, options) {
    options = options || {};
    var tone = options.tone || 'success';
    var duration = options.duration || 4200;
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    els.toastWrap.innerHTML = '';
    var el = document.createElement('div');
    el.className = 'toast' + (tone === 'error' ? ' is-error' : '');
    el.innerHTML = icon(tone === 'error' || tone === 'info' ? 'info' : 'check') + '<span></span>';
    el.querySelector('span').textContent = message;
    els.toastWrap.appendChild(el);
    toastTimer = setTimeout(function () {
      el.classList.add('is-leaving');
      setTimeout(function () {
        if (el.parentNode) el.parentNode.removeChild(el);
      }, 180);
      toastTimer = null;
    }, duration);
  }

  /* ------------------------------------------------------------------------
     Context menu on a browser tab (mirrors chrome.contextMenus, contexts: ['tab'])
     ------------------------------------------------------------------------ */

  function markContextTarget() {
    var nodes = document.querySelectorAll('.tab');
    for (var i = 0; i < nodes.length; i++) {
      var id = nodes[i].getAttribute('data-tab-id');
      nodes[i].classList.toggle('ctx-target', !!state.contextTargetId && id === state.contextTargetId);
    }
  }

  function closeContextMenu() {
    if (!els.ctxMenu) return;
    var wasOpen = !els.ctxMenu.hidden;
    if (wasOpen) {
      els.ctxMenu.hidden = true;
      els.ctxMenu.innerHTML = '';
    }
    if (state.contextTargetId) {
      state.contextTargetId = null;
      markContextTarget();
    }
  }

  function openContextMenu(tabId, x, y) {
    var tab = findTab(tabId);
    if (!tab) return;
    if (document.activeElement && document.activeElement.classList && document.activeElement.classList.contains('tab')) {
      document.activeElement.blur();
    }
    hideNoteCardNow();
    state.contextTargetId = tabId;
    markContextTarget();

    var vertical = state.layout === 'vertical';
    var afterLabel = vertical ? '收纳下方全部页签' : '收纳右侧全部页签';
    var beforeLabel = vertical ? '收纳上方全部页签' : '收纳左侧全部页签';
    var saveDisabled = isCollectableUrl(tab.url) ? '' : ' disabled';

    els.ctxMenu.innerHTML =
      '<button type="button" class="ctx-item" role="menuitem" data-action="ctx-collect-all">收纳本窗口全部页签</button>' +
      '<button type="button" class="ctx-item" role="menuitem" data-action="ctx-collect-after">' + afterLabel + '</button>' +
      '<button type="button" class="ctx-item" role="menuitem" data-action="ctx-collect-before">' + beforeLabel + '</button>' +
      '<div class="ctx-sep" role="separator"></div>' +
      '<button type="button" class="ctx-item" role="menuitem" data-action="ctx-save-one"' + saveDisabled + '>收藏此页签（不关闭）</button>';
    els.ctxMenu.hidden = false;

    var rect = els.ctxMenu.getBoundingClientRect();
    var left = Math.min(x, window.innerWidth - rect.width - 8);
    var top = Math.min(y, window.innerHeight - rect.height - 8);
    els.ctxMenu.style.left = Math.max(8, left) + 'px';
    els.ctxMenu.style.top = Math.max(8, top) + 'px';
  }

  /* ------------------------------------------------------------------------
     Layout switch and prototype controls
     ------------------------------------------------------------------------ */

  function syncProtoControls() {
    var buttons = document.querySelectorAll('[data-action="set-layout"]');
    for (var i = 0; i < buttons.length; i++) {
      var isActive = buttons[i].getAttribute('data-layout') === state.layout;
      buttons[i].classList.toggle('is-active', isActive);
      buttons[i].setAttribute('aria-pressed', isActive ? 'true' : 'false');
    }
  }

  /* ------------------------------------------------------------------------
     Sheets — replay / settings / edit
     ------------------------------------------------------------------------ */

  function sheetHead(title, sub) {
    return '<div class="sheet-head">' +
      '<div><h2 id="sheetTitle">' + title + '</h2><p class="sheet-sub">' + sub + '</p></div>' +
      '<button type="button" class="sheet-close" data-action="close-sheet" aria-label="关闭">' + icon('x') + '</button>' +
      '</div>';
  }

  function replaySheetHtml() {
    var filtered = getFilteredItems();
    var stats = getReplayStats(filtered);
    var newCount = stats.newCount;
    var body = '';
    body += '<p class="sheet-desc">按当前列表顺序，把筛选结果打开到浏览器；已经在任一窗口打开的链接会自动跳过。</p>';
    body += '<div class="stat-grid">' +
      '<div class="stat-card"><div class="stat-num">' + newCount + '</div><div class="stat-label">将打开的新页签</div></div>' +
      '<div class="stat-card stat-card--soft"><div class="stat-num">' + stats.openCount + '</div><div class="stat-label">已打开，自动跳过</div></div>' +
      '</div>';
    var extra = state.selectedTags.length > 1 ? ' 当前选了多个标签，结果需要同时包含这些标签。' : '';
    body += '<div class="replay-note">' + icon('info') + '<span>新页签会追加到当前窗口末尾，顺序与列表一致。' + extra + '</span></div>';
    body += '<div class="switch-row">' +
      '<div class="switch-text"><strong>在后台打开新页签</strong><span id="replayModeHint">' + (state.settings.backgroundReplay ? '保持当前页面在前台，适合一次重放多个链接。' : '每打开一个页签就切换过去，最后停留在最后一个新页签。') + '</span></div>' +
      '<button type="button" class="switch" role="switch" aria-checked="' + (state.settings.backgroundReplay ? 'true' : 'false') + '" aria-label="在后台打开新页签" data-action="toggle-replay-background"></button>' +
      '</div>';
    return '<div class="sheet-scrim" data-action="close-sheet"></div>' +
      '<section class="sheet-panel" role="dialog" aria-modal="true" aria-labelledby="sheetTitle">' +
        sheetHead('重放筛选结果', '已打开的页签会自动跳过') +
        '<div class="sheet-body">' + body + '</div>' +
        '<div class="sheet-foot">' +
          '<button type="button" class="btn-ghost" data-action="close-sheet">取消</button>' +
          '<button type="button" class="btn-primary" data-action="replay-confirm"' + (newCount ? '' : ' disabled') + '>' + icon('play') + (newCount ? '打开 ' + newCount + ' 个页签' : '没有可打开的页签') + '</button>' +
        '</div>' +
      '</section>';
  }

  function settingsSheetHtml() {
    var dir = state.directory;
    var isHorizontal = state.layout === 'horizontal';
    var isVertical = state.layout === 'vertical';
    var skipPinned = state.settings.skipPinned;
    var body = '';

    body += '<section class="setting-section">' +
      '<p class="setting-eyebrow">存储目录</p>' +
      '<div class="dir-card">' +
        '<span class="dir-card-icon">' + icon('folder') + '</span>' +
        '<div class="dir-card-text"><span class="dir-card-name">' + esc(dir.name) + ' · 本机目录</span><span class="dir-card-path">' + esc(dir.path) + '</span></div>' +
        '<span class="dir-card-status"><i></i>已同步</span>' +
      '</div>' +
      '<p class="hint">目录里保存 <b>bookmarks.json</b> 和 <b>icons/</b>，是一份完整、可读的备份；侧栏使用浏览器内的索引，所以目录暂时未授权时也能照常整理。</p>' +
      '<div class="btn-row"><button type="button" class="btn-small" data-action="change-dir">更换目录</button><button type="button" class="btn-small" data-action="sync-now">立即同步</button></div>' +
      '</section>';

    body += '<section class="setting-section">' +
      '<p class="setting-eyebrow">标签栏与收纳</p>' +
      '<div class="setting-row">' +
        '<div class="setting-row-text"><strong>标签栏位置</strong><span>浏览器不会告诉扩展标签栏是横向还是纵向，需要在这里选一次；右键菜单会跟着切换文案。</span></div>' +
        '<div class="seg seg-settings" role="group" aria-label="标签栏位置">' +
          '<button type="button" class="' + (isHorizontal ? 'is-active' : '') + '" data-action="set-layout" data-layout="horizontal" aria-pressed="' + (isHorizontal ? 'true' : 'false') + '">顶部</button>' +
          '<button type="button" class="' + (isVertical ? 'is-active' : '') + '" data-action="set-layout" data-layout="vertical" aria-pressed="' + (isVertical ? 'true' : 'false') + '">侧边</button>' +
        '</div>' +
      '</div>' +
      '<div class="setting-row">' +
        '<div class="setting-row-text"><strong>收纳时跳过固定页签</strong><span>固定页签会留在原位，不会被关闭；「收纳本窗口全部页签」仍会在最后新开一个标签页。</span></div>' +
        '<button type="button" class="switch" role="switch" aria-checked="' + (skipPinned ? 'true' : 'false') + '" aria-label="收纳时跳过固定页签" data-action="toggle-skip-pinned"></button>' +
      '</div>' +
      '</section>';

    body += '<section class="setting-section">' +
      '<p class="setting-eyebrow">数据与隐私</p>' +
      '<p class="hint">收藏、标签和备注只保存在这台设备的浏览器与上方目录中，不发送到服务器。bookmarks.json 是明文文件，请不要把它放在共享目录里保存敏感备注。</p>' +
      '<div class="privacy-line">' + icon('lock') + '数据仅保存在本机</div>' +
      '</section>';

    return '<div class="sheet-scrim" data-action="close-sheet"></div>' +
      '<section class="sheet-panel tall" role="dialog" aria-modal="true" aria-labelledby="sheetTitle">' +
        sheetHead('设置', '目录、标签栏方向与收纳保护') +
        '<div class="sheet-body">' + body + '</div>' +
        '<div class="sheet-foot"><button type="button" class="btn-primary" data-action="close-sheet">完成</button></div>' +
      '</section>';
  }

  function tagEditorInnerHtml() {
    var selectedHtml = '';
    for (var i = 0; i < state.draftTags.length; i++) {
      var tag = state.draftTags[i];
      var style = tagStyle(tag);
      selectedHtml += '<button type="button" class="tag-edit" style="--tag-bg:' + style.bg + ';--tag-ink:' + style.ink + '" data-action="remove-draft-tag" data-tag="' + esc(tag) + '" aria-label="移除标签：' + esc(tag) + '">' +
        esc(tag) + '<span class="x" aria-hidden="true">' + icon('x') + '</span></button>';
    }
    var used = allTagsInUse();
    var suggestions = '';
    for (var j = 0; j < used.length; j++) {
      var exists = false;
      for (var k = 0; k < state.draftTags.length; k++) {
        if (isSameTag(state.draftTags[k], used[j])) { exists = true; break; }
      }
      if (!exists) suggestions += '<button type="button" class="tag-edit add" data-action="add-draft-tag" data-tag="' + esc(used[j]) + '">+ ' + esc(used[j]) + '</button>';
    }
    var placeholder = (state.draftTags.length || suggestions) ? '添加标签…' : '输入标签后回车';
    return selectedHtml + suggestions + '<input id="tagInput" type="text" placeholder="' + placeholder + '" aria-label="添加标签" autocomplete="off" spellcheck="false" maxlength="40">';
  }

  function editSheetHtml() {
    var item = editingItem();
    if (!item) return '';
    var deleteLabel = state.confirmDelete ? '再点一次确认删除' : '删除收藏';
    return '<div class="sheet-scrim" data-action="close-sheet"></div>' +
      '<section class="sheet-panel tall" role="dialog" aria-modal="true" aria-labelledby="sheetTitle">' +
        sheetHead('编辑收藏', '整理名称、标签和备注') +
        '<div class="sheet-body">' +
          '<label class="field"><span class="field-label">名称</span><input id="editTitleInput" class="text-input" type="text" maxlength="120" autocomplete="off" spellcheck="false" value="' + esc(item.title) + '" placeholder="给这个收藏起个名字"></label>' +
          '<div class="field"><span class="field-label">链接</span><div class="url-box">' + faviconHtml(item, 'sm', false) + '<span>' + esc(item.url) + '</span></div></div>' +
          '<label class="field"><span class="field-label">备注 <em>悬停条目时显示</em></span><textarea id="editNoteInput" class="text-area" rows="4" placeholder="记下为什么收藏、什么时候再看…">' + esc(item.note || '') + '</textarea></label>' +
          '<div class="field"><span class="field-label">标签 <em>支持多个，回车添加</em></span><div class="tag-editor" id="tagEditor">' + tagEditorInnerHtml() + '</div><p class="form-hint">点击已有标签可以快速添加，也可以在输入框里创建新标签（最多 20 个字符）。</p></div>' +
        '</div>' +
        '<div class="sheet-foot edit-foot">' +
          '<button type="button" class="btn-danger-link' + (state.confirmDelete ? ' is-confirm' : '') + '" data-action="delete-item">' + deleteLabel + '</button>' +
          '<div class="spacer"></div>' +
          '<button type="button" class="btn-ghost" data-action="close-sheet">取消</button>' +
          '<button type="button" class="btn-primary" data-action="save-edit">保存</button>' +
        '</div>' +
      '</section>';
  }

  function renderSheet() {
    if (!state.sheet) {
      els.sheetLayer.hidden = true;
      els.sheetLayer.innerHTML = '';
      return;
    }
    var html = '';
    if (state.sheet === 'replay') html = replaySheetHtml();
    else if (state.sheet === 'settings') html = settingsSheetHtml();
    else if (state.sheet === 'edit') html = editSheetHtml();
    if (!html) {
      els.sheetLayer.hidden = true;
      els.sheetLayer.innerHTML = '';
      return;
    }
    els.sheetLayer.hidden = false;
    els.sheetLayer.innerHTML = html;
    syncProtoControls();
  }

  function focusSheet() {
    if (!state.sheet) return;
    var target = null;
    if (state.sheet === 'edit') {
      target = document.getElementById('editTitleInput');
      if (target) {
        target.focus({ preventScroll: true });
        try { target.setSelectionRange(target.value.length, target.value.length); } catch (err) {}
      }
      return;
    }
    if (state.sheet === 'replay') {
      target = els.sheetLayer.querySelector('[data-action="replay-confirm"]:not(:disabled)') || els.sheetLayer.querySelector('.sheet-close');
    } else {
      target = els.sheetLayer.querySelector('.sheet-close');
    }
    if (target) target.focus({ preventScroll: true });
  }

  function beginSheet(type) {
    lastFocusEl = (document.activeElement && document.activeElement !== document.body) ? document.activeElement : null;
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    els.toastWrap.innerHTML = '';
    state.sheet = type;
    hideNoteCardNow();
    renderSheet();
    requestAnimationFrame(function () {
      focusSheet();
    });
  }

  function openReplaySheet() {
    var filtered = getFilteredItems();
    var stats = getReplayStats(filtered);
    if (!stats.newCount) {
      showToast('当前结果都已经打开，无需重放', { tone: 'info', duration: 2600 });
      return;
    }
    closeContextMenu();
    beginSheet('replay');
  }

  function openSettingsSheet() {
    closeContextMenu();
    beginSheet('settings');
  }

  function openEditSheet(id) {
    var item = findItem(id);
    if (!item) return;
    clearTimeout(deleteConfirmTimer);
    deleteConfirmTimer = null;
    closeContextMenu();
    state.editingId = id;
    state.draftTags = item.tags.slice();
    state.confirmDelete = false;
    beginSheet('edit');
  }

  function closeSheet(options) {
    options = options || {};
    if (!state.sheet) return;
    if (deleteConfirmTimer) {
      clearTimeout(deleteConfirmTimer);
      deleteConfirmTimer = null;
    }
    state.sheet = null;
    state.editingId = null;
    state.draftTags = [];
    state.confirmDelete = false;
    els.sheetLayer.hidden = true;
    els.sheetLayer.innerHTML = '';
    var target = lastFocusEl;
    lastFocusEl = null;
    if (options.restoreFocus !== false && target && document.contains(target) && typeof target.focus === 'function') {
      target.focus({ preventScroll: true });
    }
  }

  function updateTagEditor(options) {
    var editor = document.getElementById('tagEditor');
    if (!editor) return;
    editor.innerHTML = tagEditorInnerHtml();
    if (options && options.focus) {
      var input = document.getElementById('tagInput');
      if (input) input.focus({ preventScroll: true });
    }
  }

  function commitDraftTag(raw) {
    var clean = cleanTag(raw);
    if (!clean) return 'empty';
    if (clean.length > 20) return 'too-long';
    var pool = allTagsInUse().concat(state.draftTags);
    var known = null;
    for (var i = 0; i < pool.length; i++) {
      if (isSameTag(pool[i], clean)) { known = pool[i]; break; }
    }
    var tag = known || clean;
    for (var j = 0; j < state.draftTags.length; j++) {
      if (isSameTag(state.draftTags[j], tag)) return 'duplicate';
    }
    state.draftTags.push(tag);
    return 'added';
  }

  function saveEdit() {
    var item = editingItem();
    if (!item) return;
    var titleInput = document.getElementById('editTitleInput');
    var noteInput = document.getElementById('editNoteInput');
    var title = titleInput ? titleInput.value.trim() : '';
    if (!title) {
      showToast('名称不能为空', { tone: 'error', duration: 2600 });
      if (titleInput) titleInput.focus();
      return;
    }
    var tagInput = document.getElementById('tagInput');
    if (tagInput && tagInput.value.trim()) {
      var result = commitDraftTag(tagInput.value);
      if (result === 'too-long') {
        showToast('单个标签最多 20 个字符', { tone: 'error', duration: 2600 });
        tagInput.focus();
        return;
      }
    }
    item.title = title;
    item.note = noteInput ? noteInput.value.trim() : '';
    item.tags = state.draftTags.slice();
    item.fresh = false;
    closeSheet({ restoreFocus: false });
    hideNoteCardNow();
    reconcileFilters();
    renderAll();
    showToast('已保存修改', { tone: 'success', duration: 2600 });
  }

  function deleteEditingItem() {
    if (!state.editingId) return;
    if (!state.confirmDelete) {
      state.confirmDelete = true;
      var button = els.sheetLayer.querySelector('[data-action="delete-item"]');
      if (button) {
        button.classList.add('is-confirm');
        button.textContent = '再点一次确认删除';
      }
      if (deleteConfirmTimer) clearTimeout(deleteConfirmTimer);
      deleteConfirmTimer = setTimeout(function () {
        deleteConfirmTimer = null;
        if (state.sheet !== 'edit') return;
        state.confirmDelete = false;
        var b = els.sheetLayer.querySelector('[data-action="delete-item"]');
        if (b) {
          b.classList.remove('is-confirm');
          b.textContent = '删除收藏';
        }
      }, 3200);
      return;
    }
    var id = state.editingId;
    var item = findItem(id);
    if (deleteConfirmTimer) {
      clearTimeout(deleteConfirmTimer);
      deleteConfirmTimer = null;
    }
    state.items = state.items.filter(function (it) { return it.id !== id; });
    closeSheet({ restoreFocus: false });
    hideNoteCardNow();
    reconcileFilters();
    renderAll();
    showToast(item ? '已删除「' + item.title + '」' : '已删除收藏', { tone: 'success', duration: 2600 });
  }



  /* ------------------------------------------------------------------------
     Layout switch, reset
     ------------------------------------------------------------------------ */

  function setLayout(layout) {
    if (layout !== 'horizontal' && layout !== 'vertical') return;
    if (state.layout === layout) return;
    closeContextMenu();
    hideNoteCardNow();
    state.layout = layout;
    renderChromeOnly();
    if (state.sheet === 'settings') renderSheet();
    var msg = layout === 'vertical'
      ? '已切换为垂直标签栏：右键菜单改用「上方 / 下方」'
      : '已切换为顶部标签栏：右键菜单改用「左侧 / 右侧」';
    showToast(msg, { tone: 'info', duration: 3000 });
  }

  function resetDemo() {
    if (deleteConfirmTimer) {
      clearTimeout(deleteConfirmTimer);
      deleteConfirmTimer = null;
    }
    closeContextMenu();
    closeSheet({ restoreFocus: false });
    clearToast();
    hideNoteCardNow();
    dragState = null;
    searchComposing = false;
    lastFocusEl = null;
    state = makeInitialState();
    nextSeq = 0;
    if (els.searchInput) els.searchInput.value = '';
    renderChromeOnly();
    renderHeader();
    renderTags();
    renderList({ resetScroll: true });
    showToast('已重置为演示初始数据', { tone: 'info', duration: 2600 });
  }

  /* ------------------------------------------------------------------------
     Collecting tabs (the destructive part of the extension)
     ------------------------------------------------------------------------ */

  function scopeEligibility(scope, targetId) {
    var targetIndex = -1;
    if (scope !== 'all') {
      for (var i = 0; i < state.tabs.length; i++) {
        if (state.tabs[i].id === targetId) { targetIndex = i; break; }
      }
      if (targetIndex === -1) {
        return { selected: [], skippedPinned: 0, skippedUnsupported: 0, missingTarget: true };
      }
    }
    var pool;
    if (scope === 'all') pool = state.tabs.slice();
    else if (scope === 'after') pool = state.tabs.slice(targetIndex + 1);
    else pool = state.tabs.slice(0, targetIndex);

    var selected = [];
    var skippedPinned = 0;
    var skippedUnsupported = 0;
    for (var j = 0; j < pool.length; j++) {
      var tab = pool[j];
      if (state.settings.skipPinned && tab.pinned) {
        skippedPinned++;
        continue;
      }
      if (!isCollectableUrl(tab.url)) {
        skippedUnsupported++;
        continue;
      }
      selected.push(tab);
    }
    return {
      selected: selected,
      skippedPinned: skippedPinned,
      skippedUnsupported: skippedUnsupported,
      missingTarget: false
    };
  }

  function skippedReasonText(pinned, unsupported) {
    var parts = [];
    if (pinned) parts.push(pinned + ' 个固定页签');
    if (unsupported) parts.push(unsupported + ' 个内部页面');
    return parts.join('、');
  }

  function collectTabs(scope, targetId) {
    var eligibility = scopeEligibility(scope, targetId);
    if (eligibility.missingTarget) {
      showToast('找不到目标页签，可能已经被关闭', { tone: 'error', duration: 3000 });
      return;
    }
    var selected = eligibility.selected;
    if (!selected.length) {
      var reason = skippedReasonText(eligibility.skippedPinned, eligibility.skippedUnsupported);
      showToast('没有可收纳的页签' + (reason ? '（已跳过 ' + reason + '）' : ''), { tone: 'info', duration: 3000 });
      return;
    }

    var existingKeys = Object.create(null);
    for (var i = 0; i < state.items.length; i++) existingKeys[urlKey(state.items[i].url)] = true;

    var newItems = [];
    var existingCount = 0;
    for (var j = 0; j < selected.length; j++) {
      var tab = selected[j];
      var key = urlKey(tab.url);
      if (existingKeys[key]) {
        existingCount++;
        continue;
      }
      existingKeys[key] = true;
      newItems.push(makeItemFromTab(tab));
    }
    if (newItems.length) state.items = newItems.concat(state.items);

    var selectedIds = Object.create(null);
    for (var k = 0; k < selected.length; k++) selectedIds[selected[k].id] = true;
    var remaining = state.tabs.filter(function (t) { return !selectedIds[t.id]; });

    if (scope === 'all') {
      var freshTab = makeNewTab();
      state.tabs = remaining.concat([freshTab]);
      state.activeTabId = freshTab.id;
    } else {
      state.tabs = remaining;
      if (targetId && remaining.some(function (t) { return t.id === targetId; })) {
        state.activeTabId = targetId;
      } else if (remaining.some(function (t) { return t.id === state.activeTabId; })) {
        state.activeTabId = state.activeTabId;
      } else {
        state.activeTabId = remaining.length ? remaining[0].id : null;
      }
    }

    hideNoteCardNow();
    reconcileFilters();
    renderAll();
    if (newItems.length) els.listScroll.scrollTop = 0;

    var message = '已收纳 ' + selected.length + ' 个页签';
    var extras = [];
    if (newItems.length) extras.push('新增 ' + newItems.length);
    if (existingCount) extras.push('已存在 ' + existingCount);
    if (eligibility.skippedPinned) extras.push('跳过 ' + eligibility.skippedPinned + ' 个固定页签');
    if (eligibility.skippedUnsupported) extras.push('跳过 ' + eligibility.skippedUnsupported + ' 个内部页面');
    if (extras.length) message += ' · ' + extras.join(' · ');
    showToast(message, { tone: 'success', duration: 5400 });
  }

  function saveOneTab(tabId) {
    var tab = findTab(tabId);
    if (!tab) return;
    if (!isCollectableUrl(tab.url)) {
      showToast('浏览器内部页面不支持收藏', { tone: 'info', duration: 2800 });
      return;
    }
    var existing = findItemByUrl(tab.url);
    if (existing) {
      showToast('已在收藏中：' + existing.title, { tone: 'info', duration: 2800 });
      return;
    }
    var item = makeItemFromTab(tab);
    state.items.unshift(item);
    reconcileFilters();
    renderAll();
    if (!hasActiveFilter()) els.listScroll.scrollTop = 0;
    showToast('已收藏：' + item.title, { tone: 'success', duration: 2800 });
  }

  /* ------------------------------------------------------------------------
     Opening items and tab management
     ------------------------------------------------------------------------ */

  function openItem(id) {
    var item = findItem(id);
    if (!item) return;
    hideNoteCardNow();

    var openTab = findOpenTabForItem(item);
    if (openTab) {
      state.activeTabId = openTab.id;
      renderChromeOnly();
      showToast('已跳转到已打开的页签', { tone: 'info', duration: 2300 });
      return;
    }

    var tab = makeTabFromItem(item);
    state.tabs.push(tab);
    state.activeTabId = tab.id;
    hideNoteCardNow();
    renderChromeOnly();
    renderHeader();
    renderList();
    showToast('已在新页签打开', { tone: 'success', duration: 2300 });
  }

  function selectTab(id) {
    if (!findTab(id) || state.activeTabId === id) return;
    state.activeTabId = id;
    hideNoteCardNow();
    renderChromeOnly();
  }

  function addNewTab() {
    var tab = makeNewTab();
    state.tabs.push(tab);
    state.activeTabId = tab.id;
    hideNoteCardNow();
    renderChromeOnly();
  }

  function closeTab(id) {
    var index = -1;
    for (var i = 0; i < state.tabs.length; i++) {
      if (state.tabs[i].id === id) { index = i; break; }
    }
    if (index === -1) return;
    var wasActive = state.tabs[index].id === state.activeTabId;
    var remaining = state.tabs.slice(0, index).concat(state.tabs.slice(index + 1));
    state.tabs = remaining;
    if (wasActive) {
      state.activeTabId = remaining.length ? remaining[Math.min(index, remaining.length - 1)].id : null;
    } else if (!remaining.some(function (t) { return t.id === state.activeTabId; })) {
      state.activeTabId = remaining.length ? remaining[0].id : null;
    }
    hideNoteCardNow();
    renderChromeOnly();
    renderHeader();
    renderList();
    if (state.sheet === 'replay') renderSheet();
  }

  /* ------------------------------------------------------------------------
     Replay
     ------------------------------------------------------------------------ */

  function toggleReplayBackground() {
    state.settings.backgroundReplay = !state.settings.backgroundReplay;
    var sw = els.sheetLayer.querySelector('[data-action="toggle-replay-background"]');
    if (sw) sw.setAttribute('aria-checked', state.settings.backgroundReplay ? 'true' : 'false');
    var hint = document.getElementById('replayModeHint');
    if (hint) {
      hint.textContent = state.settings.backgroundReplay
        ? '保持当前页面在前台，适合一次重放多个链接。'
        : '每打开一个页签就切换过去，最后停留在最后一个新页签。';
    }
  }

  function toggleSkipPinned() {
    state.settings.skipPinned = !state.settings.skipPinned;
    var sw = els.sheetLayer.querySelector('[data-action="toggle-skip-pinned"]');
    if (sw) sw.setAttribute('aria-checked', state.settings.skipPinned ? 'true' : 'false');
    renderHeader();
  }

  function performReplay() {
    var filtered = getFilteredItems();
    var toOpen = [];
    var skipped = 0;
    for (var i = 0; i < filtered.length; i++) {
      if (isItemOpen(filtered[i])) skipped++;
      else toOpen.push(filtered[i]);
    }
    if (!toOpen.length) {
      closeSheet({ restoreFocus: false });
      renderAll();
      showToast('当前结果都已经打开，无需重放', { tone: 'info', duration: 2800 });
      return;
    }

    var background = state.settings.backgroundReplay;
    var previousActive = state.activeTabId;
    var firstNewId = null;
    var opened = 0;
    for (var j = 0; j < toOpen.length; j++) {
      var item = toOpen[j];
      if (isItemOpen(item)) {
        skipped++;
        continue;
      }
      var tab = makeTabFromItem(item);
      state.tabs.push(tab);
      if (!firstNewId) firstNewId = tab.id;
      if (!background) state.activeTabId = tab.id;
      opened++;
    }
    if (background) {
      if (!previousActive || !findTab(previousActive)) state.activeTabId = firstNewId;
      else state.activeTabId = previousActive;
    }

    closeSheet({ restoreFocus: false });
    hideNoteCardNow();
    renderAll();
    showToast(opened
      ? '已打开 ' + opened + ' 个页签' + (skipped ? '，跳过 ' + skipped + ' 个已打开的' : '')
      : '当前结果都已经打开，无需重放',
      { tone: opened ? 'success' : 'info', duration: 3600 });
  }

  /* ------------------------------------------------------------------------
     Drag sorting (only available when no search / tag filters are active)
     ------------------------------------------------------------------------ */

  function clearDropMarkers() {
    var rows = els.itemList.querySelectorAll('.item');
    for (var i = 0; i < rows.length; i++) rows[i].classList.remove('drop-before', 'drop-after');
  }

  function resetDragVisuals() {
    var rows = els.itemList.querySelectorAll('.item');
    for (var i = 0; i < rows.length; i++) {
      rows[i].classList.remove('dragging', 'drop-before', 'drop-after');
    }
  }

  function reorderItem(dragId, targetId, after) {
    var from = -1;
    for (var i = 0; i < state.items.length; i++) {
      if (state.items[i].id === dragId) { from = i; break; }
    }
    if (from === -1) return;
    var moved = state.items.splice(from, 1)[0];
    var targetIndex = -1;
    for (var j = 0; j < state.items.length; j++) {
      if (state.items[j].id === targetId) { targetIndex = j; break; }
    }
    if (targetIndex === -1) {
      state.items.splice(from, 0, moved);
      return;
    }
    if (after) targetIndex++;
    state.items.splice(targetIndex, 0, moved);
    renderList();
  }

  function onItemDragStart(event) {
    var grip = event.target.closest ? event.target.closest('.item-grip') : null;
    if (!grip || !canDragNow() || state.sheet) {
      if (!grip || !canDragNow()) event.preventDefault();
      return;
    }
    var row = grip.closest('.item');
    if (!row) return;
    dragState = { id: row.getAttribute('data-id'), targetId: null, after: false };
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      try { event.dataTransfer.setData('text/plain', dragState.id); } catch (err) {}
      try { event.dataTransfer.setDragImage(row, 28, 28); } catch (err2) {}
    }
    hideNoteCardNow();
    setTimeout(function () { row.classList.add('dragging'); }, 0);
  }

  function onItemDragOver(event) {
    if (!dragState) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    clearDropMarkers();
    dragState.targetId = null;
    dragState.after = false;
    var target = event.target.closest ? event.target.closest('.item') : null;
    if (!target || target.getAttribute('data-id') === dragState.id) return;
    var rect = target.getBoundingClientRect();
    var after = event.clientY > rect.top + rect.height / 2;
    target.classList.add(after ? 'drop-after' : 'drop-before');
    dragState.targetId = target.getAttribute('data-id');
    dragState.after = after;
  }

  function onItemDrop(event) {
    if (!dragState) return;
    event.preventDefault();
    var info = { id: dragState.id, targetId: dragState.targetId, after: dragState.after };
    dragState = null;
    resetDragVisuals();
    if (info.targetId) reorderItem(info.id, info.targetId, info.after);
  }

  function onItemDragEnd() {
    dragState = null;
    resetDragVisuals();
  }

  function onDocumentMouseUp() {
    if (!dragState) resetDragVisuals();
  }

  /* ------------------------------------------------------------------------
     Search and tag filters
     ------------------------------------------------------------------------ */

  function setQuery(value) {
    state.query = String(value == null ? '' : value);
    if (els.searchInput.value !== state.query) els.searchInput.value = state.query;
    updateSearchChrome();
    renderTags();
    renderList({ resetScroll: true });
  }

  function toggleTag(tag) {
    hideNoteCardNow();
    if (!tag) {
      state.selectedTags = [];
    } else {
      var index = state.selectedTags.indexOf(tag);
      if (index === -1) state.selectedTags.push(tag);
      else state.selectedTags.splice(index, 1);
    }
    renderTags();
    renderList({ resetScroll: true });
  }

  function clearFilters() {
    state.query = '';
    state.selectedTags = [];
    els.searchInput.value = '';
    updateSearchChrome();
    hideNoteCardNow();
    renderTags();
    renderList({ resetScroll: true });
  }

  /* ------------------------------------------------------------------------
     Action dispatch and event handlers
     ------------------------------------------------------------------------ */

  function handleAction(el) {
    var action = el.getAttribute('data-action');

    if (action === 'ctx-collect-all' || action === 'ctx-collect-after' || action === 'ctx-collect-before' || action === 'ctx-save-one') {
      var targetId = state.contextTargetId;
      closeContextMenu();
      if (action === 'ctx-collect-all') collectTabs('all', null);
      else if (action === 'ctx-collect-after') {
        if (targetId) collectTabs('after', targetId);
      } else if (action === 'ctx-collect-before') {
        if (targetId) collectTabs('before', targetId);
      } else if (targetId) {
        saveOneTab(targetId);
      }
      return;
    }

    switch (action) {
      case 'open-item':
        openItem(el.getAttribute('data-id'));
        break;
      case 'edit-item':
        openEditSheet(el.getAttribute('data-id'));
        break;
      case 'tab-close':
        closeTab(el.getAttribute('data-tab-id'));
        break;
      case 'tab-plus':
        addNewTab();
        break;
      case 'collect-all':
        collectTabs('all', null);
        break;
      case 'open-settings':
        openSettingsSheet();
        break;
      case 'set-layout':
        setLayout(el.getAttribute('data-layout'));
        break;
      case 'clear-search':
        setQuery('');
        els.searchInput.focus();
        break;
      case 'tag-toggle':
        toggleTag(el.getAttribute('data-tag') || '');
        break;
      case 'clear-filters':
        clearFilters();
        break;
      case 'open-replay':
        openReplaySheet();
        break;
      case 'close-sheet':
        closeSheet();
        break;
      case 'replay-confirm':
        performReplay();
        break;
      case 'toggle-replay-background':
        toggleReplayBackground();
        break;
      case 'toggle-skip-pinned':
        toggleSkipPinned();
        break;
      case 'change-dir':
        showToast('原型不会访问真实目录；正式版会打开系统文件夹选择器', { tone: 'info', duration: 3600 });
        break;
      case 'sync-now':
        showToast('已同步到目录（原型演示）', { tone: 'success', duration: 2600 });
        break;
      case 'save-edit':
        saveEdit();
        break;
      case 'delete-item':
        deleteEditingItem();
        break;
      case 'add-draft-tag': {
        var addTag = el.getAttribute('data-tag');
        if (addTag && !state.draftTags.some(function (t) { return isSameTag(t, addTag); })) {
          state.draftTags.push(addTag);
        }
        updateTagEditor({ focus: true });
        break;
      }
      case 'remove-draft-tag': {
        var removeTag = el.getAttribute('data-tag');
        state.draftTags = state.draftTags.filter(function (t) { return !isSameTag(t, removeTag); });
        updateTagEditor({ focus: true });
        break;
      }
      case 'reset':
        resetDemo();
        break;
      default:
        break;
    }
  }

  function handleOutsideMenuClick(event) {
    if (!els.ctxMenu || els.ctxMenu.hidden) return;
    if (els.ctxMenu.contains(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    closeContextMenu();
  }

  function handleDocumentClick(event) {
    var actionEl = event.target.closest ? event.target.closest('[data-action]') : null;
    if (actionEl) {
      handleAction(actionEl);
      return;
    }
    var tabEl = event.target.closest ? event.target.closest('.tab') : null;
    if (tabEl) selectTab(tabEl.getAttribute('data-tab-id'));
  }

  function handleContextMenu(event) {
    var tabEl = event.target.closest ? event.target.closest('.tab') : null;
    if (tabEl) {
      event.preventDefault();
      openContextMenu(tabEl.getAttribute('data-tab-id'), event.clientX, event.clientY);
      return;
    }
    if (!els.ctxMenu.hidden) closeContextMenu();
  }

  function handleDocumentKeyDown(event) {
    if (event.key === 'Escape') {
      if (!els.ctxMenu.hidden) {
        event.preventDefault();
        closeContextMenu();
        return;
      }
      if (state.sheet) {
        event.preventDefault();
        closeSheet();
        return;
      }
      if (!els.noteCard.hidden) {
        event.preventDefault();
        hideNoteCardNow();
        return;
      }
      if (event.target === els.searchInput) {
        event.preventDefault();
        if (els.searchInput.value) setQuery('');
        else els.searchInput.blur();
      }
      return;
    }

    var target = event.target;
    var typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

    if (event.key === '/' && !typing && !state.sheet && els.ctxMenu.hidden) {
      event.preventDefault();
      els.searchInput.focus();
      els.searchInput.select();
      return;
    }

    if ((event.key === 'Enter' || event.key === ' ') && !typing && target && target.classList && target.classList.contains('tab')) {
      event.preventDefault();
      selectTab(target.getAttribute('data-tab-id'));
    }
  }

  function handleSheetKeyDown(event) {
    if (!event.target || event.target.id !== 'tagInput') return;
    if (event.isComposing || event.keyCode === 229) return;

    if (event.key === 'Enter' || event.key === ',' || event.key === '，') {
      event.preventDefault();
      if (!event.target.value.trim()) return;
      var result = commitDraftTag(event.target.value);
      if (result === 'too-long') {
        showToast('单个标签最多 20 个字符', { tone: 'error', duration: 2600 });
        return;
      }
      updateTagEditor({ focus: true });
      return;
    }

    if (event.key === 'Backspace' && !event.target.value && state.draftTags.length) {
      event.preventDefault();
      state.draftTags.pop();
      updateTagEditor({ focus: true });
    }
  }

  function bindStaticEvents() {
    document.addEventListener('click', handleOutsideMenuClick, true);
    document.addEventListener('click', handleDocumentClick);
    document.addEventListener('contextmenu', handleContextMenu);
    document.addEventListener('keydown', handleDocumentKeyDown);
    document.addEventListener('mouseup', onDocumentMouseUp);

    els.sheetLayer.addEventListener('keydown', handleSheetKeyDown);

    els.searchInput.addEventListener('compositionstart', function () { searchComposing = true; });
    els.searchInput.addEventListener('compositionend', function () {
      searchComposing = false;
      setQuery(els.searchInput.value);
    });
    els.searchInput.addEventListener('input', function () {
      if (searchComposing) return;
      setQuery(els.searchInput.value);
    });

    els.noteCard.addEventListener('mouseenter', cancelNoteHide);
    els.noteCard.addEventListener('mouseleave', scheduleNoteHide);
    els.noteCard.addEventListener('focusin', cancelNoteHide);
    els.noteCard.addEventListener('focusout', function (event) {
      if (!els.noteCard.contains(event.relatedTarget)) scheduleNoteHide();
    });

    els.listScroll.addEventListener('scroll', hideNoteCardNow, { passive: true });
    document.addEventListener('scroll', function () {
      if (!els.ctxMenu.hidden) closeContextMenu();
    }, true);
    window.addEventListener('resize', function () {
      closeContextMenu();
      hideNoteCardNow();
    });

    els.itemList.addEventListener('dragstart', onItemDragStart);
    els.itemList.addEventListener('dragover', onItemDragOver);
    els.itemList.addEventListener('drop', onItemDrop);
    els.itemList.addEventListener('dragend', onItemDragEnd);
    els.itemList.addEventListener('dragleave', function (event) {
      if (!dragState) return;
      if (!els.itemList.contains(event.relatedTarget)) {
        clearDropMarkers();
        dragState.targetId = null;
        dragState.after = false;
      }
    });
  }

  /* ------------------------------------------------------------------------
     Boot
     ------------------------------------------------------------------------ */

  function cacheEls() {
    els.browser = document.getElementById('browser');
    els.chromeTop = document.getElementById('chromeTop');
    els.vrail = document.getElementById('vrail');
    els.pageArea = document.getElementById('pageArea');
    els.omniboxText = document.getElementById('omniboxText');
    els.sidebar = document.getElementById('sidebar');
    els.brandSub = document.getElementById('brandSub');
    els.collectAllBtn = document.getElementById('collectAllBtn');
    els.settingsBtn = document.getElementById('settingsBtn');
    els.dirBar = document.getElementById('dirBar');
    els.searchInput = document.getElementById('searchInput');
    els.searchKbd = document.getElementById('searchKbd');
    els.searchClear = document.getElementById('searchClear');
    els.tagRow = document.getElementById('tagRow');
    els.listTitle = document.getElementById('listTitle');
    els.listCount = document.getElementById('listCount');
    els.sortHint = document.getElementById('sortHint');
    els.listScroll = document.getElementById('listScroll');
    els.itemList = document.getElementById('itemList');
    els.footTitle = document.getElementById('footTitle');
    els.footSub = document.getElementById('footSub');
    els.replayBtn = document.getElementById('replayBtn');
    els.replayLabel = document.getElementById('replayLabel');
    els.sheetLayer = document.getElementById('sheetLayer');
    els.toastWrap = document.getElementById('toastWrap');
    els.ctxMenu = document.getElementById('ctxMenu');
    els.noteCard = document.getElementById('noteCard');
  }

  function init() {
    cacheEls();
    state = makeInitialState();
    nextSeq = 0;
    bindStaticEvents();
    renderChromeOnly();
    renderHeader();
    renderTags();
    renderList({ resetScroll: true });
    els.sheetLayer.hidden = true;
    els.noteCard.hidden = true;

    window.__iwillReadPrototype = {
      getState: function () {
        return JSON.parse(JSON.stringify({
          layout: state.layout,
          query: state.query,
          selectedTags: state.selectedTags,
          sheet: state.sheet,
          editingId: state.editingId,
          items: state.items,
          tabs: state.tabs,
          activeTabId: state.activeTabId,
          settings: state.settings,
          filteredIds: getFilteredItems().map(function (item) { return item.id; }),
          stats: getReplayStats(getFilteredItems())
        }));
      }
    };
  }

  init();
})();

