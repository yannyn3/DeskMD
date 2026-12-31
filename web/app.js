(() => {
  const DEFAULT_SHORTCUTS = {
    save: "Ctrl+S",
    search: "Ctrl+K",
    cycleView: "Ctrl+E",
    toggleSidebar: "Ctrl+\\",
    toggleToc: "Ctrl+Shift+O",
    toggleZen: "Ctrl+Shift+Z",
    toggleTheme: "Ctrl+Shift+D",
    copyWechat: "Ctrl+Shift+C",
    newFile: "Ctrl+N",
    openSettings: "Ctrl+,",
    insertTable: "Ctrl+Shift+T",
    formatClean: "Ctrl+Shift+F",
  };

  const SHORTCUT_LABELS = {
    save: "保存当前文档",
    search: "全局秒搜文件名/正文",
    cycleView: "切换视图（阅读 / 分屏 / 写作）",
    toggleSidebar: "折叠 / 展开左侧文件栏",
    toggleToc: "显示 / 隐藏右侧大纲 (TOC)",
    toggleZen: "专注禅模式（隐藏左右栏）",
    toggleTheme: "切换浅色 / 深色主题",
    copyWechat: "一键复制公众号富文本",
    newFile: "新建 Markdown 文档",
    openSettings: "打开设置中心",
    insertTable: "打开表格可视化编辑器",
    formatClean: "一键排版整理 & 去 AI 味质检",
  };

  const SVG_FOLDER = `<svg class="tree-svg" viewBox="0 0 24 24"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>`;
  const SVG_FILE = `<svg class="tree-svg" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>`;

  const state = {
    workspaces: [],
    activeWorkspace: null,
    recentFiles: [],
    currentFile: null,
    openTabs: [],
    contextTarget: null,
    originalContent: "",
    dirty: false,
    view: "split",
    skin: "business-blue",
    canvasWidth: "desktop",
    quickMode: false,
    zenMode: false,
    frameless: false,
    recordingShortcutKey: null,
    uiSettings: {
      enableWechatMode: true,
      enableXhsSkin: true,
      enableWechatCopyBtn: true,
      enableTxtFiles: true,
      multiFileMode: "tabs",
      enableSyncScroll: true,
      enableLiveSpotlight: true,
      enableAutoSave: true,
      autoSaveIntervalSec: 2,
      defaultSaveDir: "",
      backupCopyDir: "",
      enableStatusBar: true,
      enableEditorToolbar: true,
      enableTypewriter: false,
      enableUnslopHelper: true,
      defaultView: "split",
      fontSize: 15.5,
      lineHeight: 1.82,
      fontFamily: "sans",
      shortcuts: { ...DEFAULT_SHORTCUTS },
    },
    tableBlocks: [],
    editingTableIndex: -1,
    editingTableData: null,
    lastSpotlightLine: -1,
    sessionState: {},
    mirrorLineRects: [],
    mirrorCacheKey: "",
  };

  // ==================== 懒加载重型库（大幅降低内存占用） ====================
  const loadedScripts = {};
  function ensureScript(src, checkGlobal) {
    if (checkGlobal()) return Promise.resolve(true);
    if (loadedScripts[src]) return loadedScripts[src];
    loadedScripts[src] = new Promise((resolve) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = () => resolve(true);
      s.onerror = () => resolve(false);
      document.head.appendChild(s);
    });
    return loadedScripts[src];
  }

  const $ = (id) => document.getElementById(id);
  const elApp = $("app");
  const elEditor = $("md-editor");
  const elPreview = $("md-preview");
  const elPreviewPane = $("preview-pane");
  const elCanvas = $("preview-canvas");
  const elTree = $("file-tree");
  const elToc = $("toc-list");
  const elSearch = $("search-input");
  const elSearchResults = $("search-results");
  const elTreePanel = $("file-tree-panel");
  const elBreadcrumb = $("current-file-breadcrumb");
  const elSaveBadge = $("save-badge");
  const elWordCount = $("word-count");

  let toastTimer = null;
  function showToast(msg) {
    const t = $("toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
  }

  async function api(url, opts = {}) {
    const res = await fetch(url, {
      headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
      ...opts,
    });
    if (!res.ok) {
      let detail = res.statusText;
      try { const j = await res.json(); detail = j.detail || detail; } catch (_) {}
      throw new Error(detail);
    }
    return res.json();
  }

  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // ==================== 6 套主题、统一工作台布局保持与视图管理 ====================
  const DARK_THEMES = new Set(["dark", "nord", "dracula"]);
  const THEME_ORDER = ["light", "sepia", "mint", "dark", "nord", "dracula"];
  const THEME_NAMES = { light: "温润纸感", sepia: "护眼羊皮纸", mint: "青岚护眼绿", dark: "深邃夜读", nord: "北欧冷灰", dracula: "午夜紫罗兰" };

  function setTheme(theme, persist = true) {
    const valid = THEME_ORDER.includes(theme) ? theme : "light";
    const isDark = DARK_THEMES.has(valid);
    document.documentElement.setAttribute("data-theme", valid);
    document.documentElement.setAttribute("data-dark", isDark ? "1" : "0");
    localStorage.setItem("deskmd_theme", valid);
    $("theme-icon-moon").hidden = isDark;
    $("theme-icon-sun").hidden = !isDark;
    document.querySelectorAll("[data-themeopt]").forEach((b) => {
      b.classList.toggle("active", b.dataset.themeopt === valid);
    });
    if (persist) scheduleSaveSession({ theme: valid });
    if (window.mermaid) {
      try {
        window.mermaid.initialize({ startOnLoad: false, theme: isDark ? "dark" : "default" });
        renderPreview();
      } catch (_) {}
    }
  }

  function syncZenBadge() {
    const bothCollapsed = $("sidebar-left").classList.contains("collapsed") && $("sidebar-right").classList.contains("collapsed");
    state.zenMode = bothCollapsed;
    elApp.classList.toggle("zen-mode", bothCollapsed);
    $("stat-zen-pill").classList.toggle("active", bothCollapsed);
  }

  function setView(view, persist = true) {
    state.view = view;
    elApp.setAttribute("data-view", view);
    document.querySelectorAll(".topbar .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.view === view);
    });
    $("publish-bar").hidden = view !== "publish";
    if (view === "publish") {
      setCanvasWidth(state.canvasWidth === "desktop" ? "mobile" : state.canvasWidth, false);
    } else {
      elCanvas.classList.remove("width-mobile");
      elCanvas.classList.add("width-desktop");
    }
    if (persist && !state.quickMode) scheduleSaveSession({ lastView: view });
    renderPreview();
  }

  function setSkin(skin, persist = true) {
    state.skin = skin;
    elCanvas.className = elCanvas.className.replace(/skin-[a-z-]+/g, "").trim() + ` skin-${skin}`;
    document.querySelectorAll(".skin-pill").forEach((b) => {
      b.classList.toggle("active", b.dataset.skin === skin);
    });
    if (persist) scheduleSaveSession({ lastSkin: skin });
  }

  function setCanvasWidth(mode, persist = true) {
    state.canvasWidth = mode;
    elCanvas.classList.toggle("width-mobile", mode === "mobile");
    elCanvas.classList.toggle("width-desktop", mode !== "mobile");
    document.querySelectorAll("#publish-bar .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.width === mode);
    });
    if (persist) scheduleSaveSession({ lastCanvasWidth: mode });
  }

  function setZenMode(enabled, persist = true) {
    $("sidebar-left").classList.toggle("collapsed", enabled);
    $("sidebar-right").classList.toggle("collapsed", enabled);
    syncZenBadge();
    if (persist && !state.quickMode) {
      scheduleSaveSession({ sidebarCollapsed: enabled, tocCollapsed: enabled, zenMode: enabled });
    }
  }

  function applySavedWorkbenchLayout() {
    const sess = state.sessionState || {};
    if (sess.lastSkin) setSkin(sess.lastSkin, false);
    if (sess.lastCanvasWidth) setCanvasWidth(sess.lastCanvasWidth, false);
    if (sess.splitRatio && sess.splitRatio >= 0.25 && sess.splitRatio <= 0.75) {
      $("editor-pane").style.flex = String(sess.splitRatio);
      $("preview-pane").style.flex = String(1 - sess.splitRatio);
    }
    $("sidebar-left").classList.toggle("collapsed", Boolean(sess.sidebarCollapsed));
    $("sidebar-right").classList.toggle("collapsed", Boolean(sess.tocCollapsed));
    syncZenBadge();
    setView(sess.lastView || state.uiSettings.defaultView || "split", false);
    renderTabsBar();
  }

  let sessionSaveTimer = null;
  function scheduleSaveSession(patch = {}) {
    state.sessionState = { ...state.sessionState, ...patch };
    if (state.quickMode) return;
    clearTimeout(sessionSaveTimer);
    sessionSaveTimer = setTimeout(() => {
      api("/api/session", { method: "POST", body: JSON.stringify(state.sessionState) }).catch(() => {});
    }, 400);
  }

  function enterQuickMode(enabled) {
    state.quickMode = enabled;
    elApp.classList.toggle("quick-mode", enabled);
    $("btn-expand-full").hidden = !enabled;
    $("btn-toggle-sidebar").hidden = enabled;
    if (enabled) {
      setView("read", false);
      $("sidebar-right").classList.add("collapsed");
      $("tabs-bar").hidden = true;
    } else {
      applySavedWorkbenchLayout();
    }
  }

  function applyUiSettings(s) {
    const merged = {
      ...state.uiSettings,
      ...s,
      shortcuts: { ...DEFAULT_SHORTCUTS, ...(state.uiSettings.shortcuts || {}), ...((s && s.shortcuts) || {}) },
    };
    state.uiSettings = merged;
    const u = state.uiSettings;

    // 显隐开关
    $("seg-publish-btn").hidden = !u.enableWechatMode;
    $("btn-copy-wechat").hidden = !u.enableWechatCopyBtn;
    $("skin-xhs-pill").hidden = !u.enableXhsSkin;
    $("btn-export-png").hidden = !u.enableXhsSkin;
    $("status-bar").hidden = !u.enableStatusBar;
    $("editor-toolbar").hidden = !u.enableEditorToolbar;
    $("btn-clean-format").hidden = !u.enableUnslopHelper;

    if (!u.enableWechatMode && state.view === "publish") setView("split");
    if (!u.enableXhsSkin && state.skin === "xhs-card") setSkin("business-blue");

    // 阅读外观
    document.documentElement.setAttribute("data-font", u.fontFamily || "sans");
    document.documentElement.style.setProperty("--reader-size", `${u.fontSize || 15.5}px`);
    document.documentElement.style.setProperty("--reader-lh", String(u.lineHeight || 1.82));
    $("opt-fontsize").value = String(u.fontSize || 15.5);
    $("val-fontsize").textContent = `${u.fontSize || 15.5}px`;
    $("opt-lineheight").value = String(u.lineHeight || 1.82);
    $("val-lineheight").textContent = String(u.lineHeight || 1.82);

    document.querySelectorAll("[data-defview]").forEach((b) => {
      b.classList.toggle("active", b.dataset.defview === (u.defaultView || "split"));
    });
    document.querySelectorAll("[data-fontopt]").forEach((b) => {
      b.classList.toggle("active", b.dataset.fontopt === (u.fontFamily || "sans"));
    });

    // 状态栏药丸同步
    $("stat-sync-pill").classList.toggle("active", !!u.enableSyncScroll);
    $("stat-sync-pill").textContent = `同步滚动: ${u.enableSyncScroll ? "开" : "关"}`;
    $("stat-spot-pill").classList.toggle("active", !!u.enableLiveSpotlight);
    $("stat-spot-pill").textContent = `指向标注: ${u.enableLiveSpotlight ? "开" : "关"}`;
    if (!u.enableLiveSpotlight) clearSpotlight();

    // 同步弹窗 checkbox
    const map = {
      "opt-wechat-mode": "enableWechatMode",
      "opt-xhs-skin": "enableXhsSkin",
      "opt-wechat-copy": "enableWechatCopyBtn",
      "opt-txt-files": "enableTxtFiles",
      "opt-sync-scroll": "enableSyncScroll",
      "opt-live-spotlight": "enableLiveSpotlight",
      "opt-auto-save": "enableAutoSave",
      "opt-status-bar": "enableStatusBar",
      "opt-editor-toolbar": "enableEditorToolbar",
      "opt-typewriter": "enableTypewriter",
      "opt-unslop-helper": "enableUnslopHelper",
    };
    Object.entries(map).forEach(([id, key]) => {
      const el = $(id);
      if (el) el.checked = !!u[key];
    });

    document.querySelectorAll("[data-multimode]").forEach((b) => {
      b.classList.toggle("active", b.dataset.multimode === (u.multiFileMode || "tabs"));
    });
    if (u.multiFileMode === "single" && state.openTabs.length > 1 && state.currentFile) {
      state.openTabs = state.openTabs.filter((t) => normPath(t.path) === normPath(state.currentFile.path));
    }
    renderTabsBar();

    // 同步自动保存路径与间隔
    $("opt-default-savedir").value = u.defaultSaveDir || "";
    $("opt-backup-dir").value = u.backupCopyDir || "";
    document.querySelectorAll("[data-asinterval]").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.asinterval) === Number(u.autoSaveIntervalSec || 2));
    });

    // 更新快捷键提示与渲染列表
    $("btn-save").title = `保存文档 (${u.shortcuts.save})`;
    $("search-input").placeholder = `秒搜文件名或正文 (${u.shortcuts.search})...`;
    renderShortcutsList();
  }

  async function saveUiSettings(patch, reloadTree = false, silent = false) {
    applyUiSettings(patch);
    try {
      await api("/api/settings", { method: "POST", body: JSON.stringify(state.uiSettings) });
      if (reloadTree && state.activeWorkspace) await selectWorkspace(state.activeWorkspace);
      if (!silent) showToast("设置已保存");
    } catch (e) {
      showToast(`保存设置失败：${e.message}`);
    }
  }

  async function loadSettings() {
    try {
      const res = await api("/api/settings");
      if (res.ui_settings) applyUiSettings(res.ui_settings);
      if (res.session_state) state.sessionState = { ...res.session_state };
      if (res.system) renderSystemStatus(res.system);
    } catch (_) {}
  }

  function renderSystemStatus(sys) {
    const winSec = $("settings-win-section");
    if (!sys || !sys.is_windows) {
      winSec.innerHTML = `<div class="settings-section-title">macOS 跨平台模式</div><div class="sys-tip-box">当前运行在 macOS：可使用 <code>mac/制作_Mac桌面App.sh</code> 生成带专属图标的原生 <code>DeskMD.app</code>，并在访达中设为 .md / .txt 默认打开应用。</div>`;
      return;
    }
    const chip = (label, ok) => `<span class="status-chip ${ok ? "ok" : ""}">${ok ? "✓" : "○"} ${label}</span>`;
    $("sys-status-bar").innerHTML = [
      chip("右键 .md/.txt", sys.context_menu_md && sys.context_menu_txt),
      chip("文件夹窗格文本预览", sys.explorer_preview_md),
      chip(".md 默认关联", sys.default_md_progid),
      chip(".txt 默认关联", sys.default_txt_progid),
      chip("桌面/开始菜单图标", sys.desktop_shortcut && sys.start_menu_shortcut),
      chip("QuickLook 空格渲染直览", sys.quicklook_installed),
    ].join("");
    $("sys-btn-explorer-preview").dataset.enabled = sys.explorer_preview_md ? "1" : "0";
    $("sys-btn-explorer-preview").textContent = sys.explorer_preview_md ? "关闭文件夹窗格纯文本预览" : "开启文件夹窗格纯文本预览";
    $("sys-btn-quicklook").disabled = !sys.quicklook_installed;
  }

  // ==================== 自定义快捷键系统 ====================
  function renderShortcutsList() {
    const box = $("shortcuts-list");
    if (!box) return;
    box.innerHTML = "";
    Object.entries(SHORTCUT_LABELS).forEach(([action, label]) => {
      const row = document.createElement("div");
      row.className = "shortcut-row";
      const cur = state.uiSettings.shortcuts[action] || DEFAULT_SHORTCUTS[action];
      const isRec = state.recordingShortcutKey === action;
      row.innerHTML = `<span class="shortcut-name">${label}</span>`;
      const btn = document.createElement("button");
      btn.className = "kbd-btn" + (isRec ? " recording" : "");
      btn.textContent = isRec ? "按下新快捷键..." : cur;
      btn.onclick = () => {
        state.recordingShortcutKey = isRec ? null : action;
        renderShortcutsList();
      };
      row.appendChild(btn);
      box.appendChild(row);
    });
  }

  function eventToCombo(e) {
    const parts = [];
    if (e.ctrlKey || e.metaKey) parts.push("Ctrl");
    if (e.shiftKey) parts.push("Shift");
    if (e.altKey) parts.push("Alt");
    const k = e.key;
    if (["Control", "Shift", "Alt", "Meta"].includes(k)) return null;
    const norm = k.length === 1 ? k.toUpperCase() : (k === "Escape" ? "Esc" : k);
    parts.push(norm);
    return parts.join("+");
  }

  function runShortcutAction(action) {
    if (action === "save") saveCurrentFile(false);
    else if (action === "search") {
      $("sidebar-left").classList.remove("collapsed");
      elSearch.focus();
      elSearch.select();
    } else if (action === "cycleView") {
      const order = ["read", "split", "write"];
      const next = order[(order.indexOf(state.view) + 1) % order.length];
      setView(next);
    } else if (action === "toggleSidebar") $("btn-toggle-sidebar").click();
    else if (action === "toggleToc") $("btn-toggle-toc").click();
    else if (action === "toggleZen") setZenMode(!state.zenMode);
    else if (action === "toggleTheme") $("btn-toggle-theme").click();
    else if (action === "copyWechat") $("btn-copy-wechat").click();
    else if (action === "newFile") $("btn-new-file").click();
    else if (action === "openSettings") $("btn-open-settings").click();
    else if (action === "insertTable") openTableEditor(-1);
    else if (action === "formatClean") runCleanAndUnslop();
  }

  document.addEventListener("keydown", (e) => {
    // 正在录制新快捷键
    if (state.recordingShortcutKey) {
      e.preventDefault();
      if (e.key === "Escape") {
        state.recordingShortcutKey = null;
        renderShortcutsList();
        return;
      }
      const combo = eventToCombo(e);
      if (!combo) return;
      const action = state.recordingShortcutKey;
      state.recordingShortcutKey = null;
      const nextShortcuts = { ...state.uiSettings.shortcuts, [action]: combo };
      saveUiSettings({ shortcuts: nextShortcuts }, false, false);
      return;
    }

    // 编辑区内置加粗/斜体快捷键
    if (document.activeElement === elEditor && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
      const lk = e.key.toLowerCase();
      if (lk === "b") { e.preventDefault(); wrapSelection("**", "**", "加粗文字"); return; }
      if (lk === "i") { e.preventDefault(); wrapSelection("*", "*", "斜体文字"); return; }
    }

    const combo = eventToCombo(e);
    if (!combo) return;
    const matched = Object.entries(state.uiSettings.shortcuts).find(([, v]) => v.toLowerCase() === combo.toLowerCase());
    if (matched) {
      e.preventDefault();
      runShortcutAction(matched[0]);
    }
  });

  function wrapSelection(prefix, suffix, placeholder) {
    const start = elEditor.selectionStart;
    const end = elEditor.selectionEnd;
    const val = elEditor.value;
    const sel = val.slice(start, end) || placeholder;
    elEditor.value = val.slice(0, start) + prefix + sel + suffix + val.slice(end);
    elEditor.selectionStart = start + prefix.length;
    elEditor.selectionEnd = start + prefix.length + sel.length;
    onEditorChanged();
  }

  // ==================== 一键排版整理 & 去 AI 味质检 ====================
  function runCleanAndUnslop() {
    if (!elEditor.value.trim()) return showToast("当前文档为空");
    let text = elEditor.value;
    // 保留代码块不动，仅整理正文
    const codeSlots = [];
    text = text.replace(/```[\s\S]*?```/g, (m) => {
      codeSlots.push(m);
      return `@@CODE_SLOT_${codeSlots.length - 1}@@`;
    });

    // 1. 中英文/数字之间自动补空格（盘古之白）
    text = text.replace(/([\u4e00-\u9fff])([A-Za-z0-9])/g, "$1 $2");
    text = text.replace(/([A-Za-z0-9])([\u4e00-\u9fff])/g, "$1 $2");
    // 2. 清理连续 3 个以上空行
    text = text.replace(/\n{3,}/g, "\n\n");
    // 3. 清理行尾多余空格（保留双空格强制换行）
    text = text.replace(/[ \t]+$/gm, "");

    text = text.replace(/@@CODE_SLOT_(\d+)@@/g, (_, i) => codeSlots[Number(i)]);

    // 4. 检测常见 AI 套话
    const slopWords = ["在当今时代", "总而言之", "综上所述", "值得注意的是", "不可或缺", "至关重要", "赋能", "见证了", "不仅如此", "显而易见"];
    const found = slopWords.filter((w) => text.includes(w));

    const changed = text !== elEditor.value;
    if (changed) {
      elEditor.value = text;
      onEditorChanged();
    }
    if (found.length) {
      showToast(`排版已整理；检出 ${found.length} 处疑似 AI 套话：${found.slice(0, 4).join("、")}`);
    } else {
      showToast(changed ? "已完成中英文排版整理，未检出常见 AI 套话！" : "排版已很规范，未检出常见 AI 套话！");
    }
  }

  // ==================== 工作区与文件树 ====================
  async function loadWorkspaces(selectPath = null) {
    const data = await api("/api/workspaces");
    state.workspaces = data.workspaces || [];
    state.recentFiles = data.recent_files || [];
    renderWorkspaceTabs();
    renderRecent();

    const target = state.workspaces.find((w) => selectPath && w.path === selectPath)
      || state.workspaces.find((w) => state.activeWorkspace && w.path === state.activeWorkspace.path)
      || state.workspaces.find((w) => w.exists)
      || state.workspaces[0];

    if (target) await selectWorkspace(target);
  }

  function renderWorkspaceTabs() {
    const box = $("workspace-tabs");
    box.innerHTML = "";
    state.workspaces.forEach((ws) => {
      const btn = document.createElement("button");
      btn.className = "ws-tab" + (state.activeWorkspace && state.activeWorkspace.path === ws.path ? " active" : "");
      btn.textContent = ws.name;
      btn.title = `${ws.name} (${ws.path})`;
      btn.onclick = () => selectWorkspace(ws);
      box.appendChild(btn);
    });
  }

  function renderRecent() {
    const block = $("recent-block");
    const list = $("recent-list");
    if (!state.recentFiles.length) { block.hidden = true; return; }
    block.hidden = false;
    list.innerHTML = "";
    state.recentFiles.slice(0, 6).forEach((rf) => {
      const row = document.createElement("div");
      row.className = "recent-item";
      row.title = rf.path;
      row.innerHTML = `<span class="tree-label" style="display:flex;align-items:center;gap:6px">${SVG_FILE}<span>${escapeHtml(rf.name)}</span></span><span class="recent-parent">${escapeHtml(rf.parent)}</span>`;
      row.onclick = () => openFile(rf.path, true);
      row.oncontextmenu = (e) => showFileContextMenu(e, { path: rf.path, name: rf.name, isTab: false });
      list.appendChild(row);
    });
  }

  async function selectWorkspace(ws) {
    state.activeWorkspace = ws;
    scheduleSaveSession({ lastWorkspacePath: ws.path });
    renderWorkspaceTabs();
    $("tree-title").textContent = `${ws.name} · ${ws.subtitle || ""}`;
    if (!ws.exists) {
      elTree.innerHTML = `<div class="toc-empty">目录不存在：${escapeHtml(ws.path)}</div>`;
      return;
    }
    elTree.innerHTML = `<div class="toc-empty">正在读取目录...</div>`;
    try {
      const data = await api(`/api/tree?workspace_path=${encodeURIComponent(ws.path)}`);
      elTree.innerHTML = "";
      if (!data.tree.length) {
        elTree.innerHTML = `<div class="toc-empty">该目录下暂无文档</div>`;
        return;
      }
      renderTreeNodes(data.tree, elTree, 0);
    } catch (e) {
      elTree.innerHTML = `<div class="toc-empty">读取失败：${escapeHtml(e.message)}</div>`;
    }
  }

  function renderTreeNodes(nodes, container, depth) {
    nodes.forEach((node) => {
      if (node.type === "dir") {
        const wrap = document.createElement("div");
        wrap.className = "tree-dir" + (depth === 0 ? " open" : "");
        const row = document.createElement("div");
        row.className = "tree-dir-row";
        row.innerHTML = `<span class="tree-caret">▶</span>${SVG_FOLDER}<span class="tree-label">${escapeHtml(node.name)}</span>`;
        row.onclick = () => wrap.classList.toggle("open");
        row.oncontextmenu = (e) => showFileContextMenu(e, { path: node.path, name: node.name, isDir: true, isTab: false });
        const children = document.createElement("div");
        children.className = "tree-children";
        renderTreeNodes(node.children || [], children, depth + 1);
        wrap.appendChild(row);
        wrap.appendChild(children);
        container.appendChild(wrap);
      } else {
        const row = document.createElement("div");
        row.className = "tree-file-row" + (state.currentFile && state.currentFile.path === node.path ? " active" : "");
        row.dataset.path = node.path;
        row.title = node.rel;
        row.innerHTML = `${SVG_FILE}<span class="tree-label">${escapeHtml(node.name)}</span>`;
        row.onclick = () => openFile(node.path);
        row.oncontextmenu = (e) => showFileContextMenu(e, { path: node.path, name: node.name, isTab: false });
        container.appendChild(row);
      }
    });
  }

  function highlightActiveTreeFile() {
    document.querySelectorAll(".tree-file-row").forEach((r) => {
      r.classList.toggle("active", Boolean(state.currentFile && r.dataset.path === state.currentFile.path));
    });
  }

  // ==================== 打开、保存与智能自动保存（含未命名草稿落盘 & 副本备份） ====================
  let autoSaveTimer = null;
  function scheduleAutoSave() {
    clearTimeout(autoSaveTimer);
    if (!state.uiSettings.enableAutoSave || !state.dirty) return;
    const ms = Math.max(1000, Number(state.uiSettings.autoSaveIntervalSec || 2) * 1000);
    autoSaveTimer = setTimeout(async () => {
      if (state.currentFile) {
        await saveCurrentFile(true);
      } else if (elEditor.value.trim()) {
        try {
          const res = await api("/api/file/autosave-draft", {
            method: "POST",
            body: JSON.stringify({ content: elEditor.value }),
          });
          if (res.ok && res.path) {
            state.currentFile = { path: res.path, name: res.name, content: elEditor.value };
            state.originalContent = elEditor.value;
            state.dirty = false;
            elBreadcrumb.textContent = res.name;
            elBreadcrumb.title = res.path;
            updateSaveBadge();
            scheduleSaveSession({ lastFilePath: res.path });
            showToast(`草稿已自动存至：${res.name}`);
          }
        } catch (_) {}
      }
    }, ms);
  }

  // ==================== 单窗口多标签页 & 右键文件菜单 ====================
  function normPath(p) {
    return String(p || "").replace(/\\/g, "/").toLowerCase();
  }

  function syncActiveTabBuffer() {
    if (!state.currentFile) return;
    const t = state.openTabs.find((x) => normPath(x.path) === normPath(state.currentFile.path));
    if (t) {
      t.content = elEditor.value;
      t.originalContent = state.originalContent;
      t.dirty = state.dirty;
    }
  }

  function persistTabsList() {
    scheduleSaveSession({ openTabs: state.openTabs.map((t) => t.path).slice(0, 15) });
  }

  function renderTabsBar() {
    const bar = $("tabs-bar");
    if (!bar) return;
    const isSingle = (state.uiSettings.multiFileMode || "tabs") === "single";
    if (state.quickMode || isSingle || state.openTabs.length <= 1) {
      bar.hidden = true;
      return;
    }
    bar.hidden = false;
    bar.innerHTML = "";
    state.openTabs.forEach((tab) => {
      const active = state.currentFile && normPath(state.currentFile.path) === normPath(tab.path);
      const el = document.createElement("div");
      el.className = "tab-item" + (active ? " active" : "");
      el.title = tab.path;
      el.innerHTML = `${tab.dirty ? '<span class="tab-dirty"></span>' : ""}<span class="tab-title">${escapeHtml(tab.name)}</span>`;
      const closeBtn = document.createElement("button");
      closeBtn.className = "tab-close";
      closeBtn.textContent = "×";
      closeBtn.title = "关闭标签";
      closeBtn.onclick = (e) => { e.stopPropagation(); closeTab(tab.path); };
      el.appendChild(closeBtn);
      el.onclick = () => switchToTab(tab.path);
      el.onauxclick = (e) => { if (e.button === 1) { e.preventDefault(); closeTab(tab.path); } };
      el.oncontextmenu = (e) => showFileContextMenu(e, { path: tab.path, name: tab.name, isTab: true });
      bar.appendChild(el);
    });
  }

  async function switchToTab(filePath) {
    if (state.currentFile && normPath(state.currentFile.path) === normPath(filePath)) return;
    syncActiveTabBuffer();
    if (state.dirty && state.currentFile && state.uiSettings.enableAutoSave) {
      await saveCurrentFile(true);
    }
    const tab = state.openTabs.find((t) => normPath(t.path) === normPath(filePath));
    if (!tab) return openFile(filePath, true);
    state.currentFile = { path: tab.path, name: tab.name, dir: tab.dir, content: tab.content };
    state.originalContent = tab.originalContent;
    state.dirty = tab.dirty;
    elEditor.value = tab.content;
    elBreadcrumb.textContent = tab.name;
    elBreadcrumb.title = tab.path;
    updateSaveBadge();
    highlightActiveTreeFile();
    renderTabsBar();
    scheduleSaveSession({ lastFilePath: tab.path });
    await renderPreview();
  }

  async function closeTab(filePath) {
    const idx = state.openTabs.findIndex((t) => normPath(t.path) === normPath(filePath));
    if (idx < 0) return;
    const closing = state.openTabs[idx];
    if (closing.dirty && state.currentFile && normPath(state.currentFile.path) === normPath(filePath)) {
      await saveCurrentFile(true);
    }
    state.openTabs.splice(idx, 1);
    persistTabsList();
    if (state.currentFile && normPath(state.currentFile.path) === normPath(filePath)) {
      if (state.openTabs.length) {
        const next = state.openTabs[Math.max(0, idx - 1)];
        await switchToTab(next.path);
      } else {
        state.currentFile = null;
        state.originalContent = "";
        state.dirty = false;
        elEditor.value = "";
        elBreadcrumb.textContent = "未打开文件";
        updateSaveBadge();
        renderTabsBar();
      }
    } else {
      renderTabsBar();
    }
  }

  function showFileContextMenu(e, target) {
    e.preventDefault();
    e.stopPropagation();
    state.contextTarget = target;
    const menu = $("file-context-menu");
    $("ctx-close-tab").hidden = !target.isTab;
    menu.querySelector('[data-ctx="open"]').hidden = Boolean(target.isDir);
    menu.hidden = false;
    const x = Math.min(e.clientX, window.innerWidth - 205);
    const y = Math.min(e.clientY, window.innerHeight - 180);
    menu.style.left = `${Math.max(8, x)}px`;
    menu.style.top = `${Math.max(8, y)}px`;
  }

  function hideFileContextMenu() {
    $("file-context-menu").hidden = true;
  }

  $("file-context-menu").querySelectorAll("button").forEach((btn) => {
    btn.onclick = async (e) => {
      e.stopPropagation();
      const t = state.contextTarget;
      hideFileContextMenu();
      if (!t) return;
      const act = btn.dataset.ctx;
      if (act === "open") {
        await openFile(t.path, true);
      } else if (act === "reveal") {
        try {
          await api("/api/reveal", { method: "POST", body: JSON.stringify({ path: t.path }) });
        } catch (err) {
          showToast(`定位失败：${err.message}`);
        }
      } else if (act === "copy-path") {
        try { await navigator.clipboard.writeText(t.path); showToast("已复制完整路径"); } catch (_) {}
      } else if (act === "copy-name") {
        try { await navigator.clipboard.writeText(t.name); showToast("已复制文件名"); } catch (_) {}
      } else if (act === "close-tab") {
        await closeTab(t.path);
      }
    };
  });

  elBreadcrumb.oncontextmenu = (e) => {
    if (state.currentFile) showFileContextMenu(e, { path: state.currentFile.path, name: state.currentFile.name, isTab: false });
  };

  async function openFile(filePath, register = false) {
    syncActiveTabBuffer();
    if (state.dirty && state.currentFile) await saveCurrentFile(true);

    const existing = state.openTabs.find((t) => normPath(t.path) === normPath(filePath));
    if (existing && (state.uiSettings.multiFileMode || "tabs") === "tabs") {
      return switchToTab(existing.path);
    }

    try {
      const data = await api(`/api/file?path=${encodeURIComponent(filePath)}&register=${register ? "true" : "false"}`);
      state.currentFile = data;
      state.originalContent = data.content;
      state.dirty = false;
      elEditor.value = data.content;
      elBreadcrumb.textContent = data.name;
      elBreadcrumb.title = data.path;
      document.title = "DeskMD";

      const tabEntry = { path: data.path, name: data.name, dir: data.dir, content: data.content, originalContent: data.content, dirty: false };
      if ((state.uiSettings.multiFileMode || "tabs") === "single") {
        state.openTabs = [tabEntry];
      } else {
        state.openTabs = state.openTabs.filter((t) => normPath(t.path) !== normPath(data.path));
        state.openTabs.push(tabEntry);
      }
      persistTabsList();
      updateSaveBadge();
      highlightActiveTreeFile();
      renderTabsBar();
      updateCursorStats();
      scheduleSaveSession({ lastFilePath: data.path });
      await renderPreview();
    } catch (e) {
      showToast(`打开失败：${e.message}`);
    }
  }

  async function saveCurrentFile(silent = false) {
    if (!state.currentFile) {
      if (!elEditor.value.trim()) {
        if (!silent) showToast("当前内容为空");
        return;
      }
      const res = await api("/api/file/save-as", {
        method: "POST",
        body: JSON.stringify({ content: elEditor.value }),
      });
      if (!res.cancelled && res.path) {
        state.currentFile = { path: res.path, name: res.name, content: elEditor.value };
        state.originalContent = elEditor.value;
        state.dirty = false;
        elBreadcrumb.textContent = res.name;
        elBreadcrumb.title = res.path;
        updateSaveBadge();
        scheduleSaveSession({ lastFilePath: res.path });
        showToast(`已保存至：${res.name}`);
      }
      return;
    }
    try {
      const res = await api("/api/file", {
        method: "POST",
        body: JSON.stringify({ path: state.currentFile.path, content: elEditor.value }),
      });
      state.originalContent = elEditor.value;
      state.dirty = false;
      updateSaveBadge();
      if (!silent) showToast(res.backup_path ? "已保存并同步副本备份" : "已保存到本地原文件");
    } catch (e) {
      showToast(`保存失败：${e.message}`);
    }
  }

  function updateSaveBadge() {
    if (!state.currentFile) { elSaveBadge.hidden = true; return; }
    elSaveBadge.hidden = false;
    elSaveBadge.textContent = state.dirty ? "未保存" : "已保存";
    elSaveBadge.className = "save-badge " + (state.dirty ? "dirty" : "saved");
  }

  // ==================== 全局秒搜 ====================
  let searchTimer = null;
  elSearch.addEventListener("input", () => {
    const q = elSearch.value.trim();
    $("btn-clear-search").hidden = !q;
    clearTimeout(searchTimer);
    if (!q) { elSearchResults.hidden = true; elTreePanel.hidden = false; return; }
    searchTimer = setTimeout(() => runSearch(q), 180);
  });
  $("btn-clear-search").onclick = () => {
    elSearch.value = "";
    $("btn-clear-search").hidden = true;
    elSearchResults.hidden = true;
    elTreePanel.hidden = false;
  };

  async function runSearch(q) {
    if (!state.activeWorkspace) return;
    elTreePanel.hidden = true;
    elSearchResults.hidden = false;
    elSearchResults.innerHTML = `<div class="toc-empty">搜索中...</div>`;
    try {
      const data = await api(`/api/search?workspace_path=${encodeURIComponent(state.activeWorkspace.path)}&q=${encodeURIComponent(q)}`);
      if (!data.results.length) {
        elSearchResults.innerHTML = `<div class="toc-empty">未找到包含“${escapeHtml(q)}”的文档</div>`;
        return;
      }
      elSearchResults.innerHTML = `<div class="panel-title" style="padding:2px 4px 8px">找到 ${data.count} 篇文档</div>`;
      const terms = q.split(/\s+/).filter(Boolean);
      data.results.forEach((item) => {
        const card = document.createElement("div");
        card.className = "search-card";
        const snips = (item.snippets || []).map((s) => `<div class="search-snippet">L${s.line}: ${highlightTerms(escapeHtml(s.text), terms)}</div>`).join("");
        card.innerHTML = `<div class="search-card-title">${highlightTerms(escapeHtml(item.name), terms)}</div><div class="search-card-rel">${escapeHtml(item.rel)}</div>${snips}`;
        card.onclick = () => openFile(item.path);
        elSearchResults.appendChild(card);
      });
    } catch (e) {
      elSearchResults.innerHTML = `<div class="toc-empty">搜索出错：${escapeHtml(e.message)}</div>`;
    }
  }

  function highlightTerms(html, terms) {
    let out = html;
    terms.forEach((t) => {
      const esc = t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      out = out.replace(new RegExp(`(${esc})`, "gi"), "<mark>$1</mark>");
    });
    return out;
  }

  // ==================== 基于 marked.lexer + 镜像层折行测量的像素级精确指向定位与同步滚动 ====================
  function mapMarkdownSourceBlocks(md) {
    // 优先使用 marked.lexer 精确对齐每个顶层 token 的真实起止行号（消除正则误判偏差）
    if (window.marked && typeof window.marked.lexer === "function") {
      try {
        const tokens = window.marked.lexer(md);
        const blocks = [];
        let cursorLine = 1;
        for (const tok of tokens) {
          const raw = tok.raw || "";
          const nlCount = (raw.match(/\n/g) || []).length;
          if (tok.type === "space" || tok.type === "def") {
            cursorLine += nlCount;
            continue;
          }
          const start = cursorLine;
          const trimmedLines = raw.replace(/\n+$/, "").split("\n").length;
          const end = start + Math.max(0, trimmedLines - 1);
          blocks.push({ start, end });
          cursorLine += nlCount;
        }
        if (blocks.length) return blocks;
      } catch (_) {}
    }
    // 兜底按空行分段
    const lines = md.split(/\r?\n/);
    const blocks = [];
    let i = 0;
    while (i < lines.length) {
      if (!lines[i].trim()) { i++; continue; }
      const start = i + 1;
      while (i < lines.length && lines[i].trim()) i++;
      blocks.push({ start, end: i });
    }
    return blocks;
  }

  let mirrorEl = null;
  function ensureMirrorLineRects() {
    const val = elEditor.value;
    const width = elEditor.clientWidth;
    const key = `${width}:${val.length}:${val.slice(0, 64)}:${val.slice(-64)}`;
    if (state.mirrorCacheKey === key && state.mirrorLineRects.length) return state.mirrorLineRects;
    if (!mirrorEl) {
      mirrorEl = document.createElement("div");
      mirrorEl.className = "editor-mirror";
      document.body.appendChild(mirrorEl);
    }
    const cs = getComputedStyle(elEditor);
    mirrorEl.style.width = `${width}px`;
    mirrorEl.style.fontFamily = cs.fontFamily;
    mirrorEl.style.fontSize = cs.fontSize;
    mirrorEl.style.lineHeight = cs.lineHeight;
    mirrorEl.style.padding = cs.padding;
    mirrorEl.style.tabSize = cs.tabSize;

    const lines = val.split("\n");
    const frag = document.createDocumentFragment();
    for (let i = 0; i < lines.length; i++) {
      const div = document.createElement("div");
      div.textContent = lines[i] === "" ? "\u200b" : lines[i];
      frag.appendChild(div);
    }
    mirrorEl.innerHTML = "";
    mirrorEl.appendChild(frag);

    const rects = [];
    const children = mirrorEl.children;
    for (let i = 0; i < children.length; i++) {
      const c = children[i];
      rects.push({ line: i + 1, top: c.offsetTop, bottom: c.offsetTop + c.offsetHeight });
    }
    state.mirrorLineRects = rects;
    state.mirrorCacheKey = key;
    return rects;
  }

  function pixelYToExactLogicalLine(yInScrollContent) {
    const rects = ensureMirrorLineRects();
    if (!rects.length) return 1;
    let lo = 0, hi = rects.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const r = rects[mid];
      if (yInScrollContent < r.top) hi = mid - 1;
      else if (yInScrollContent > r.bottom) lo = mid + 1;
      else return r.line;
    }
    return rects[Math.min(rects.length - 1, Math.max(0, lo))].line;
  }

  function logicalLineToPixelTop(lineNo) {
    const rects = ensureMirrorLineRects();
    if (!rects.length) return 0;
    const idx = Math.min(rects.length - 1, Math.max(0, lineNo - 1));
    return rects[idx].top;
  }

  function annotatePreviewBlocks(md) {
    const srcBlocks = mapMarkdownSourceBlocks(md);
    const domBlocks = Array.from(elPreview.children);
    const n = Math.min(srcBlocks.length, domBlocks.length);
    for (let idx = 0; idx < domBlocks.length; idx++) {
      const el = domBlocks[idx];
      const mapped = idx < n ? srcBlocks[idx] : srcBlocks[srcBlocks.length - 1];
      if (!mapped) continue;
      el.dataset.lineStart = String(mapped.start);
      el.dataset.lineEnd = String(mapped.end);
      el.onclick = (e) => {
        if (e.target.closest("button, a, input, summary")) return;
        if (!state.uiSettings.enableLiveSpotlight) return;
        jumpEditorToLine(mapped.start);
        spotlightByLine(mapped.start, false);
      };
    }
  }

  function clearSpotlight() {
    elPreview.querySelectorAll(".spotlight-active").forEach((n) => n.classList.remove("spotlight-active"));
    state.lastSpotlightLine = -1;
  }

  function findPreviewElementForLine(lineNo) {
    const nodes = Array.from(elPreview.children).filter((n) => n.dataset.lineStart);
    if (!nodes.length) return null;
    for (const n of nodes) {
      const s = Number(n.dataset.lineStart);
      const e = Number(n.dataset.lineEnd);
      if (lineNo >= s && lineNo <= e) return n;
    }
    let best = nodes[0];
    for (const n of nodes) {
      if (Number(n.dataset.lineStart) <= lineNo) best = n;
      else break;
    }
    return best;
  }

  function spotlightByLine(lineNo, scrollIntoView = true) {
    if (!state.uiSettings.enableLiveSpotlight || state.view !== "split") return;
    if (lineNo === state.lastSpotlightLine) return;
    state.lastSpotlightLine = lineNo;
    const target = findPreviewElementForLine(lineNo);
    elPreview.querySelectorAll(".spotlight-active").forEach((n) => n.classList.remove("spotlight-active"));
    if (!target) return;
    target.classList.add("spotlight-active");
    if (scrollIntoView) {
      const paneRect = elPreviewPane.getBoundingClientRect();
      const tRect = target.getBoundingClientRect();
      if (tRect.top < paneRect.top + 36 || tRect.bottom > paneRect.bottom - 36) {
        isSyncingScroll = true;
        target.scrollIntoView({ behavior: "smooth", block: "center" });
        clearTimeout(syncUnlockTimer);
        syncUnlockTimer = setTimeout(() => { isSyncingScroll = false; }, 220);
      }
    }
  }

  function jumpEditorToLine(lineNo) {
    const lines = elEditor.value.split("\n");
    const clamped = Math.max(1, Math.min(lineNo, lines.length));
    let pos = 0;
    for (let i = 0; i < clamped - 1; i++) pos += lines[i].length + 1;
    elEditor.focus();
    elEditor.setSelectionRange(pos, pos + (lines[clamped - 1] || "").length);
    const targetY = logicalLineToPixelTop(clamped);
    isSyncingScroll = true;
    elEditor.scrollTop = Math.max(0, targetY - 80);
    clearTimeout(syncUnlockTimer);
    syncUnlockTimer = setTimeout(() => { isSyncingScroll = false; }, 160);
    updateCursorStats();
  }

  // 行锚定双向同步滚动（消除图片/表格/流程图高度差带来的漂移）
  let isSyncingScroll = false;
  let syncUnlockTimer = null;

  elEditor.addEventListener("scroll", () => {
    scheduleSaveSession({ editorScrollTop: Math.round(elEditor.scrollTop) });
    if (!state.uiSettings.enableSyncScroll || isSyncingScroll || state.view !== "split") return;
    const topLine = pixelYToExactLogicalLine(elEditor.scrollTop + 26);
    const targetEl = findPreviewElementForLine(topLine);
    isSyncingScroll = true;
    if (targetEl) {
      const desired = Math.max(0, targetEl.offsetTop - 16);
      elPreviewPane.scrollTop = desired;
    } else {
      const ratio = elEditor.scrollTop / Math.max(1, elEditor.scrollHeight - elEditor.clientHeight);
      elPreviewPane.scrollTop = ratio * Math.max(0, elPreviewPane.scrollHeight - elPreviewPane.clientHeight);
    }
    clearTimeout(syncUnlockTimer);
    syncUnlockTimer = setTimeout(() => { isSyncingScroll = false; }, 90);
  });

  elPreviewPane.addEventListener("scroll", () => {
    scheduleSaveSession({ previewScrollTop: Math.round(elPreviewPane.scrollTop) });
    if (!state.uiSettings.enableSyncScroll || isSyncingScroll || state.view !== "split") return;
    const nodes = Array.from(elPreview.children).filter((n) => n.dataset.lineStart);
    const curTop = elPreviewPane.scrollTop + 28;
    let matchedLine = 1;
    for (const n of nodes) {
      if (n.offsetTop <= curTop) matchedLine = Number(n.dataset.lineStart);
      else break;
    }
    isSyncingScroll = true;
    elEditor.scrollTop = Math.max(0, logicalLineToPixelTop(matchedLine) - 22);
    clearTimeout(syncUnlockTimer);
    syncUnlockTimer = setTimeout(() => { isSyncingScroll = false; }, 90);
  });

  // 鼠标指向 Markdown 某行（基于精确折行镜像层，零偏移！）
  elEditor.addEventListener("mousemove", (e) => {
    if (!state.uiSettings.enableLiveSpotlight || state.view !== "split") return;
    const rect = elEditor.getBoundingClientRect();
    const yInContent = e.clientY - rect.top + elEditor.scrollTop;
    const exactLine = pixelYToExactLogicalLine(yInContent);
    spotlightByLine(exactLine, false);
  });

  function updateCursorStats() {
    const val = elEditor.value;
    const pos = elEditor.selectionStart || 0;
    const before = val.slice(0, pos);
    const lines = before.split("\n");
    const row = lines.length;
    const col = (lines[lines.length - 1] || "").length + 1;
    const cleanLen = val.replace(/\s+/g, "").length;
    const mins = Math.max(1, Math.ceil(cleanLen / 400));
    $("stat-cursor").textContent = `行 ${row} · 列 ${col}`;
    $("stat-words").textContent = `${cleanLen} 字`;
    $("stat-readtime").textContent = `约 ${mins} 分钟阅读`;
    elWordCount.textContent = `${cleanLen} 字`;
    return row;
  }

  ["click", "keyup"].forEach((ev) => {
    elEditor.addEventListener(ev, () => {
      const row = updateCursorStats();
      spotlightByLine(row, true);
      if (state.uiSettings.enableTypewriter) {
        const lineH = parseFloat(getComputedStyle(elEditor).lineHeight) || 25.2;
        elEditor.scrollTop = Math.max(0, row * lineH - elEditor.clientHeight * 0.45);
      }
    });
  });

  // ==================== Markdown 渲染 ====================
  function preprocessMath(md) {
    const blocks = [];
    let text = md.replace(/\$\$([\s\S]+?)\$\$/g, (_, expr) => {
      const idx = blocks.length;
      blocks.push({ display: true, expr: expr.trim() });
      return `@@MATH_BLOCK_${idx}@@`;
    });
    text = text.replace(/(?<!\$)\$(?!\$)([^\n$]+?)(?<!\$)\$(?!\$)/g, (_, expr) => {
      const idx = blocks.length;
      blocks.push({ display: false, expr: expr.trim() });
      return `@@MATH_INLINE_${idx}@@`;
    });
    return { text, blocks };
  }

  function restoreMath(html, blocks) {
    return html.replace(/@@MATH_(BLOCK|INLINE)_(\d+)@@/g, (_, kind, idxStr) => {
      const item = blocks[Number(idxStr)];
      if (!item) return "";
      if (window.katex) {
        try { return window.katex.renderToString(item.expr, { displayMode: item.display, throwOnError: false }); } catch (_) {}
      }
      return item.display ? `<pre>${escapeHtml(item.expr)}</pre>` : `<code>${escapeHtml(item.expr)}</code>`;
    });
  }

  function renderMarkdownToHtml(md) {
    // 1. 预处理小众玩法语法：==荧光高亮==、[[progress:75% 标签]]、[[badge:green:文字]]
    let pre = md.replace(/\[\[progress:(\d{1,3})%?\s*([^\]]*)\]\]/g, (_, pct, label) => {
      const p = Math.min(100, Math.max(0, Number(pct)));
      const title = (label || "当前进度").trim();
      return `<div class="md-progress-wrap"><div class="md-progress-head"><span>${escapeHtml(title)}</span><span>${p}%</span></div><div class="md-progress-track"><div class="md-progress-fill" style="width:${p}%"></div></div></div>`;
    });
    pre = pre.replace(/\[\[badge:(blue|green|amber|red):([^\]]+)\]\]/g, (_, color, text) => {
      return `<span class="md-badge md-badge-${color}">${escapeHtml(text.trim())}</span>`;
    });

    const { text, blocks } = preprocessMath(pre);
    let html = "";
    if (window.marked) {
      window.marked.setOptions({ gfm: true, breaks: true });
      html = window.marked.parse(text);
    } else {
      html = `<p>${escapeHtml(text).replace(/\n\n+/g, "</p><p>").replace(/\n/g, "<br/>")}</p>`;
    }
    html = restoreMath(html, blocks);
    // 2. 渲染 ==荧光高亮==（避开 code 标签内）
    html = html.replace(/==([^=\n<]+)==/g, '<mark class="md-hl">$1</mark>');
    return html;
  }

  function extractMarkdownTables(md) {
    const lines = md.split(/\r?\n/);
    const tables = [];
    let i = 0;
    while (i < lines.length) {
      if (lines[i].includes("|") && i + 1 < lines.length && /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[i + 1])) {
        const start = i;
        let end = i + 2;
        while (end < lines.length && lines[end].includes("|") && lines[end].trim() !== "") end++;
        tables.push({ startLine: start, endLine: end - 1, raw: lines.slice(start, end).join("\n") });
        i = end;
      } else { i++; }
    }
    return tables;
  }

  async function renderPreview() {
    const md = elEditor.value;
    updateCursorStats();
    if (!state.currentFile && !md.trim()) return;

    // 按需懒加载 KaTeX（仅含数学公式时加载）
    if (/(?:\$\$[\s\S]+?\$\$|(?<!\$)\$(?!\$)[^\n$]+?\$)/.test(md) && !window.katex) {
      await ensureScript("/static/vendor/katex.min.js", () => Boolean(window.katex));
    }

    state.tableBlocks = extractMarkdownTables(md);
    elPreview.innerHTML = renderMarkdownToHtml(md);

    if (state.currentFile) {
      elPreview.querySelectorAll("img").forEach((img) => {
        const rawSrc = img.getAttribute("src") || "";
        if (rawSrc && !/^(https?:|data:|\/api\/)/i.test(rawSrc)) {
          img.src = `/api/asset?md_path=${encodeURIComponent(state.currentFile.path)}&rel=${encodeURIComponent(rawSrc)}`;
        }
      });
    }

    const mermaidNodes = [];
    elPreview.querySelectorAll("pre code").forEach((codeEl) => {
      const cls = codeEl.className || "";
      if (cls.includes("language-mermaid")) {
        const box = document.createElement("div");
        box.className = "mermaid-box";
        const mDiv = document.createElement("div");
        mDiv.className = "mermaid";
        mDiv.textContent = codeEl.textContent;
        box.appendChild(mDiv);
        codeEl.parentElement.replaceWith(box);
        mermaidNodes.push(mDiv);
      } else if (window.hljs) {
        try { window.hljs.highlightElement(codeEl); } catch (_) {}
      }
    });

    if (mermaidNodes.length) {
      await ensureScript("/static/vendor/mermaid.min.js", () => Boolean(window.mermaid));
      if (window.mermaid) {
        try {
          const isDark = document.documentElement.getAttribute("data-theme") === "dark";
          window.mermaid.initialize({ startOnLoad: false, theme: isDark ? "dark" : "default" });
          await window.mermaid.run({ nodes: mermaidNodes });
        } catch (_) {}
      }
    }

    elPreview.querySelectorAll("table").forEach((tbl, idx) => {
      const wrap = document.createElement("div");
      wrap.className = "table-wrap";
      tbl.parentNode.insertBefore(wrap, tbl);
      wrap.appendChild(tbl);
      const btn = document.createElement("button");
      btn.className = "table-edit-trigger";
      btn.textContent = "可视化编辑表格";
      btn.onclick = () => openTableEditor(idx);
      wrap.appendChild(btn);
    });

    // 渲染 GitHub/Obsidian 风格 Callout 提示卡片 (> [!TIP] / [!NOTE] / [!WARNING] / [!IMPORTANT])
    const CALLOUT_META = {
      TIP: { cls: "md-callout-tip", title: "提示 · TIP" },
      NOTE: { cls: "md-callout-note", title: "说明 · NOTE" },
      WARNING: { cls: "md-callout-warning", title: "注意 · WARNING" },
      IMPORTANT: { cls: "md-callout-important", title: "重点 · IMPORTANT" },
    };
    elPreview.querySelectorAll("blockquote").forEach((bq) => {
      const firstP = bq.querySelector("p");
      if (!firstP) return;
      const m = firstP.innerHTML.match(/^\[!(TIP|NOTE|WARNING|IMPORTANT)\](?:<br\s*\/?>|\s+)?([\s\S]*)$/i);
      if (!m) return;
      const key = m[1].toUpperCase();
      const meta = CALLOUT_META[key];
      const card = document.createElement("div");
      card.className = `md-callout ${meta.cls}`;
      firstP.innerHTML = m[2] || "";
      card.innerHTML = `<div class="md-callout-title">${meta.title}</div>`;
      while (bq.firstChild) card.appendChild(bq.firstChild);
      bq.replaceWith(card);
    });

    // 预览区任务清单复选框可交互勾选并回写 Markdown 原文！
    const checkboxes = Array.from(elPreview.querySelectorAll('li input[type="checkbox"]'));
    checkboxes.forEach((cb, cbIdx) => {
      cb.disabled = false;
      cb.onclick = (e) => {
        e.stopPropagation();
        let seen = 0;
        const updated = elEditor.value.replace(/^(\s*[-*+]\s+\[)([ xX])(\])/gm, (full, p1, mark, p3) => {
          if (seen++ === cbIdx) return `${p1}${cb.checked ? "x" : " "}${p3}`;
          return full;
        });
        if (updated !== elEditor.value) {
          elEditor.value = updated;
          onEditorChanged();
        }
      };
    });

    // 预览区链接安全拦截：外部链接交系统浏览器打开（不劫持 DeskMD 窗口），相对 .md/.txt 链接直接在软件内跳转打开！
    elPreview.querySelectorAll("a[href]").forEach((a) => {
      const rawHref = (a.getAttribute("href") || "").trim();
      if (!rawHref) return;
      a.onclick = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (rawHref.startsWith("#")) {
          const id = decodeURIComponent(rawHref.slice(1));
          const target = elPreview.querySelector(`[id="${CSS.escape(id)}"]`) || Array.from(elPreview.querySelectorAll("h1,h2,h3,h4")).find((h) => h.textContent.trim() === id);
          if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
          return;
        }
        if (/^(https?:|mailto:)/i.test(rawHref)) {
          try {
            await api("/api/open-external-url", { method: "POST", body: JSON.stringify({ url: rawHref }) });
          } catch (_) {
            window.open(rawHref, "_blank");
          }
          return;
        }
        if (state.currentFile) {
          try {
            const res = await api("/api/resolve-link", {
              method: "POST",
              body: JSON.stringify({ md_path: state.currentFile.path, href: rawHref }),
            });
            if (res.ok && res.path) {
              if (res.is_dir) {
                await api("/api/reveal", { method: "POST", body: JSON.stringify({ path: res.path }) });
              } else {
                await openFile(res.path, true);
              }
            }
          } catch (err) {
            showToast(`无法打开链接：${err.message}`);
          }
        }
      };
    });

    annotatePreviewBlocks(md);
    buildToc();
  }

  function buildToc() {
    const headings = Array.from(elPreview.querySelectorAll("h1, h2, h3, h4"));
    if (!headings.length) {
      elToc.innerHTML = `<div class="toc-empty">当前文档暂无标题大纲</div>`;
      return;
    }
    elToc.innerHTML = "";
    headings.forEach((h, idx) => {
      h.id = `heading-${idx}`;
      const level = Number(h.tagName.substring(1));
      const a = document.createElement("a");
      a.className = `toc-item toc-l${level}`;
      a.textContent = h.textContent;
      a.title = h.textContent;
      a.onclick = (e) => {
        e.preventDefault();
        h.scrollIntoView({ behavior: "smooth", block: "start" });
        document.querySelectorAll(".toc-item").forEach((n) => n.classList.remove("active"));
        a.classList.add("active");
      };
      elToc.appendChild(a);
    });
  }

  // ==================== 表格可视化编辑器 ====================
  function parseTableMarkdown(raw) {
    const lines = raw.trim().split(/\r?\n/).filter((l) => l.trim());
    const parseRow = (line) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
    const header = parseRow(lines[0] || "| 列1 | 列2 |");
    const rows = lines.slice(2).map((l) => {
      const cells = parseRow(l);
      while (cells.length < header.length) cells.push("");
      return cells.slice(0, header.length);
    });
    return { header, rows };
  }

  function serializeTableMarkdown(data) {
    const esc = (s) => String(s || "").replace(/\|/g, "\\|").trim();
    return [
      `| ${data.header.map(esc).join(" | ")} |`,
      `| ${data.header.map(() => "---").join(" | ")} |`,
      ...data.rows.map((r) => `| ${r.map(esc).join(" | ")} |`),
    ].join("\n");
  }

  function openTableEditor(tableIdx) {
    state.editingTableIndex = tableIdx;
    state.editingTableData = (tableIdx >= 0 && state.tableBlocks[tableIdx])
      ? parseTableMarkdown(state.tableBlocks[tableIdx].raw)
      : { header: ["维度", "方案 A", "方案 B"], rows: [["适用场景", "日常快速整理", "深度排版输出"], ["推荐度", "★★★★☆", "★★★★★"]] };
    renderTableEditorGrid();
    $("table-modal").hidden = false;
  }

  function renderTableEditorGrid() {
    const d = state.editingTableData;
    const grid = $("table-editor-grid");
    const tbl = document.createElement("table");
    const thead = document.createElement("thead");
    const htr = document.createElement("tr");
    d.header.forEach((cell, cIdx) => {
      const th = document.createElement("th");
      const inp = document.createElement("input");
      inp.value = cell;
      inp.oninput = () => { d.header[cIdx] = inp.value; };
      th.appendChild(inp);
      htr.appendChild(th);
    });
    thead.appendChild(htr);
    tbl.appendChild(thead);
    const tbody = document.createElement("tbody");
    d.rows.forEach((row, rIdx) => {
      const tr = document.createElement("tr");
      row.forEach((cell, cIdx) => {
        const td = document.createElement("td");
        const inp = document.createElement("input");
        inp.value = cell;
        inp.oninput = () => { d.rows[rIdx][cIdx] = inp.value; };
        td.appendChild(inp);
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    tbl.appendChild(tbody);
    grid.innerHTML = "";
    grid.appendChild(tbl);
  }

  $("tbl-add-row").onclick = () => { state.editingTableData.rows.push(state.editingTableData.header.map(() => "")); renderTableEditorGrid(); };
  $("tbl-add-col").onclick = () => { state.editingTableData.header.push(`列${state.editingTableData.header.length + 1}`); state.editingTableData.rows.forEach((r) => r.push("")); renderTableEditorGrid(); };
  $("tbl-del-row").onclick = () => { if (state.editingTableData.rows.length > 1) { state.editingTableData.rows.pop(); renderTableEditorGrid(); } };
  $("tbl-del-col").onclick = () => { if (state.editingTableData.header.length > 1) { state.editingTableData.header.pop(); state.editingTableData.rows.forEach((r) => r.pop()); renderTableEditorGrid(); } };
  $("tbl-apply").onclick = () => {
    const newMd = serializeTableMarkdown(state.editingTableData);
    if (state.editingTableIndex >= 0 && state.tableBlocks[state.editingTableIndex]) {
      const blk = state.tableBlocks[state.editingTableIndex];
      const lines = elEditor.value.split(/\r?\n/);
      lines.splice(blk.startLine, blk.endLine - blk.startLine + 1, ...newMd.split("\n"));
      elEditor.value = lines.join("\n");
    } else {
      insertAtCursor(`\n${newMd}\n\n`);
    }
    onEditorChanged();
    $("table-modal").hidden = true;
    showToast("表格已写回 Markdown");
  };
  $("tbl-cancel").onclick = $("btn-close-table-modal").onclick = () => { $("table-modal").hidden = true; };
  $("btn-insert-table").onclick = () => openTableEditor(-1);

  // ==================== 粘图存本地相对路径 ====================
  elEditor.addEventListener("paste", async (e) => {
    const items = Array.from((e.clipboardData || {}).items || []);
    const imgItem = items.find((it) => it.type && it.type.startsWith("image/"));
    if (!imgItem) return;
    e.preventDefault();
    if (!state.currentFile) return showToast("请先打开或新建一个文档再粘贴截图");
    const file = imgItem.getAsFile();
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        showToast("正在保存截图到本地 assets/ ...");
        const res = await api("/api/upload-image", {
          method: "POST",
          body: JSON.stringify({ md_path: state.currentFile.path, filename: file.name || "screenshot.png", data_url: reader.result }),
        });
        insertAtCursor(`![截图](${res.rel_path})`);
        onEditorChanged();
        showToast(`截图已存入 ${res.rel_path}`);
      } catch (err) {
        showToast(`保存截图失败：${err.message}`);
      }
    };
    reader.readAsDataURL(file);
  });

  function insertAtCursor(snippet) {
    const start = elEditor.selectionStart;
    const end = elEditor.selectionEnd;
    elEditor.value = elEditor.value.slice(0, start) + snippet + elEditor.value.slice(end);
    elEditor.selectionStart = elEditor.selectionEnd = start + snippet.length;
    elEditor.focus();
  }

  let renderTimer = null;
  function onEditorChanged() {
    state.dirty = elEditor.value !== state.originalContent;
    syncActiveTabBuffer();
    updateSaveBadge();
    renderTabsBar();
    scheduleAutoSave();
    clearTimeout(renderTimer);
    renderTimer = setTimeout(renderPreview, 110);
  }
  elEditor.addEventListener("input", onEditorChanged);

  // ==================== 公众号富文本内联复制 & 导出 ====================
  const SKIN_INLINE = {
    "business-blue": {
      wrap: "font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;font-size:15px;line-height:1.8;color:#222;",
      h1: "font-size:22px;font-weight:700;color:#1e3a8a;border-bottom:2px solid #2563eb;padding-bottom:8px;margin:20px 0 14px;",
      h2: "font-size:18px;font-weight:700;color:#1e40af;border-left:4px solid #2563eb;padding-left:10px;margin:22px 0 12px;",
      h3: "font-size:16px;font-weight:700;color:#1f2937;margin:16px 0 8px;",
      blockquote: "margin:14px 0;padding:10px 14px;border-left:4px solid #2563eb;background:#eff6ff;color:#334155;border-radius:0 6px 6px 0;",
      strong: "color:#1d4ed8;font-weight:700;",
    },
    "warm-paper": {
      wrap: "font-family:'Songti SC','PingFang SC','Microsoft YaHei',serif;font-size:15.5px;line-height:1.85;color:#2f2a24;background:#fbf8f1;padding:16px;border-radius:8px;",
      h1: "font-size:22px;font-weight:700;color:#6b4423;border-bottom:1.5px solid #d6c3a5;padding-bottom:8px;margin:18px 0 14px;",
      h2: "font-size:18px;font-weight:700;color:#8c5319;border-bottom:1px dashed #e2d5bf;padding-bottom:6px;margin:22px 0 12px;",
      h3: "font-size:16px;font-weight:700;color:#6b4423;margin:16px 0 8px;",
      blockquote: "margin:14px 0;padding:10px 14px;border-left:4px solid #b7791f;background:#f4ecdc;color:#5c4938;border-radius:0 6px 6px 0;",
      strong: "color:#8c5319;font-weight:700;",
    },
    "geek-code": {
      wrap: "font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;font-size:15px;line-height:1.8;color:#1f2937;",
      h1: "font-size:22px;font-weight:700;color:#0f172a;border-bottom:2px solid #06b6d4;padding-bottom:8px;margin:18px 0 14px;",
      h2: "font-size:17px;font-weight:700;color:#38bdf8;background:#0f172a;display:inline-block;padding:4px 12px;border-radius:6px;margin:22px 0 12px;",
      h3: "font-size:16px;font-weight:700;color:#0e7490;margin:16px 0 8px;",
      blockquote: "margin:14px 0;padding:10px 14px;border-left:4px solid #06b6d4;background:#ecfeff;color:#155e75;border-radius:0 6px 6px 0;",
      strong: "color:#0284c7;font-weight:700;",
    },
    "fresh-mag": {
      wrap: "font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;font-size:15px;line-height:1.82;color:#262626;",
      h1: "font-size:22px;font-weight:700;color:#14532d;border-bottom:2px solid #16a34a;padding-bottom:8px;margin:18px 0 14px;",
      h2: "font-size:18px;font-weight:700;color:#166534;border-left:4px solid #22c55e;padding-left:10px;margin:22px 0 12px;",
      h3: "font-size:16px;font-weight:700;color:#15803d;margin:16px 0 8px;",
      blockquote: "margin:14px 0;padding:10px 14px;border-left:4px solid #22c55e;background:#f0fdf4;color:#166534;border-radius:0 6px 6px 0;",
      strong: "color:#15803d;font-weight:700;",
    },
    "xhs-card": {
      wrap: "font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;font-size:15px;line-height:1.82;color:#222;",
      h1: "font-size:22px;font-weight:700;color:#e11d48;border-bottom:2px solid #fda4af;padding-bottom:8px;margin:18px 0 14px;",
      h2: "font-size:17px;font-weight:700;color:#be123c;background:#fff1f2;border:1px solid #fecdd3;display:inline-block;padding:3px 12px;border-radius:999px;margin:20px 0 10px;",
      h3: "font-size:16px;font-weight:700;color:#9f1239;margin:16px 0 8px;",
      blockquote: "margin:14px 0;padding:10px 14px;border-left:4px solid #f43f5e;background:#fff1f2;color:#881337;border-radius:0 8px 8px 0;",
      strong: "color:#e11d48;font-weight:700;",
    },
  };

  function buildWeChatHtml() {
    const style = SKIN_INLINE[state.skin] || SKIN_INLINE["business-blue"];
    const clone = elPreview.cloneNode(true);
    clone.querySelectorAll(".table-edit-trigger").forEach((n) => n.remove());
    clone.querySelectorAll(".spotlight-active").forEach((n) => n.classList.remove("spotlight-active"));
    clone.querySelectorAll("h1").forEach((n) => n.setAttribute("style", style.h1));
    clone.querySelectorAll("h2").forEach((n) => n.setAttribute("style", style.h2));
    clone.querySelectorAll("h3, h4").forEach((n) => n.setAttribute("style", style.h3));
    clone.querySelectorAll("p").forEach((n) => n.setAttribute("style", "margin:10px 0;line-height:1.8;"));
    clone.querySelectorAll("blockquote").forEach((n) => n.setAttribute("style", style.blockquote));
    clone.querySelectorAll("strong").forEach((n) => n.setAttribute("style", style.strong));
    clone.querySelectorAll("ul, ol").forEach((n) => n.setAttribute("style", "padding-left:22px;margin:10px 0;"));
    clone.querySelectorAll("li").forEach((n) => n.setAttribute("style", "margin:5px 0;line-height:1.75;"));
    clone.querySelectorAll("pre").forEach((n) => n.setAttribute("style", "background:#181c24;color:#e6edf3;padding:14px;border-radius:8px;overflow-x:auto;font-size:13px;line-height:1.55;margin:12px 0;"));
    clone.querySelectorAll("code").forEach((n) => {
      if (n.parentElement && n.parentElement.tagName !== "PRE") n.setAttribute("style", "background:#f1f5f9;color:#0f172a;padding:2px 6px;border-radius:4px;font-size:13.5px;");
    });
    clone.querySelectorAll("table").forEach((n) => n.setAttribute("style", "width:100%;border-collapse:collapse;margin:14px 0;font-size:14px;"));
    clone.querySelectorAll("th").forEach((n) => n.setAttribute("style", "border:1px solid #d1d5db;background:#f3f4f6;padding:8px 10px;text-align:left;font-weight:700;"));
    clone.querySelectorAll("td").forEach((n) => n.setAttribute("style", "border:1px solid #e5e7eb;padding:8px 10px;text-align:left;"));
    clone.querySelectorAll("img").forEach((n) => n.setAttribute("style", "max-width:100%;border-radius:8px;margin:10px 0;display:block;"));
    return `<section style="${style.wrap}">${clone.innerHTML}</section>`;
  }

  $("btn-copy-wechat").onclick = async () => {
    const html = buildWeChatHtml();
    const plain = elPreview.innerText;
    try {
      if (navigator.clipboard && window.ClipboardItem) {
        await navigator.clipboard.write([new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([plain], { type: "text/plain" }),
        })]);
        showToast("已复制富文本，可直接粘贴到公众号 / CMS");
        return;
      }
    } catch (_) {}
    const tmp = document.createElement("div");
    tmp.contentEditable = "true";
    tmp.style.cssText = "position:fixed;left:-9999px";
    tmp.innerHTML = html;
    document.body.appendChild(tmp);
    const range = document.createRange();
    range.selectNodeContents(tmp);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    document.execCommand("copy");
    document.body.removeChild(tmp);
    showToast("已复制富文本");
  };

  function downloadBlob(blob, filename) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function exportHtml() {
    const title = state.currentFile ? state.currentFile.name.replace(/\.(md|txt)$/i, "") : "DeskMD导出文档";
    const full = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>body{max-width:820px;margin:32px auto;padding:0 20px;background:#faf9f6;}</style></head><body>${buildWeChatHtml()}</body></html>`;
    try {
      const res = await api("/api/export/html", {
        method: "POST",
        body: JSON.stringify({ title, html: full, initial_dir: state.currentFile ? state.currentFile.dir : state.uiSettings.defaultSaveDir }),
      });
      if (!res.cancelled && res.path) showToast(`已导出 HTML：${res.path.split(/[\\/]/).pop()}`);
    } catch (_) {
      downloadBlob(new Blob([full], { type: "text/html;charset=utf-8" }), `${title}.html`);
      showToast("已导出独立 HTML");
    }
  }

  async function exportPng() {
    showToast("正在加载长图引擎并渲染高清长图 (2x)...");
    await ensureScript("/static/vendor/html2canvas.min.js", () => Boolean(window.html2canvas));
    if (!window.html2canvas) return showToast("长图组件未加载，可改用打印导出 PDF");
    const btns = elCanvas.querySelectorAll(".table-edit-trigger");
    btns.forEach((b) => { b.style.display = "none"; });
    clearSpotlight();
    try {
      const canvas = await window.html2canvas(elCanvas, { scale: 2, useCORS: true, backgroundColor: null });
      const title = state.currentFile ? state.currentFile.name.replace(/\.(md|txt)$/i, "") : "DeskMD长图";
      const dataUrl = canvas.toDataURL("image/png");
      try {
        const res = await api("/api/export/png", {
          method: "POST",
          body: JSON.stringify({ title, data_url: dataUrl, initial_dir: state.currentFile ? state.currentFile.dir : state.uiSettings.defaultSaveDir }),
        });
        if (!res.cancelled && res.path) showToast(`高清长图已保存：${res.path.split(/[\\/]/).pop()}`);
      } catch (_) {
        canvas.toBlob((blob) => { if (blob) downloadBlob(blob, `${title}.png`); }, "image/png");
        showToast("高清长图已导出");
      }
    } finally {
      btns.forEach((b) => { b.style.display = ""; });
    }
  }

  // ==================== 事件绑定 ====================
  document.querySelectorAll(".topbar .seg-btn").forEach((b) => { b.onclick = () => setView(b.dataset.view); });
  document.querySelectorAll(".skin-pill").forEach((b) => { b.onclick = () => setSkin(b.dataset.skin); });
  document.querySelectorAll("#publish-bar .seg-btn").forEach((b) => { b.onclick = () => setCanvasWidth(b.dataset.width); });

  $("btn-toggle-sidebar").onclick = () => {
    const collapsed = $("sidebar-left").classList.toggle("collapsed");
    syncZenBadge();
    scheduleSaveSession({ sidebarCollapsed: collapsed, zenMode: state.zenMode });
  };
  $("btn-toggle-toc").onclick = () => {
    const collapsed = $("sidebar-right").classList.toggle("collapsed");
    syncZenBadge();
    scheduleSaveSession({ tocCollapsed: collapsed, zenMode: state.zenMode });
  };
  $("btn-toggle-theme").onclick = () => {
    const cur = document.documentElement.getAttribute("data-theme") || "light";
    const next = THEME_ORDER[(THEME_ORDER.indexOf(cur) + 1) % THEME_ORDER.length];
    setTheme(next);
    showToast(`已切换主题：${THEME_NAMES[next] || next}`);
  };
  $("btn-expand-full").onclick = () => enterQuickMode(false);
  $("btn-save").onclick = () => saveCurrentFile(false);
  $("btn-clean-format").onclick = () => runCleanAndUnslop();
  $("btn-refresh-tree").onclick = () => state.activeWorkspace && selectWorkspace(state.activeWorkspace);

  // 状态栏快捷开关
  $("stat-sync-pill").onclick = () => saveUiSettings({ enableSyncScroll: !state.uiSettings.enableSyncScroll }, false, true);
  $("stat-spot-pill").onclick = () => saveUiSettings({ enableLiveSpotlight: !state.uiSettings.enableLiveSpotlight }, false, true);
  $("stat-zen-pill").onclick = () => setZenMode(!state.zenMode);

  // 窗口控制（pywebview 无边框模式，只在拖拽空白区双击最大化，绝不干扰按钮）
  $("win-min").onclick = () => window.pywebview && window.pywebview.api.minimize();
  $("win-max").onclick = () => window.pywebview && window.pywebview.api.toggle_maximize();
  $("win-close").onclick = () => window.pywebview && window.pywebview.api.close();
  document.querySelectorAll("#topbar .pywebview-drag-region").forEach((el) => {
    el.addEventListener("dblclick", () => {
      if (window.pywebview && window.pywebview.api) window.pywebview.api.toggle_maximize();
    });
  });

  // 所有弹窗支持点击遮罩关闭 + 新建文档支持回车提交 + 编辑区 Tab 缩进
  ["settings-modal", "table-modal", "newfile-modal"].forEach((mid) => {
    $(mid).addEventListener("click", (e) => {
      if (e.target === $(mid)) {
        state.recordingShortcutKey = null;
        $(mid).hidden = true;
      }
    });
  });
  $("newfile-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); $("newfile-confirm").click(); }
  });
  elEditor.addEventListener("keydown", (e) => {
    if (e.key === "Tab") {
      e.preventDefault();
      insertAtCursor("  ");
      onEditorChanged();
    }
  });

  // 设置弹窗标签页切换
  document.querySelectorAll(".settings-tab").forEach((tab) => {
    tab.onclick = () => {
      document.querySelectorAll(".settings-tab").forEach((t) => t.classList.toggle("active", t === tab));
      document.querySelectorAll(".settings-pane").forEach((p) => { p.hidden = p.dataset.spane !== tab.dataset.stab; });
    };
  });

  $("btn-open-settings").onclick = async () => { $("settings-modal").hidden = false; await loadSettings(); };
  $("btn-close-settings").onclick = $("btn-done-settings").onclick = () => {
    state.recordingShortcutKey = null;
    $("settings-modal").hidden = true;
  };

  // 设置项绑定（6 套全界面主题 + 多文件模式 + 字体/字号/行距）
  document.querySelectorAll("[data-themeopt]").forEach((b) => {
    b.onclick = () => {
      setTheme(b.dataset.themeopt);
      showToast(`已切换主题：${THEME_NAMES[b.dataset.themeopt] || b.dataset.themeopt}`);
    };
  });
  document.querySelectorAll("[data-multimode]").forEach((b) => {
    b.onclick = () => saveUiSettings({ multiFileMode: b.dataset.multimode });
  });
  document.querySelectorAll("[data-defview]").forEach((b) => {
    b.onclick = () => saveUiSettings({ defaultView: b.dataset.defview });
  });
  document.querySelectorAll("[data-fontopt]").forEach((b) => {
    b.onclick = () => saveUiSettings({ fontFamily: b.dataset.fontopt });
  });
  $("opt-fontsize").oninput = (e) => {
    const v = parseFloat(e.target.value);
    $("val-fontsize").textContent = `${v}px`;
    document.documentElement.style.setProperty("--reader-size", `${v}px`);
  };
  $("opt-fontsize").onchange = (e) => saveUiSettings({ fontSize: parseFloat(e.target.value) }, false, true);

  $("opt-lineheight").oninput = (e) => {
    const v = parseFloat(e.target.value);
    $("val-lineheight").textContent = String(v);
    document.documentElement.style.setProperty("--reader-lh", String(v));
  };
  $("opt-lineheight").onchange = (e) => saveUiSettings({ lineHeight: parseFloat(e.target.value) }, false, true);

  const toggleBindings = [
    ["opt-wechat-mode", "enableWechatMode", false],
    ["opt-xhs-skin", "enableXhsSkin", false],
    ["opt-wechat-copy", "enableWechatCopyBtn", false],
    ["opt-txt-files", "enableTxtFiles", true],
    ["opt-sync-scroll", "enableSyncScroll", false],
    ["opt-live-spotlight", "enableLiveSpotlight", false],
    ["opt-auto-save", "enableAutoSave", false],
    ["opt-status-bar", "enableStatusBar", false],
    ["opt-editor-toolbar", "enableEditorToolbar", false],
    ["opt-typewriter", "enableTypewriter", false],
    ["opt-unslop-helper", "enableUnslopHelper", false],
  ];
  toggleBindings.forEach(([id, key, reloadTree]) => {
    $(id).onchange = (e) => saveUiSettings({ [key]: e.target.checked }, reloadTree);
  });

  document.querySelectorAll("[data-asinterval]").forEach((b) => {
    b.onclick = () => saveUiSettings({ autoSaveIntervalSec: Number(b.dataset.asinterval) });
  });
  $("btn-pick-savedir").onclick = async () => {
    const r = await api("/api/pick-save-dir", { method: "POST", body: JSON.stringify({ title: "选择默认草稿保存目录" }) });
    if (!r.cancelled && r.path) saveUiSettings({ defaultSaveDir: r.path });
  };
  $("btn-pick-backupdir").onclick = async () => {
    const r = await api("/api/pick-save-dir", { method: "POST", body: JSON.stringify({ title: "选择自动备份副本目录" }) });
    if (!r.cancelled && r.path) saveUiSettings({ backupCopyDir: r.path });
  };
  $("btn-clear-backupdir").onclick = () => saveUiSettings({ backupCopyDir: "" });

  $("btn-reset-shortcuts").onclick = () => saveUiSettings({ shortcuts: { ...DEFAULT_SHORTCUTS } });

  // Windows 系统集成按钮
  $("sys-btn-explorer-preview").onclick = async (e) => {
    const cur = e.target.dataset.enabled === "1";
    const r = await api("/api/system/explorer-preview", { method: "POST", body: JSON.stringify({ enable: !cur }) });
    if (r.status) renderSystemStatus(r.status);
    showToast(r.message || "已更新");
  };
  $("sys-btn-context-menu").onclick = async () => {
    const r = await api("/api/system/context-menu", { method: "POST", body: JSON.stringify({ enable: true, include_txt: true }) });
    if (r.status) renderSystemStatus(r.status);
    showToast(r.message || "已更新");
  };
  $("sys-btn-default-md").onclick = async () => {
    const r = await api("/api/system/default-ext", { method: "POST", body: JSON.stringify({ ext: ".md" }) });
    if (r.status) renderSystemStatus(r.status);
    showToast(r.message || "已更新");
  };
  $("sys-btn-default-txt").onclick = async () => {
    const r = await api("/api/system/default-ext", { method: "POST", body: JSON.stringify({ ext: ".txt" }) });
    if (r.status) renderSystemStatus(r.status);
    showToast(r.message || "已更新");
  };
  $("sys-btn-shortcuts").onclick = async () => {
    const r = await api("/api/system/shortcuts", { method: "POST", body: JSON.stringify({}) });
    if (r.status) renderSystemStatus(r.status);
    showToast(r.message || "已重建图标");
  };
  $("sys-btn-quicklook").onclick = async () => {
    const r = await api("/api/system/quicklook", { method: "POST", body: JSON.stringify({}) });
    showToast(r.message || "已启动 QuickLook");
  };
  $("sys-btn-win-default-apps").onclick = async () => {
    await api("/api/system/open-default-apps", { method: "POST", body: JSON.stringify({}) });
    showToast("已打开 Windows 默认应用设置");
  };
  $("sys-btn-reset-txt").onclick = async () => {
    const r = await api("/api/system/default-ext", { method: "POST", body: JSON.stringify({ ext: ".txt", reset: true }) });
    if (r.status) renderSystemStatus(r.status);
    showToast(r.message || "已恢复");
  };
  $("sys-btn-unreg-menu").onclick = async () => {
    const r = await api("/api/system/context-menu", { method: "POST", body: JSON.stringify({ enable: false }) });
    if (r.status) renderSystemStatus(r.status);
    showToast(r.message || "已移除");
  };

  // 打开目录/文件/新建
  $("btn-add-folder").onclick = async () => {
    const res = await api("/api/pick-folder", { method: "POST" });
    if (!res.cancelled && res.workspace) { await loadWorkspaces(res.workspace.path); showToast(`已挂载目录：${res.workspace.name}`); }
  };
  $("btn-open-file").onclick = async () => {
    const res = await api("/api/pick-file", { method: "POST" });
    if (!res.cancelled && res.path) await openFile(res.path, true);
  };
  $("btn-new-file").onclick = () => {
    if (!state.activeWorkspace) return showToast("请先选择一个工作区");
    $("newfile-input").value = "";
    $("newfile-modal").hidden = false;
    setTimeout(() => $("newfile-input").focus(), 30);
  };
  $("newfile-cancel").onclick = $("btn-close-newfile").onclick = () => { $("newfile-modal").hidden = true; };
  $("newfile-confirm").onclick = async () => {
    const rel = $("newfile-input").value.trim();
    if (!rel) return;
    try {
      const res = await api("/api/file/create", { method: "POST", body: JSON.stringify({ workspace_path: state.activeWorkspace.path, rel_path: rel }) });
      $("newfile-modal").hidden = true;
      await selectWorkspace(state.activeWorkspace);
      await openFile(res.path);
      showToast(`已新建：${res.name}`);
    } catch (e) { showToast(`新建失败：${e.message}`); }
  };

  // 导出下拉 & 编辑栏菜单统一互斥关闭
  const expMenu = $("export-dropdown");
  const closeAllMenus = () => {
    expMenu.hidden = true;
    hideFileContextMenu();
    document.querySelectorAll(".tb-menu").forEach((m) => { m.hidden = true; });
  };
  $("btn-export-menu").onclick = (e) => {
    e.stopPropagation();
    const wasHidden = expMenu.hidden;
    closeAllMenus();
    expMenu.hidden = !wasHidden;
  };
  document.querySelectorAll(".tb-drop-trigger").forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const target = $(btn.dataset.tbmenu);
      const wasHidden = target.hidden;
      closeAllMenus();
      target.hidden = !wasHidden;
    };
  });
  document.addEventListener("click", closeAllMenus);
  expMenu.querySelectorAll("button").forEach((b) => {
    b.onclick = async () => {
      expMenu.hidden = true;
      const t = b.dataset.export;
      if (t === "saveas") {
        const res = await api("/api/file/save-as", {
          method: "POST",
          body: JSON.stringify({
            initial_dir: state.currentFile ? state.currentFile.dir : state.uiSettings.defaultSaveDir,
            initial_name: state.currentFile ? state.currentFile.name : "新建文档.md",
            content: elEditor.value,
          }),
        });
        if (!res.cancelled && res.path) {
          state.currentFile = { path: res.path, name: res.name, content: elEditor.value };
          state.originalContent = elEditor.value;
          state.dirty = false;
          elBreadcrumb.textContent = res.name;
          elBreadcrumb.title = res.path;
          updateSaveBadge();
          scheduleSaveSession({ lastFilePath: res.path });
          showToast(`已另存为：${res.name}`);
        }
      } else if (t === "html") exportHtml();
      else if (t === "pdf") window.print();
      else if (t === "png") exportPng();
      else if (t === "reveal" && state.currentFile) {
        await api("/api/reveal", { method: "POST", body: JSON.stringify({ path: state.currentFile.path }) });
      }
    };
  });

  // 工具栏插入（含常用信息块 + 进阶小众玩法）
  function nowStamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  const MD_SNIPPETS = {
    h1: "# ", h2: "## ", h3: "### ",
    bold: () => { wrapSelection("**", "**", "加粗文字"); return null; },
    italic: () => { wrapSelection("*", "*", "斜体文字"); return null; },
    strike: () => { wrapSelection("~~", "~~", "删除文字"); return null; },
    mark: () => { wrapSelection("==", "==", "重点高亮"); return null; },
    inlineCode: () => { wrapSelection("`", "`", "code"); return null; },
    ul: "\n- 要点 1\n- 要点 2\n",
    task: "\n- [ ] 待办事项 1\n- [x] 已完成事项\n",
    quote: "\n> 引用内容\n",
    hr: "\n---\n\n",
    code: "\n```python\n# 在此编写代码\n```\n",
    link: "[链接文字](https://example.com)",
    image: "![图片说明](assets/example.png)",
    timestamp: () => nowStamp(),
    frontmatter: () => `---\ntitle: 文档标题\ndate: ${nowStamp()}\ntags: [笔记, 工作]\nstatus: 进行中\n---\n\n`,
    footnote: "这里有一句需要补充出处的观点[^1]。\n\n[^1]: 这里写参考来源或注释说明。\n",
    calloutTip: "\n> [!TIP]\n> 这里写实用建议或提效技巧。\n\n",
    calloutNote: "\n> [!NOTE]\n> 这里写背景说明或补充信息。\n\n",
    calloutWarn: "\n> [!WARNING]\n> 这里写注意事项或易踩坑点。\n\n",
    calloutImportant: "\n> [!IMPORTANT]\n> 这里写核心底线或不可违背红线。\n\n",
    meetingTpl: () => `\n## ${nowStamp().slice(0, 10)} 会议 / 复盘记录\n\n- **核心目标**：\n- **已拍板决定**：\n- **下一步行动**：\n  - [ ] 行动项 1（负责人 / 截止时间）\n\n`,
    details: "\n<details>\n<summary>点击展开查看详细内容 / 原始记录</summary>\n\n这里放折叠隐藏的补充内容、参考日志或答案。\n\n</details>\n\n",
    kbd: "<kbd>Ctrl</kbd> + <kbd>K</kbd>",
    badge: "[[badge:green:已完成]] [[badge:blue:进行中]] [[badge:amber:待确认]] [[badge:red:红线]]",
    progress: "\n[[progress:75% 当前阶段完成度]]\n\n",
    compareCols: '\n<div class="md-compare">\n  <div class="md-compare-card">\n    <h4>方案 A · 优势</h4>\n    <ul><li>上手快、成本低</li><li>维护简单</li></ul>\n  </div>\n  <div class="md-compare-card">\n    <h4>方案 B · 优势</h4>\n    <ul><li>扩展性强</li><li>适合长期演进</li></ul>\n  </div>\n</div>\n\n',
    ruby: "<ruby>熵<rt>shāng</rt></ruby>增定律 · H<sub>2</sub>O · 2<sup>10</sup>",
    mermaid: "\n```mermaid\nflowchart LR\n  A[提出想法] --> B[自动施工]\n  B --> C[老板验收]\n```\n",
    mermaidMindmap: "\n```mermaid\nmindmap\n  root((核心主题))\n    方向一\n      要点 A\n      要点 B\n    方向二\n      行动 1\n      行动 2\n```\n",
    mermaidSeq: "\n```mermaid\nsequenceDiagram\n  老板->>总控Agent: 提出需求\n  总控Agent->>执行Agent: 拆分派活\n  执行Agent-->>总控Agent: 实测交差\n  总控Agent-->>老板: 呈报验收单\n```\n",
    mermaidGantt: "\n```mermaid\ngantt\n  title 项目推进计划\n  dateFormat YYYY-MM-DD\n  section 阶段一\n  需求对齐 :done, a1, 2026-12-31, 1d\n  开发自测 :active, a2, after a1, 2d\n```\n",
    mermaidPie: '\n```mermaid\npie showData\n  title 时间精力分配\n  "核心创作" : 45\n  "项目交付" : 35\n  "工具复盘" : 20\n```\n',
    math: "\n$$\nE = mc^2\n$$\n",
  };
  document.querySelectorAll(".editor-toolbar [data-md]").forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      closeAllMenus();
      const entry = MD_SNIPPETS[btn.dataset.md];
      if (!entry) return;
      const val = typeof entry === "function" ? entry() : entry;
      if (val !== null && val !== undefined) {
        insertAtCursor(val);
        onEditorChanged();
      }
    };
  });

  // 分屏拖拽
  const resizer = $("split-resizer");
  let dragging = false;
  resizer.addEventListener("mousedown", () => { dragging = true; document.body.style.cursor = "col-resize"; });
  document.addEventListener("mousemove", (e) => {
    if (!dragging) return;
    const stage = $("editor-stage").getBoundingClientRect();
    const ratio = Math.min(0.75, Math.max(0.25, (e.clientX - stage.left) / stage.width));
    $("editor-pane").style.flex = String(ratio);
    $("preview-pane").style.flex = String(1 - ratio);
    scheduleSaveSession({ splitRatio: Number(ratio.toFixed(3)) });
  });
  document.addEventListener("mouseup", () => { if (dragging) { dragging = false; document.body.style.cursor = ""; } });

  // 拖入文件
  const dropOverlay = $("drop-overlay");
  document.addEventListener("dragover", (e) => { e.preventDefault(); dropOverlay.hidden = false; });
  document.addEventListener("dragleave", (e) => { if (e.target === dropOverlay) dropOverlay.hidden = true; });
  document.addEventListener("drop", (e) => {
    e.preventDefault();
    dropOverlay.hidden = true;
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      state.currentFile = null;
      state.originalContent = String(reader.result || "");
      state.dirty = false;
      elEditor.value = state.originalContent;
      elBreadcrumb.textContent = `${file.name}（拖入预览）`;
      updateSaveBadge();
      renderPreview();
      showToast(`已载入预览：${file.name}`);
    };
    reader.readAsText(file, "utf-8");
  });

  // ==================== 启动初始化（完整恢复上次会话配置、工作区、文件与滚动位置） ====================
  async function init() {
    const params = new URLSearchParams(window.location.search);
    const mode = params.get("mode");
    const fileParam = params.get("file");
    const themeOverride = params.get("theme");
    state.frameless = params.get("frameless") === "1";
    $("win-controls").hidden = !state.frameless;

    await loadSettings();
    const sess = state.sessionState || {};
    const initialTheme = themeOverride || sess.theme || localStorage.getItem("deskmd_theme") || "light";
    setTheme(initialTheme, false);

    await loadWorkspaces(sess.lastWorkspacePath || null);

    if (mode === "quick" && fileParam) {
      enterQuickMode(true);
      await openFile(fileParam, true);
    } else {
      applySavedWorkbenchLayout();

      if ((state.uiSettings.multiFileMode || "tabs") === "tabs" && Array.isArray(sess.openTabs) && sess.openTabs.length) {
        for (const tp of sess.openTabs.slice(0, 12)) {
          try {
            const d = await api(`/api/file?path=${encodeURIComponent(tp)}&register=false`);
            state.openTabs.push({ path: d.path, name: d.name, dir: d.dir, content: d.content, originalContent: d.content, dirty: false });
          } catch (_) {}
        }
      }

      const targetFile = fileParam || sess.lastFilePath || (state.openTabs[0] && state.openTabs[0].path) || (state.recentFiles[0] && state.recentFiles[0].path);
      if (targetFile) {
        await openFile(targetFile, true);
        if (!fileParam) {
          setTimeout(() => {
            if (sess.editorScrollTop) elEditor.scrollTop = sess.editorScrollTop;
            if (sess.previewScrollTop) elPreviewPane.scrollTop = sess.previewScrollTop;
          }, 150);
        }
      }
      renderTabsBar();
    }

    if (params.get("view")) {
      setView(params.get("view"), false);
    }
    if (params.get("zen") === "1") {
      setZenMode(true, false);
    }
    if (params.get("open_settings") === "1") {
      $("settings-modal").hidden = false;
      const stab = params.get("stab");
      if (stab) {
        const t = document.querySelector(`.settings-tab[data-stab="${stab}"]`);
        if (t) t.click();
      }
    }
    if (params.get("demo_spotlight") === "1") {
      setTimeout(() => spotlightByLine(5, false), 450);
    }

    // 轻量级单实例队列轮询（零跨线程死锁，双击/右键打开多个 .md 全在当前窗口丝滑切换！）
    setInterval(async () => {
      try {
        const r = await api("/api/open-poll");
        const reqs = (r && r.requests) || [];
        for (const item of reqs) {
          if (item && item.file) {
            await openFile(item.file, true);
            showToast(`已打开：${item.file.split(/[\\/]/).pop()}`);
          }
        }
      } catch (_) {}
    }, 450);
  }

  window.addEventListener("beforeunload", () => {
    if (!state.quickMode && navigator.sendBeacon) {
      try {
        navigator.sendBeacon("/api/session", new Blob([JSON.stringify(state.sessionState)], { type: "application/json" }));
      } catch (_) {}
    }
  });

  // 单实例瞬开接口（右键/双击新 .md 文件时毫秒级切入纯净渲染预览，按 Esc 退出极速预览）
  window.__deskmdExternalOpen = async (fpath, mode) => {
    if (fpath) {
      if (mode === "quick") enterQuickMode(true);
      else enterQuickMode(false);
      await openFile(fpath, true);
      showToast(`已瞬开：${fpath.split(/[\\/]/).pop()}`);
    }
  };

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!$("settings-modal").hidden && !state.recordingShortcutKey) { $("settings-modal").hidden = true; return; }
      if (!$("table-modal").hidden) { $("table-modal").hidden = true; return; }
      if (!$("newfile-modal").hidden) { $("newfile-modal").hidden = true; return; }
      if (state.quickMode && window.pywebview && window.pywebview.api) {
        window.pywebview.api.minimize();
      }
    }
  });

  init();
})();
