/* =========================================================
 *  导航页主逻辑（纯原生 JS，无依赖，无构建）
 *  新增：问候语/时钟、分区图标、无服务器账号登录与前台管理
 * ========================================================= */
(function () {
  "use strict";

  var CFG = window.NAV_CONFIG || {};
  var DEFAULT_ICON =
    "data:image/svg+xml;base64," +
    btoa(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><path d="M2 12h20"></path><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path></svg>'
    );

  /* ---------- 状态 ---------- */
  var linksData = [];
  var isIntranet = localStorage.getItem("netMode") === "intranet";
  var layout = localStorage.getItem("layout") || "waterfall";
  var density = localStorage.getItem("density") || "comfortable";
  var themeOverride = localStorage.getItem("theme") || CFG.theme || "auto";
  var currentCategoryId = null;
  var currentEngine = null;
  var enginePanelOpen = false;
  var currentCategoryIndex = 0;
  var preSearchIndex = 0;
  var searchStateSaved = false;

  var backendConfigured = false;
  var backendStatus = { hasAdmin: false, dataExists: false };
  var loggedUser = null;
  var editMode = false;
  var authMode = "login"; // login | register
  var editing = null; // 前台编辑：{ sectionIndex, itemIndex, type }

  /* ---------- 小工具 ---------- */
  function $(id) { return document.getElementById(id); }
  function getDomain(url) {
    try { return new URL(url, location.href).host; } catch (e) { return null; }
  }
  function withProxy(originUrl) {
    if (!CFG.iconProxy) return originUrl;
    return CFG.iconProxy + "/" + originUrl.replace(/^https?:\/\//, "");
  }
  function buildFaviconUrl(domain) {
    if (!domain) return DEFAULT_ICON;
    if (CFG.faviconProvider === "google") {
      return withProxy("https://www.google.com/s2/favicons?sz=64&domain=" + domain);
    }
    if (CFG.faviconProvider === "duckduckgo") {
      return withProxy("https://icons.duckduckgo.com/ip3/" + domain + ".ico");
    }
    return DEFAULT_ICON;
  }
  function faviconForUrl(url) { return buildFaviconUrl(getDomain(url)); }

  /* ---------- 图标加载（只尝试一次，失败后不再请求） ---------- */
  var ICON_FAIL_PREFIX = "navIconFail:";
  function iconHasFailed(src) {
    try { return localStorage.getItem(ICON_FAIL_PREFIX + src) === "1"; } catch (e) { return false; }
  }
  function iconMarkFailed(src) {
    try { localStorage.setItem(ICON_FAIL_PREFIX + src, "1"); } catch (e) {}
  }

  function safePinyin(text) {
    if (!text) return "";
    var lib = window.pinyinPro;
    if (!lib) return text;
    try {
      var fn = typeof lib === "function" ? lib : (lib.pinyin || lib.default || lib);
      if (typeof fn === "function") {
        return fn(text, { toneType: "none" }).replace(/\s+/g, "").toLowerCase();
      }
    } catch (e) { /* ignore */ }
    return text.toLowerCase();
  }
  function safePinyinFirst(text) {
    if (!text) return "";
    var lib = window.pinyinPro;
    if (!lib) return text;
    try {
      var fn = typeof lib === "function" ? lib : (lib.pinyin || lib.default || lib);
      if (typeof fn === "function") {
        return fn(text, { pattern: "first", toneType: "none" }).replace(/\s+/g, "").toLowerCase();
      }
    } catch (e) { /* ignore */ }
    return text.toLowerCase();
  }

  /* ---------- 主题 ---------- */
  function systemPrefersDark() {
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  }
  function applyTheme() {
    var dark = themeOverride === "dark" || (themeOverride === "auto" && systemPrefersDark());
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
    var btn = $("themeToggleBtn");
    if (btn) {
      btn.textContent = themeOverride === "auto" ? "🖥️" : (dark ? "🌙" : "☀️");
      btn.title = themeOverride === "auto" ? "主题：跟随系统" : (dark ? "主题：深色" : "主题：浅色");
    }
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = dark ? "#0b1020" : "#eef2ff";
  }
  function cycleTheme() {
    themeOverride = themeOverride === "auto" ? "light" : (themeOverride === "light" ? "dark" : "auto");
    localStorage.setItem("theme", themeOverride);
    applyTheme();
  }

  /* ---------- 背景 ---------- */
  function applyBackground() {
    var layer = $("bgLayer");
    if (!layer) return;
    if (CFG.background === "gradient" || !CFG.backgroundApi) {
      layer.classList.add("gradient");
      layer.style.backgroundImage = "";
    } else {
      layer.classList.remove("gradient");
      layer.style.backgroundImage = 'url("' + CFG.backgroundApi + '")';
    }
  }

  /* ---------- 头部 ---------- */
  function applyHeader() {
    if (CFG.title) {
      document.title = CFG.title;
      var t = $("pageTitle");
      if (t) t.textContent = (CFG.favicon ? CFG.favicon + " " : "") + CFG.title;
    }
    if (CFG.subtitle && $("pageSubtitle")) $("pageSubtitle").textContent = CFG.subtitle;
  }

  /* ---------- 问候语 / 时钟 ---------- */
  function greetingText() {
    var h = new Date().getHours();
    if (h < 5) return "夜深了";
    if (h < 9) return "早上好";
    if (h < 12) return "上午好";
    if (h < 14) return "中午好";
    if (h < 18) return "下午好";
    return "晚上好";
  }
  function pad(n) { return n < 10 ? "0" + n : "" + n; }
  function renderGreeting() {
    var el = $("greeting");
    if (!el) return;
    var now = new Date();
    var week = ["日", "一", "二", "三", "四", "五", "六"][now.getDay()];
    var date = now.getFullYear() + "年" + (now.getMonth() + 1) + "月" + now.getDate() + "日 星期" + week;
    var time = pad(now.getHours()) + ":" + pad(now.getMinutes()) + ":" + pad(now.getSeconds());
    el.textContent = "👋 " + greetingText() + " · " + date + " · " + time;
  }

  /* ---------- 搜索：分类与引擎 ---------- */
  function getCategories() { return CFG.searchCategories || []; }

  function renderSearchTabs() {
    var tabsEl = $("searchTabs");
    if (!tabsEl) return;
    tabsEl.innerHTML = "";
    getCategories().forEach(function (cat) {
      var btn = document.createElement("button");
      btn.className = "search-tab" + (cat.id === currentCategoryId ? " active" : "");
      btn.type = "button";
      btn.innerHTML = '<span class="tab-icon">' + (cat.icon || "🔍") + '</span><span class="tab-label">' + cat.label + "</span>";
      btn.addEventListener("click", function () {
        selectCategory(cat.id);
        if (enginePanelOpen) renderEnginePanel();
      });
      tabsEl.appendChild(btn);
    });
  }

  function updateSearchBoxEngine() {
    var icon = $("searchEngineIcon");
    var nameEl = $("engineName");
    if (!currentEngine) return;
    if (icon) {
      icon.src = faviconForUrl("https://" + currentEngine.domain);
      icon.onerror = function () { this.src = DEFAULT_ICON; this.onerror = null; };
    }
    if (nameEl) nameEl.textContent = currentEngine.name;
  }

  function selectCategory(catId) {
    var cat = getCategories().find(function (c) { return c.id === catId; });
    if (!cat) return;
    currentCategoryId = catId;
    currentEngine = cat.engines[0];
    localStorage.setItem("engineCategory", catId);
    renderSearchTabs();
    updateSearchBoxEngine();
  }

  function selectEngine(engine) {
    currentEngine = engine;
    if (currentCategoryId) localStorage.setItem("engineName", engine.name);
    updateSearchBoxEngine();
    renderEnginePanel();
    $("searchInput").focus();
  }

  function renderEnginePanel() {
    var panel = $("enginePanel");
    if (!panel) return;
    panel.innerHTML = "";
    var cat = getCategories().find(function (c) { return c.id === currentCategoryId; });
    if (!cat) return;
    cat.engines.forEach(function (engine) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "engine-btn" + (engine === currentEngine ? " active" : "");
      var img = document.createElement("img");
      img.src = faviconForUrl("https://" + engine.domain);
      img.alt = engine.name;
      img.onerror = function () { this.src = DEFAULT_ICON; this.onerror = null; };
      var label = document.createElement("span");
      label.textContent = engine.name;
      btn.appendChild(img);
      btn.appendChild(label);
      btn.addEventListener("click", function () { selectEngine(engine); });
      panel.appendChild(btn);
    });
  }

  function openEnginePanel() {
    enginePanelOpen = true;
    renderEnginePanel();
    var panel = $("enginePanel");
    if (panel) panel.hidden = false;
    var arrow = $("engineArrow");
    if (arrow) arrow.style.transform = "rotate(180deg)";
  }
  function closeEnginePanel() {
    enginePanelOpen = false;
    var panel = $("enginePanel");
    if (panel) panel.hidden = true;
    var arrow = $("engineArrow");
    if (arrow) arrow.style.transform = "";
  }
  function toggleEnginePanel() {
    if (enginePanelOpen) closeEnginePanel(); else openEnginePanel();
  }

  function doSearch() {
    var kw = $("searchInput").value.trim();
    if (kw && currentEngine) {
      window.open(currentEngine.url + encodeURIComponent(kw), "_blank");
    }
  }
  function clearSearch() {
    $("searchInput").value = "";
    $("clearBtn").hidden = true;
    $("searchInput").focus();
    filterLinks();
  }

  /* ---------- 卡片渲染 ---------- */
  function cardUrl(item) {
    return isIntranet && item.intranet ? item.intranet : item.url;
  }

  function buildCard(item, sectionIndex, groupIndex, itemIndex) {
    var a = document.createElement("a");
    a.href = cardUrl(item);
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.className = "card";
    a.style.animationDelay = Math.min(itemIndex, 14) * 28 + "ms";

    var rawTitle = (item.title || "").replace(/\s+/g, "");
    a.dataset.title = (item.title || "").toLowerCase();
    a.dataset.desc = ((item.desc || "") + " " + (item.keywords || item["data-desc"] || "")).toLowerCase();
    a.dataset.pinyin = safePinyin(rawTitle);
    a.dataset.py = safePinyinFirst(rawTitle);
    if (item.intranet) {
      a.dataset.url = item.url;
      a.dataset.intranet = item.intranet;
    }

    var img = document.createElement("img");
    img.className = "favicon";
    img.loading = "lazy";
    img.alt = "";
    // 完整的图片获取流程（自定义图标 → favicon 源 → 站点 /favicon.ico → 默认图标）
    // 每个站点只走一次：整条流程都没取到图片时打上标记，后续直接显示默认图标，不再发起请求
    var iconSrc = item.icon || faviconForUrl(item.url);
    if (!iconSrc || iconSrc === DEFAULT_ICON || iconHasFailed(iconSrc)) {
      img.src = DEFAULT_ICON;
    } else {
      img.src = iconSrc;
      img.onerror = function () {
        if (this.dataset.fallbackTried) {
          // 完整流程已走完仍未获取到图片，标记后改用默认图标
          iconMarkFailed(iconSrc);
          this.onerror = null;
          this.src = DEFAULT_ICON;
          return;
        }
        this.dataset.fallbackTried = "1";
        var nextSrc = "";
        if (item.icon) {
          // 自定义图标失败：再尝试一次自动图标源
          nextSrc = faviconForUrl(item.url);
        } else {
          // 自动图标源失败：再尝试站点自身的 /favicon.ico
          var domain = getDomain(item.url);
          if (domain) nextSrc = "https://" + domain + "/favicon.ico";
        }
        if (!nextSrc || nextSrc === DEFAULT_ICON) {
          iconMarkFailed(iconSrc);
          this.onerror = null;
          this.src = DEFAULT_ICON;
        } else {
          this.src = nextSrc;
        }
      };
    }

    var top = document.createElement("div");
    top.className = "card-top";
    var titleEl = document.createElement("span");
    titleEl.className = "title";
    titleEl.textContent = item.title || "";
    top.appendChild(img);
    top.appendChild(titleEl);

    var desc = document.createElement("div");
    desc.className = "desc";
    desc.textContent = item.desc || "";

    var popup = document.createElement("div");
    popup.className = "info-popup";
    popup.textContent = getDomain(cardUrl(item)) || cardUrl(item);

    a.appendChild(top);
    a.appendChild(desc);
    a.appendChild(popup);

    // 前台管理：编辑模式下的卡片操作按钮
    if (editMode) {
      var ops = document.createElement("div");
      ops.className = "card-ops";
      ops.innerHTML =
        '<button type="button" class="card-op" title="编辑">✏️</button>' +
        '<button type="button" class="card-op danger" title="删除">✕</button>';
      ops.querySelectorAll("button")[0].addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        openSiteModal(sectionIndex, groupIndex, itemIndex);
      });
      ops.querySelectorAll("button")[1].addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        deleteSite(sectionIndex, groupIndex, itemIndex);
      });
      a.appendChild(ops);
    }
    return a;
  }

  function isSectionHidden(section) {
    return !!(section && section.hidden);
  }

  function renderCards(sections) {
    var main = $("main-content");
    main.innerHTML = "";
    sections.forEach(function (section, index) {
      // 非编辑模式下，标记为隐藏的一级分类不显示在导航页
      if (!editMode && isSectionHidden(section)) return;
      var sec = document.createElement("div");
      sec.className = "section";
      if (isSectionHidden(section)) sec.classList.add("section-off");
      sec.dataset.index = index;

      var h2 = document.createElement("h2");
      h2.className = "section-title";
      var titleSpan = document.createElement("span");
      titleSpan.textContent = (section.icon ? section.icon + " " : "") + (section.section || "");
      h2.appendChild(titleSpan);

      if (editMode) {
        var hiddenNow = isSectionHidden(section);
        var secOps = document.createElement("span");
        secOps.className = "section-ops";
        secOps.innerHTML =
          '<button type="button" class="mini-btn' + (hiddenNow ? " off" : "") + '" title="' +
          (hiddenNow ? "当前不在导航页显示，点击设为显示" : "当前在导航页显示，点击设为隐藏") + '">' +
          (hiddenNow ? "🙈 已隐藏" : "👁️ 显示中") + "</button>" +
          '<button type="button" class="mini-btn" title="添加站点">＋ 站点</button>' +
          '<button type="button" class="mini-btn" title="添加二级分组">＋ 分组</button>' +
          '<button type="button" class="mini-btn" title="重命名分类">✏️</button>' +
          '<button type="button" class="mini-btn danger" title="删除分类">🗑️</button>';
        secOps.querySelectorAll("button")[0].addEventListener("click", function () { toggleSectionHiddenFront(index); });
        secOps.querySelectorAll("button")[1].addEventListener("click", function () { openSiteModal(index, null, -1); });
        secOps.querySelectorAll("button")[2].addEventListener("click", function () { addGroupFront(index); });
        secOps.querySelectorAll("button")[3].addEventListener("click", function () { renameSectionFront(index); });
        secOps.querySelectorAll("button")[4].addEventListener("click", function () { deleteSectionFront(index); });
        h2.appendChild(secOps);
      }

      sec.appendChild(h2);

      // 一级分类下的直属站点（兼容旧数据）
      var directItems = section.items || [];
      if (directItems.length) {
        var grid = document.createElement("div");
        grid.className = "link-container";
        directItems.forEach(function (item, ii) {
          grid.appendChild(buildCard(item, index, null, ii));
        });
        sec.appendChild(grid);
      }

      // 二级分组
      (section.groups || []).forEach(function (group, gi) {
        var groupEl = document.createElement("div");
        groupEl.className = "group";
        groupEl.dataset.groupIndex = gi;

        var h3 = document.createElement("h3");
        h3.className = "group-title";
        var groupName = document.createElement("span");
        groupName.textContent = (group.icon ? group.icon + " " : "") + (group.group || "未命名分组");
        h3.appendChild(groupName);

        if (editMode) {
          var groupOps = document.createElement("span");
          groupOps.className = "section-ops";
          groupOps.innerHTML =
            '<button type="button" class="mini-btn" title="添加站点">＋ 站点</button>' +
            '<button type="button" class="mini-btn" title="重命名分组">✏️</button>' +
            '<button type="button" class="mini-btn danger" title="删除分组">🗑️</button>';
          groupOps.querySelectorAll("button")[0].addEventListener("click", function () { openSiteModal(index, gi, -1); });
          groupOps.querySelectorAll("button")[1].addEventListener("click", function () { renameGroupFront(index, gi); });
          groupOps.querySelectorAll("button")[2].addEventListener("click", function () { deleteGroupFront(index, gi); });
          h3.appendChild(groupOps);
        }

        groupEl.appendChild(h3);

        var groupGrid = document.createElement("div");
        groupGrid.className = "link-container";
        (group.items || []).forEach(function (item, ii) {
          groupGrid.appendChild(buildCard(item, index, gi, ii));
        });
        groupEl.appendChild(groupGrid);
        sec.appendChild(groupEl);
      });

      main.appendChild(sec);
    });
  }

  function renderCategoryTabsRow() {
    var row = $("categoryTabsRow");
    if (!row) return;
    row.innerHTML = "";
    var visible = [];
    linksData.forEach(function (section, index) {
      if (!editMode && isSectionHidden(section)) return;
      visible.push({ section: section, index: index });
    });
    if (!visible.length) currentCategoryIndex = 0;
    else if (currentCategoryIndex < 0 || currentCategoryIndex >= visible.length) currentCategoryIndex = 0;
    visible.forEach(function (entry, domIndex) {
      var section = entry.section;
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "category-tab-item" + (domIndex === currentCategoryIndex ? " active" : "");
      btn.textContent = (section.icon ? section.icon + " " : "") + section.section;
      btn.addEventListener("click", function () {
        currentCategoryIndex = domIndex;
        syncActiveTab();
        applyCategoryFilter();
      });
      row.appendChild(btn);
    });
  }

  function syncActiveTab() {
    var row = $("categoryTabsRow");
    if (!row) return;
    var tabs = row.querySelectorAll(".category-tab-item");
    tabs.forEach(function (tab, index) {
      tab.classList.toggle("active", index === currentCategoryIndex);
    });
  }

  function applyCategoryFilter() {
    var sections = document.querySelectorAll(".section");
    sections.forEach(function (sec, index) {
      if (layout === "tabs") {
        sec.classList.toggle("cat-hidden", index !== currentCategoryIndex);
      } else {
        sec.classList.remove("cat-hidden");
      }
    });
  }

  function applyLayout() {
    var row = $("categoryTabsRow");
    var btn = $("layoutToggleBtn");
    if (row) row.hidden = layout !== "tabs";
    if (btn) {
      btn.textContent = layout === "tabs" ? "🗂️" : "📑";
      btn.title = layout === "tabs" ? "当前：单页标签（点击切换为瀑布流）" : "当前：分类瀑布流（点击切换为单页标签）";
    }
    if (layout === "tabs") renderCategoryTabsRow();
    applyCategoryFilter();
  }

  function cycleLayout() {
    layout = layout === "waterfall" ? "tabs" : "waterfall";
    localStorage.setItem("layout", layout);
    applyLayout();
    if (layout === "tabs") {
      requestAnimationFrame(function () {
        var active = $("categoryTabsRow") && $("categoryTabsRow").querySelector(".category-tab-item.active");
        if (active) active.scrollIntoView({ behavior: "instant", block: "nearest", inline: "center" });
      });
    }
  }

  function applyDensity() {
    document.body.classList.toggle("density-compact", density === "compact");
    var btn = $("densityToggleBtn");
    if (btn) btn.title = density === "compact" ? "卡片密度：紧凑（点击切换为宽松）" : "卡片密度：宽松（点击切换为紧凑）";
  }
  function cycleDensity() {
    density = density === "comfortable" ? "compact" : "comfortable";
    localStorage.setItem("density", density);
    applyDensity();
  }

  /* ---------- 站内筛选 ---------- */
  function filterLinks() {
    var input = $("searchInput");
    $("clearBtn").hidden = !input.value.length;
    var query = input.value.toLowerCase().trim();

    var visibleCount = 0;
    document.querySelectorAll(".card").forEach(function (card) {
      if (!query) {
        card.classList.remove("hidden");
        visibleCount++;
      } else {
        var match =
          card.dataset.title.indexOf(query) !== -1 ||
          card.dataset.desc.indexOf(query) !== -1 ||
          card.dataset.pinyin.indexOf(query) !== -1 ||
          card.dataset.py.indexOf(query) !== -1;
        card.classList.toggle("hidden", !match);
        if (match) visibleCount++;
      }
    });

    document.querySelectorAll(".group").forEach(function (group) {
      var visible = group.querySelectorAll(".card:not(.hidden)").length;
      group.classList.toggle("group-hidden", visible === 0);
    });

    document.querySelectorAll(".section").forEach(function (section) {
      var visible = section.querySelectorAll(".card:not(.hidden)").length;
      section.classList.toggle("section-hidden", visible === 0);
    });

    if (layout === "tabs") {
      var row = $("categoryTabsRow");
      var tabs = row ? row.querySelectorAll(".category-tab-item") : [];
      if (query) {
        if (!searchStateSaved) {
          preSearchIndex = currentCategoryIndex;
          searchStateSaved = true;
        }
        document.querySelectorAll(".section").forEach(function (sec) { sec.classList.remove("cat-hidden"); });
        var firstMatch = -1;
        tabs.forEach(function (tab, index) {
          var sec = document.querySelectorAll(".section")[index];
          if (!sec) { tab.style.display = "none"; return; }
          var hasMatch = sec.querySelectorAll(".card:not(.hidden)").length > 0;
          tab.style.display = hasMatch ? "" : "none";
          if (hasMatch && firstMatch === -1) firstMatch = index;
        });
        if (row) row.hidden = false;
        if (firstMatch !== -1) {
          currentCategoryIndex = firstMatch;
          syncActiveTab();
        }
      } else {
        if (searchStateSaved) {
          currentCategoryIndex = preSearchIndex;
          searchStateSaved = false;
          tabs.forEach(function (tab) { tab.style.display = ""; });
          syncActiveTab();
          applyCategoryFilter();
        }
      }
    }

    var noResult = $("noResult");
    if (!query) {
      if (noResult) noResult.remove();
    } else if (visibleCount === 0) {
      if (!noResult) {
        noResult = document.createElement("div");
        noResult.id = "noResult";
        noResult.className = "no-result";
        noResult.textContent = "没有找到相关网站，试试其他关键词或按 Enter 直接搜索网页";
        $("main-content").appendChild(noResult);
      }
    } else if (noResult) {
      noResult.remove();
    }
  }

  /* ---------- 内外网切换 ---------- */
  function updateNetToggleBtn() {
    var btn = $("netToggleBtn");
    if (!btn) return;
    var hasIntranet = linksData.some(function (s) {
      if (!editMode && isSectionHidden(s)) return false;
      var direct = (s.items || []).some(function (i) { return i.intranet; });
      if (direct) return true;
      return (s.groups || []).some(function (g) {
        return (g.items || []).some(function (i) { return i.intranet; });
      });
    });
    btn.hidden = !(CFG.enableIntranet && hasIntranet);
    btn.textContent = isIntranet ? "🏠 内网" : "🌐 外网";
    btn.classList.toggle("active", isIntranet);
  }
  function toggleNetMode() {
    isIntranet = !isIntranet;
    localStorage.setItem("netMode", isIntranet ? "intranet" : "internet");
    updateNetToggleBtn();
    document.querySelectorAll(".card[data-url][data-intranet]").forEach(function (a) {
      var url = isIntranet ? a.dataset.intranet : a.dataset.url;
      a.href = url;
      var popup = a.querySelector(".info-popup");
      if (popup) popup.textContent = getDomain(url) || url;
    });
  }

  /* ---------- 回到顶部 ---------- */
  function initBackTop() {
    var btn = $("backTopBtn");
    window.addEventListener("scroll", function () {
      if (btn) btn.hidden = window.scrollY <= 300;
    }, { passive: true });
    if (btn) btn.addEventListener("click", function () {
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  /* ---------- 前台管理：登录 / 编辑 ---------- */
  function toast(msg) {
    var t = document.createElement("div");
    t.className = "toast";
    t.textContent = msg;
    document.body.appendChild(t);
    requestAnimationFrame(function () { t.classList.add("show"); });
    setTimeout(function () {
      t.classList.remove("show");
      setTimeout(function () { t.remove(); }, 300);
    }, 2600);
  }

  function updateManageUI() {
    var loginBtn = $("loginBtn");
    var editBtn = $("editBtn");
    if (loginBtn) {
      loginBtn.hidden = !backendConfigured;
      if (backendConfigured) {
        loginBtn.textContent = loggedUser ? "👤 " + loggedUser : "🔐 登录";
        loginBtn.title = loggedUser ? "点击退出登录" : "登录后可管理导航页";
      }
    }
    if (editBtn) {
      editBtn.hidden = !(backendConfigured && loggedUser);
      editBtn.textContent = editMode ? "✅ 完成" : "✏️ 编辑";
      editBtn.classList.toggle("active", editMode);
      editBtn.title = editMode ? "退出编辑模式" : "进入前台管理（增删改站点）";
    }
    var footer = $("footerText");
    if (footer) {
      footer.textContent = backendConfigured
        ? (loggedUser ? "已登录：" + loggedUser + " · 数据保存在 Cloudflare D1" : "登录后可前台管理 · 数据保存在 Cloudflare D1")
        : "未检测到 D1 数据库 · 数据仅保存在 Cloudflare D1";
    }
  }

  function renderAuthModal() {
    var isRegister = authMode === "register";
    $("authTitle").textContent = isRegister ? "🪪 注册管理员账号" : "🔐 登录";
    $("authDesc").textContent = isRegister
      ? "首次使用：注册的账号将成为管理员，后续编辑导航页都需登录。"
      : "登录后可编辑导航页内容。";
    $("authConfirmField").hidden = !isRegister;
    $("authSubmitBtn").textContent = isRegister ? "注册并登录" : "登录";
    $("authSwitchBtn").textContent = isRegister ? "已有账号？去登录" : "没有账号？去注册";
    $("authAlert").innerHTML = "";
  }
  function openAuthModal(mode) {
    authMode = mode || (backendStatus.hasAdmin ? "login" : "register");
    $("authUsername").value = "";
    $("authPassword").value = "";
    $("authConfirm").value = "";
    renderAuthModal();
    $("authMask").hidden = false;
    setTimeout(function () { $("authUsername").focus(); }, 50);
  }
  function closeAuthModal() {
    $("authMask").hidden = true;
  }
  function toggleAuthMode() {
    authMode = authMode === "login" ? "register" : "login";
    renderAuthModal();
  }
  function submitAuth() {
    var username = $("authUsername").value.trim();
    var password = $("authPassword").value;
    var confirm = $("authConfirm").value;
    var alertEl = $("authAlert");
    if (!username || !password) { alertEl.innerHTML = '<div class="alert err">请填写用户名和密码</div>'; return; }
    if (authMode === "register") {
      if (password !== confirm) { alertEl.innerHTML = '<div class="alert err">两次输入的密码不一致</div>'; return; }
      NavAdmin.register(username, password)
        .then(function (res) { onLoginSuccess(res.user.username); })
        .catch(function (e) { alertEl.innerHTML = '<div class="alert err">' + (e.message || "注册失败") + "</div>"; });
    } else {
      NavAdmin.login(username, password)
        .then(function (res) { onLoginSuccess(res.user.username); })
        .catch(function (e) { alertEl.innerHTML = '<div class="alert err">' + (e.message || "登录失败") + "</div>"; });
    }
  }
  function onLoginSuccess(username) {
    loggedUser = username;
    closeAuthModal();
    updateManageUI();
    toast("欢迎，" + username + "！点击“✏️ 编辑”即可管理导航页");
  }
  function doLogoutFront() {
    if (!loggedUser) { openAuthModal(); return; }
    NavAdmin.logout().then(function () {
      loggedUser = null;
      editMode = false;
      updateManageUI();
      refresh();
      toast("已退出登录");
    });
  }
  function cycleEditMode() {
    if (!backendConfigured) return;
    if (!loggedUser) { openAuthModal(); return; }
    editMode = !editMode;
    updateManageUI();
    refresh();
  }

  /* ---------- 前台管理：增删改 ---------- */
  function getItemsAt(sectionIndex, groupIndex) {
    var sec = linksData[sectionIndex];
    if (!sec) return [];
    if (groupIndex === null || groupIndex === undefined || groupIndex === -1) {
      if (!Array.isArray(sec.items)) sec.items = [];
      return sec.items;
    }
    var group = (sec.groups || [])[groupIndex];
    if (!group) return [];
    if (!Array.isArray(group.items)) group.items = [];
    return group.items;
  }

  function groupTargetName(sectionIndex, groupIndex) {
    var sec = linksData[sectionIndex];
    if (!sec) return "";
    if (groupIndex === null || groupIndex === undefined || groupIndex === -1) return sec.section || "";
    var group = (sec.groups || [])[groupIndex];
    return group ? (group.group || "") : "";
  }

  function openSiteModal(sectionIndex, groupIndex, itemIndex) {
    editing = { type: "item", sectionIndex: sectionIndex, groupIndex: groupIndex, itemIndex: itemIndex };
    var targetName = groupTargetName(sectionIndex, groupIndex);
    var items = getItemsAt(sectionIndex, groupIndex);
    var current = itemIndex === -1 ? null : items[itemIndex];
    $("editTitle").textContent = itemIndex === -1 ? "添加站点 → " + targetName : "编辑站点";
    $("e_title").value = current ? (current.title || "") : "";
    $("e_url").value = current ? (current.url || "") : "";
    $("e_intranet").value = current ? (current.intranet || "") : "";
    $("e_desc").value = current ? (current.desc || "") : "";
    $("e_keywords").value = current ? (current.keywords || current["data-desc"] || "") : "";
    $("e_icon").value = current ? (current.icon || "") : "";
    updateEditIconPreview();
    $("editMask").hidden = false;
    setTimeout(function () { $("e_title").focus(); }, 50);
  }
  function updateEditIconPreview() {
    var val = $("e_icon").value.trim();
    var img = $("e_iconPreview");
    if (!img) return;
    if (val) {
      img.src = val;
      img.hidden = false;
    } else {
      img.hidden = true;
      img.removeAttribute("src");
    }
  }
  function closeEditModal() {
    $("editMask").hidden = true;
    editing = null;
  }
  function saveSiteModal() {
    var title = $("e_title").value.trim();
    var url = $("e_url").value.trim();
    if (!title || !url) { toast("标题和网址不能为空"); return; }
    var item = {
      title: title,
      url: url,
      desc: $("e_desc").value.trim(),
      keywords: $("e_keywords").value.trim()
    };
    if ($("e_intranet").value.trim()) item.intranet = $("e_intranet").value.trim();
    if ($("e_icon").value.trim()) item.icon = $("e_icon").value.trim();

    var items = getItemsAt(editing.sectionIndex, editing.groupIndex);
    if (editing.itemIndex === -1) {
      items.push(item);
    } else {
      items[editing.itemIndex] = item;
    }
    closeEditModal();
    persistAndRefresh("站点已保存");
  }
  function deleteSite(sectionIndex, groupIndex, itemIndex) {
    var items = getItemsAt(sectionIndex, groupIndex);
    var item = items[itemIndex];
    if (!item) return;
    if (!confirm("确定删除站点「" + (item.title || "") + "」？")) return;
    items.splice(itemIndex, 1);
    persistAndRefresh("站点已删除");
  }
  function addSectionFront() {
    var name = prompt("新分类名称：");
    if (!name) return;
    linksData.push({ section: name.trim(), icon: "📁", items: [] });
    persistAndRefresh("分类已添加");
  }
  function renameSectionFront(sectionIndex) {
    var name = prompt("重命名分类：", linksData[sectionIndex].section);
    if (!name) return;
    linksData[sectionIndex].section = name.trim();
    persistAndRefresh("分类已重命名");
  }
  function deleteSectionFront(sectionIndex) {
    if (!confirm("确定删除分类「" + (linksData[sectionIndex].section || "") + "」及其所有分组和站点？")) return;
    linksData.splice(sectionIndex, 1);
    persistAndRefresh("分类已删除");
  }
  function toggleSectionHiddenFront(sectionIndex) {
    var sec = linksData[sectionIndex];
    if (!sec) return;
    if (isSectionHidden(sec)) delete sec.hidden; else sec.hidden = true;
    persistAndRefresh(isSectionHidden(sec) ? "分类已隐藏，导航页不再显示" : "分类已显示在导航页");
  }
  function addGroupFront(sectionIndex) {
    var sec = linksData[sectionIndex];
    var name = prompt("新二级分组名称（所属：" + (sec.section || "") + "）：");
    if (!name) return;
    if (!Array.isArray(sec.groups)) sec.groups = [];
    sec.groups.push({ group: name.trim(), icon: "📁", items: [] });
    persistAndRefresh("分组已添加");
  }
  function renameGroupFront(sectionIndex, groupIndex) {
    var group = (linksData[sectionIndex].groups || [])[groupIndex];
    if (!group) return;
    var name = prompt("重命名分组：", group.group || "");
    if (!name) return;
    group.group = name.trim();
    persistAndRefresh("分组已重命名");
  }
  function deleteGroupFront(sectionIndex, groupIndex) {
    var sec = linksData[sectionIndex];
    var group = (sec.groups || [])[groupIndex];
    if (!group) return;
    if (!confirm("确定删除分组「" + (group.group || "") + "」及其所有站点？")) return;
    sec.groups.splice(groupIndex, 1);
    persistAndRefresh("分组已删除");
  }
  function persistAndRefresh(msg) {
    NavAdmin.putData(linksData)
      .then(function () { toast(msg + " ✅"); })
      .catch(function (e) { toast("保存失败：" + (e.message || e)); });
    refresh();
  }

  /* ---------- 刷新渲染 ---------- */
  function refresh() {
    renderCards(linksData);
    applyLayout();
    updateNetToggleBtn();
    filterLinks();
    updateManageUI();
  }

  /* ---------- 事件绑定 ---------- */
  function bindEvents() {
    $("themeToggleBtn").addEventListener("click", cycleTheme);
    $("layoutToggleBtn").addEventListener("click", cycleLayout);
    $("densityToggleBtn").addEventListener("click", cycleDensity);
    $("engineTrigger").addEventListener("click", toggleEnginePanel);
    $("searchSubmitBtn").addEventListener("click", doSearch);
    $("clearBtn").addEventListener("click", clearSearch);
    $("netToggleBtn").addEventListener("click", toggleNetMode);
    $("loginBtn").addEventListener("click", doLogoutFront);
    $("editBtn").addEventListener("click", cycleEditMode);

    $("authSubmitBtn").addEventListener("click", submitAuth);
    $("authSwitchBtn").addEventListener("click", toggleAuthMode);
    $("authMask").addEventListener("click", function (e) { if (e.target === $("authMask")) closeAuthModal(); });
    $("editSaveBtn").addEventListener("click", saveSiteModal);
    $("editCancelBtn").addEventListener("click", closeEditModal);
    $("editMask").addEventListener("click", function (e) { if (e.target === $("editMask")) closeEditModal(); });
    $("e_icon").addEventListener("input", updateEditIconPreview);
    $("e_iconPickBtn").addEventListener("click", function () { $("e_iconFile").click(); });
    $("e_iconClearBtn").addEventListener("click", function () {
      $("e_icon").value = "";
      updateEditIconPreview();
    });
    $("e_iconFile").addEventListener("change", function () {
      var file = this.files && this.files[0];
      this.value = "";
      if (!file || !window.NavAdmin || !NavAdmin.readIconFile) return;
      NavAdmin.readIconFile(file)
        .then(function (dataUrl) {
          $("e_icon").value = dataUrl;
          updateEditIconPreview();
          toast("图标已上传，保存后生效");
        })
        .catch(function (e) { toast("图标处理失败：" + (e && e.message ? e.message : e)); });
    });

    var input = $("searchInput");
    input.addEventListener("input", filterLinks);
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        doSearch();
      } else if (e.key === "Escape") {
        if (enginePanelOpen) { closeEnginePanel(); }
        else if (input.value) { clearSearch(); }
        else { input.blur(); }
      }
    });

    document.addEventListener("keydown", function (e) {
      if (e.key === "/" && document.activeElement !== input) {
        e.preventDefault();
        input.focus();
      }
    });

    document.addEventListener("click", function (e) {
      if (enginePanelOpen && !e.target.closest(".search-wrapper")) closeEnginePanel();
    });

    if (window.matchMedia) {
      window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", function () {
        if (themeOverride === "auto") applyTheme();
      });
    }
  }

  /* ---------- 恢复持久化状态 ---------- */
  function restoreEngine() {
    var cats = getCategories();
    if (!cats.length) return;
    var savedCat = localStorage.getItem("engineCategory");
    var cat = cats.find(function (c) { return c.id === savedCat; }) || cats[0];
    currentCategoryId = cat.id;
    currentEngine = cat.engines[0];
    var savedEngine = localStorage.getItem("engineName");
    if (savedEngine) {
      var found = cat.engines.find(function (en) { return en.name === savedEngine; });
      if (found) currentEngine = found;
    }
  }

  /* ---------- 数据加载（唯一数据源：Cloudflare D1） ---------- */
  function showLoadError(msg) {
    var main = $("main-content");
    if (main) {
      main.innerHTML = '<div class="no-result">⚠️ ' + msg + "</div>";
    }
  }

  function loadBackendData() {
    NavAdmin.getData()
      .then(function (res) {
        linksData = res.links || [];
        refresh();
      })
      .catch(function (err) {
        if (err.status === 404) {
          linksData = [];
          refresh();
        } else {
          showLoadError("加载 D1 数据失败：" + (err && err.message ? err.message : "未知错误") + "。请稍后刷新重试。");
        }
      });
  }

  function showBackendMissing() {
    showLoadError("未检测到 D1 数据后端：本导航页的数据只保存在 Cloudflare D1 中，请通过 Cloudflare Workers 部署并绑定 D1 数据库（见 docs/cloudflare-deploy.md）。");
    updateManageUI();
  }

  /* ---------- Service Worker ---------- */
  function initServiceWorker() {
    if ("serviceWorker" in navigator && location.protocol === "https:") {
      navigator.serviceWorker.register("sw.js").catch(function () {});
    }
  }

  /* ---------- 启动 ---------- */
  function init() {
    applyTheme();
    applyBackground();
    applyHeader();
    restoreEngine();
    renderSearchTabs();
    updateSearchBoxEngine();
    bindEvents();
    applyDensity();
    initBackTop();
    initServiceWorker();
    renderGreeting();
    setInterval(renderGreeting, 1000);
    updateManageUI();

    NavAdmin.setupStatus()
      .then(function (status) {
        backendConfigured = status.configured;
        backendStatus = status;
        if (backendConfigured) {
          loadBackendData();
          if (NavAdmin.getToken()) {
            NavAdmin.me()
              .then(function (res) { loggedUser = res.user.username; updateManageUI(); })
              .catch(function () { updateManageUI(); });
          }
        } else {
          showBackendMissing();
        }
      });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
