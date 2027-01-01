(() => {
  const DEFAULT_SHORTCUTS = {
    save: "Ctrl+S",
    search: "Ctrl+K",
    findReplace: "Ctrl+F",
    quickOpen: "Ctrl+P",
    cycleView: "Ctrl+E",
    nextTab: "Ctrl+Tab",
    prevTab: "Ctrl+Shift+Tab",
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
    findReplace: "当前文档内查找 / 替换",
    quickOpen: "快速切换 / 打开任意笔记",
    cycleView: "切换视图（阅读 / 分屏 / 写作）",
    nextTab: "切换到下一篇已打开笔记",
    prevTab: "切换到上一篇已打开笔记",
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
      enableExportMenu: true,
      enableQuickPreviewBtn: true,
      enableTocBtn: true,
      enableWinLockBtn: true,
      skipRemoveConfirm: false,
      enableTxtFiles: true,
      enableCodeFiles: true,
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
      enableSlashMenu: true,
      enableSmartList: true,
      enableEditorSyntax: true,
      enableAutoPairs: true,
      enableFocusMode: false,
      applyFontToEditor: false,
      quickOpenAsMini: true,
      previewEngine: "deskmd",
      enableSpacePreview: true,
      lockWindowSize: false,
      closeAction: "tray",
      autoCheckUpdate: true,
      autoUpdate: false,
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
    toolboxExpanded: false,
    pendingRemoveAction: null,
    pendingParentDir: "",
    updateInfo: null,
    lastRenderedKey: "",
    htmlModalMode: "inline",
    htmlCustomPreview: "",
    codePreviewMode: "code",
    mcpAgentPrompt: "",
    workspaceFilesFlat: [],
    find: { matches: [], idx: -1 },
    quickOpen: { items: [], activeIdx: 0 },
    history: { stack: [{ value: "", start: 0, end: 0 }], index: 0 },
    slash: { open: false, triggerPos: -1, query: "", activeIdx: 0, items: [] },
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
  const elEditorEl = $("md-editor");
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

  // ==================== 段落感轻量化编辑器适配器（自动折行紧、回车换行疏，100% 兼容撤回/斜杠/中文输入法） ====================
  function createParagraphEditor(el) {
    // 若老旧引擎不支持 plaintext-only，自动降级为 true
    if (!el.isContentEditable) el.setAttribute("contenteditable", "true");

    let cachedText = "";
    let lastStart = 0;
    let lastEnd = 0;
    let composing = false;
    let activeLineIdx = -1;

    function classifyLineClass(text) {
      if (!text) return "ed-line ed-empty";
      if (/^#\s+/.test(text)) return "ed-line ed-h1";
      if (/^##\s+/.test(text)) return "ed-line ed-h2";
      if (/^#{3,6}\s+/.test(text)) return "ed-line ed-h3";
      if (/^\s*>\s?/.test(text)) return "ed-line ed-quote";
      if (/^\s*[-*+]\s+\[[xX]\]\s+/.test(text)) return "ed-line ed-done";
      if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(text)) return "ed-line ed-hr";
      if (/^\s*```/.test(text)) return "ed-line ed-fence";
      return "ed-line";
    }

    function applyLineStyle(div, text, isActive) {
      const cls = classifyLineClass(text) + (isActive ? " ed-active" : "");
      if (div.className !== cls) div.className = cls;
    }

    function buildLineDiv(text) {
      const div = document.createElement("div");
      div.className = classifyLineClass(text);
      if (!text) {
        div.appendChild(document.createElement("br"));
      } else {
        div.textContent = text;
      }
      return div;
    }

    function updateActiveLineByOffset(pos) {
      const idx = Math.max(0, cachedText.slice(0, Math.max(0, pos)).split("\n").length - 1);
      if (idx === activeLineIdx && el.children[idx] && el.children[idx].classList.contains("ed-active")) return;
      if (activeLineIdx >= 0 && el.children[activeLineIdx]) {
        el.children[activeLineIdx].classList.remove("ed-active");
      }
      activeLineIdx = Math.min(idx, Math.max(0, el.children.length - 1));
      if (el.children[activeLineIdx]) {
        el.children[activeLineIdx].classList.add("ed-active");
      }
    }

    // 增量 Diff 局部更新：只改动变化的 .ed-line，长文回车与输入零整树重排
    function renderLines(text) {
      const norm = String(text || "").replace(/\r\n?/g, "\n");
      cachedText = norm;
      const lines = norm.split("\n");
      const canDiff = el.children.length > 0 && el.childNodes.length === el.children.length;
      if (canDiff) {
        const curLen = el.children.length;
        const common = Math.min(curLen, lines.length);
        for (let i = 0; i < common; i++) {
          const div = el.children[i];
          const lt = lines[i];
          const curTxt = (div.firstChild && div.firstChild.nodeType === 3 && div.childNodes.length === 1) ? div.firstChild.nodeValue : null;
          if (!lt) {
            if (!(div.childNodes.length === 1 && div.firstChild.nodeType === 1 && div.firstChild.tagName === "BR")) {
              div.textContent = "";
              div.appendChild(document.createElement("br"));
            }
          } else if (curTxt !== lt) {
            div.textContent = lt;
          }
          applyLineStyle(div, lt, i === activeLineIdx);
        }
        if (lines.length > curLen) {
          const frag = document.createDocumentFragment();
          for (let i = curLen; i < lines.length; i++) frag.appendChild(buildLineDiv(lines[i]));
          el.appendChild(frag);
        } else if (lines.length < curLen) {
          for (let i = curLen - 1; i >= lines.length; i--) el.removeChild(el.children[i]);
        }
      } else {
        const frag = document.createDocumentFragment();
        for (let i = 0; i < lines.length; i++) frag.appendChild(buildLineDiv(lines[i]));
        el.innerHTML = "";
        el.appendChild(frag);
      }
      el.dataset.empty = norm.length === 0 ? "1" : "0";
      state.mirrorCacheKey = "";
    }

    function extractBlockText(node) {
      if (node.nodeType === 3) return (node.nodeValue || "").replace(/\u200b/g, "");
      if (node.nodeType !== 1) return "";
      const tag = node.tagName;
      if (tag === "BR") return "";
      const parts = [];
      const kids = node.childNodes;
      for (let i = 0; i < kids.length; i++) {
        const k = kids[i];
        if (k.nodeType === 3) {
          parts.push((k.nodeValue || "").replace(/\u200b/g, ""));
        } else if (k.nodeType === 1) {
          if (k.tagName === "BR") {
            // 行尾占位 <br> 不计入额外换行
            if (i < kids.length - 1) parts.push("\n");
          } else {
            parts.push(extractBlockText(k));
          }
        }
      }
      return parts.join("");
    }

    function readDomText() {
      const kids = el.childNodes;
      if (!kids.length) return "";
      const out = [];
      for (let i = 0; i < kids.length; i++) {
        const k = kids[i];
        if (k.nodeType === 3) {
          out.push((k.nodeValue || "").replace(/\u200b/g, ""));
        } else if (k.nodeType === 1) {
          if (k.tagName === "BR") {
            if (i < kids.length - 1 || kids.length === 1) out.push("");
          } else {
            out.push(extractBlockText(k));
          }
        }
      }
      return out.join("\n").replace(/\r\n?/g, "\n");
    }

    function isCanonicalDom() {
      const kids = el.childNodes;
      if (!kids.length) return false;
      for (let i = 0; i < kids.length; i++) {
        const k = kids[i];
        if (k.nodeType !== 1 || k.tagName !== "DIV" || !k.classList.contains("ed-line")) return false;
        const c = k.childNodes;
        if (c.length === 0) return false;
        if (c.length === 1) {
          const only = c[0];
          if (only.nodeType === 3) {
            if (only.nodeValue === "") return false;
          } else if (only.nodeType === 1 && only.tagName === "BR") {
            // ok empty line
          } else {
            return false;
          }
        } else {
          return false;
        }
      }
      return true;
    }

    function isInsideEditor(node) {
      return Boolean(node && (node === el || el.contains(node)));
    }

    function pointToOffset(container, offset) {
      const kids = el.childNodes;
      if (!kids.length) return 0;
      if (container === el) {
        let total = 0;
        const limit = Math.min(offset, kids.length);
        for (let i = 0; i < limit; i++) {
          total += extractBlockText(kids[i]).length;
          if (i < kids.length - 1) total += 1;
        }
        return total;
      }
      // 找到 container 所属的顶层子块
      let topBlock = container;
      while (topBlock && topBlock.parentNode !== el) {
        topBlock = topBlock.parentNode;
      }
      if (!topBlock) return cachedText.length;
      let total = 0;
      for (let i = 0; i < kids.length; i++) {
        const k = kids[i];
        if (k === topBlock) {
          if (k.nodeType === 3) {
            total += Math.min(offset, (k.nodeValue || "").length);
          } else {
            try {
              const r = document.createRange();
              r.setStart(k, 0);
              r.setEnd(container, offset);
              total += r.toString().replace(/\u200b/g, "").length;
            } catch (_) {
              total += extractBlockText(k).length;
            }
          }
          return total;
        }
        total += extractBlockText(k).length + 1;
      }
      return total;
    }

    function readSelectionOffsets() {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return [lastStart, lastEnd];
      const range = sel.getRangeAt(0);
      if (!isInsideEditor(range.startContainer) || !isInsideEditor(range.endContainer)) {
        return [lastStart, lastEnd];
      }
      const s = pointToOffset(range.startContainer, range.startOffset);
      const e = range.collapsed ? s : pointToOffset(range.endContainer, range.endOffset);
      lastStart = Math.min(s, e);
      lastEnd = Math.max(s, e);
      return [lastStart, lastEnd];
    }

    function offsetToPoint(targetPos) {
      const kids = el.children;
      if (!kids.length) return { node: el, offset: 0 };
      let remaining = Math.max(0, targetPos);
      for (let i = 0; i < kids.length; i++) {
        const lineDiv = kids[i];
        const first = lineDiv.firstChild;
        const len = (first && first.nodeType === 3) ? first.nodeValue.length : 0;
        if (remaining <= len || i === kids.length - 1) {
          if (first && first.nodeType === 3) {
            return { node: first, offset: Math.min(remaining, len) };
          }
          return { node: lineDiv, offset: 0 };
        }
        remaining -= (len + 1);
      }
      const last = kids[kids.length - 1];
      return { node: last, offset: 0 };
    }

    function setSelectionRange(start, end) {
      const maxLen = cachedText.length;
      const s = Math.max(0, Math.min(Number(start) || 0, maxLen));
      const e = Math.max(s, Math.min(end === undefined ? s : (Number(end) || 0), maxLen));
      lastStart = s;
      lastEnd = e;
      if (!isCanonicalDom()) renderLines(cachedText);
      const p1 = offsetToPoint(s);
      const p2 = s === e ? p1 : offsetToPoint(e);
      try {
        const sel = window.getSelection();
        const range = document.createRange();
        range.setStart(p1.node, p1.offset);
        range.setEnd(p2.node, p2.offset);
        sel.removeAllRanges();
        sel.addRange(range);
      } catch (_) {}
      updateActiveLineByOffset(s);
    }

    function normalizeDomIfNeeded() {
      const text = readDomText();
      cachedText = text;
      el.dataset.empty = text.length === 0 ? "1" : "0";
      state.mirrorCacheKey = "";
      if (composing) return;
      if (isCanonicalDom()) {
        // 仅同步当前行语法样式与 ed-empty，零 DOM 重建，保持 120fps 顺滑码字
        const [s] = readSelectionOffsets();
        const curLineIdx = Math.max(0, text.slice(0, s).split("\n").length - 1);
        const kids = el.children;
        for (let i = 0; i < kids.length; i++) {
          const lineDiv = kids[i];
          const lt = (lineDiv.firstChild && lineDiv.firstChild.nodeType === 3) ? lineDiv.firstChild.nodeValue : "";
          applyLineStyle(lineDiv, lt, i === curLineIdx);
        }
        activeLineIdx = curLineIdx;
        return;
      }
      const [s, e] = readSelectionOffsets();
      renderLines(text);
      if (document.activeElement === el || el.contains(document.activeElement)) {
        setSelectionRange(s, e);
      }
    }

    function scrollCaretIntoView() {
      const [s] = readSelectionOffsets();
      const lineIdx = cachedText.slice(0, s).split("\n").length - 1;
      const lineEl = el.children[Math.min(el.children.length - 1, Math.max(0, lineIdx))];
      if (!lineEl) return;
      const top = lineEl.offsetTop;
      const bottom = top + lineEl.offsetHeight;
      if (bottom > el.scrollTop + el.clientHeight - 36) {
        el.scrollTop = bottom - el.clientHeight + 56;
      } else if (top < el.scrollTop + 20) {
        el.scrollTop = Math.max(0, top - 24);
      }
    }

    el.addEventListener("compositionstart", () => { composing = true; });
    el.addEventListener("compositionend", () => {
      composing = false;
      normalizeDomIfNeeded();
      maybeAutoCloseImeBracket();
      onEditorChanged(false);
      checkSlashCommandTrigger();
    });
    document.addEventListener("selectionchange", () => {
      if (document.activeElement === el || el.contains(document.activeElement)) {
        const [s] = readSelectionOffsets();
        updateActiveLineByOffset(s);
      }
    });

    renderLines("");

    return {
      el,
      get value() {
        cachedText = readDomText();
        return cachedText;
      },
      set value(v) {
        const next = String(v || "").replace(/\r\n?/g, "\n");
        if (next === cachedText && isCanonicalDom()) {
          el.dataset.empty = next.length === 0 ? "1" : "0";
          return;
        }
        renderLines(next);
        lastStart = Math.min(lastStart, next.length);
        lastEnd = Math.min(lastEnd, next.length);
      },
      get selectionStart() { return readSelectionOffsets()[0]; },
      get selectionEnd() { return readSelectionOffsets()[1]; },
      get isComposing() { return composing; },
      setSelectionRange,
      normalizeDomIfNeeded,
      scrollCaretIntoView,
      isFocused() { return document.activeElement === el || el.contains(document.activeElement); },
      focus() { el.focus(); },
      getLineElement(lineNo) {
        const idx = Math.max(0, Math.min(el.children.length - 1, (Number(lineNo) || 1) - 1));
        return el.children[idx] || null;
      },
      scrollLineToCenter(lineNo) {
        const lineEl = this.getLineElement(lineNo);
        if (lineEl) el.scrollTop = Math.max(0, lineEl.offsetTop - el.clientHeight * 0.44);
      },
      get scrollTop() { return el.scrollTop; },
      set scrollTop(v) { el.scrollTop = v; },
      get scrollHeight() { return el.scrollHeight; },
      get clientHeight() { return el.clientHeight; },
      get clientWidth() { return el.clientWidth; },
      getBoundingClientRect() { return el.getBoundingClientRect(); },
      addEventListener(type, fn, opts) { el.addEventListener(type, fn, opts); },
    };
  }

  const elEditor = createParagraphEditor(elEditorEl);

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
    const prev = state.view;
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
    // 仅在内容尚未渲染或首次进入渲染态时才重绘，切视图毫秒级零卡顿！
    const curKey = `${state.currentFile ? state.currentFile.path : ""}:${elEditor.value.length}:${state.codePreviewMode}`;
    if (view !== "write" && (state.lastRenderedKey !== curKey || prev === "write")) {
      renderPreview();
    }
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
    setToolboxExpanded(Boolean(sess.toolboxExpanded), false);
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
    if ($("quick-mode-badge")) $("quick-mode-badge").hidden = !enabled;
    if (window.pywebview && window.pywebview.api) {
      try {
        if (window.pywebview.api.set_quick_state) window.pywebview.api.set_quick_state(enabled);
        if (window.pywebview.api.resize_mode) window.pywebview.api.resize_mode(enabled ? "quick" : "full");
        if (enabled && window.pywebview.api.focus_window) window.pywebview.api.focus_window();
      } catch (_) {}
    }
    if (enabled) {
      setView("read", false);
      $("sidebar-right").classList.add("collapsed");
      $("tabs-bar").hidden = true;
      window.focus();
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
    if ($("menu-wechat-mode")) $("menu-wechat-mode").hidden = !u.enableWechatMode;
    if ($("menu-copy-wechat")) $("menu-copy-wechat").hidden = !u.enableWechatCopyBtn;
    $("export-dropdown-wrap").hidden = !u.enableExportMenu;
    $("btn-quick-mini").hidden = !u.enableQuickPreviewBtn;
    $("btn-toggle-toc").hidden = !u.enableTocBtn;
    if ($("win-lock-size")) $("win-lock-size").hidden = !u.enableWinLockBtn;
    $("skin-xhs-pill").hidden = !u.enableXhsSkin;
    $("btn-export-png").hidden = !u.enableXhsSkin;
    $("status-bar").hidden = !u.enableStatusBar;
    $("editor-toolbar").hidden = !u.enableEditorToolbar;
    $("btn-clean-format").hidden = !u.enableUnslopHelper;

    if (!u.enableWechatMode && state.view === "publish") setView("split");
    if (!u.enableXhsSkin && state.skin === "xhs-card") setSkin("business-blue");

    // 阅读与写作外观
    document.documentElement.setAttribute("data-font", u.fontFamily || "sans");
    document.documentElement.setAttribute("data-editor-font", u.applyFontToEditor ? "sync" : "mono");
    document.documentElement.setAttribute("data-editor-syntax", u.enableEditorSyntax === false ? "0" : "1");
    document.documentElement.setAttribute("data-focus-mode", u.enableFocusMode ? "1" : "0");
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
    if ($("stat-focus-pill")) {
      $("stat-focus-pill").classList.toggle("active", !!u.enableFocusMode);
      $("stat-focus-pill").textContent = `段聚焦: ${u.enableFocusMode ? "开" : "关"}`;
    }
    $("stat-sync-pill").classList.toggle("active", !!u.enableSyncScroll);
    $("stat-sync-pill").textContent = `同步滚动: ${u.enableSyncScroll ? "开" : "关"}`;
    $("stat-spot-pill").classList.toggle("active", !!u.enableLiveSpotlight);
    $("stat-spot-pill").textContent = `指向标注: ${u.enableLiveSpotlight ? "开" : "关"}`;
    if (!u.enableLiveSpotlight) clearSpotlight();
    if (!u.enableEditorToolbar) $("editor-toolbox").hidden = true;
    else $("editor-toolbox").hidden = !state.toolboxExpanded;

    // 同步弹窗 checkbox
    const map = {
      "opt-wechat-mode": "enableWechatMode",
      "opt-xhs-skin": "enableXhsSkin",
      "opt-wechat-copy": "enableWechatCopyBtn",
      "opt-export-menu": "enableExportMenu",
      "opt-quick-preview-btn": "enableQuickPreviewBtn",
      "opt-toc-btn": "enableTocBtn",
      "opt-win-lock-btn": "enableWinLockBtn",
      "opt-txt-files": "enableTxtFiles",
      "opt-code-files": "enableCodeFiles",
      "opt-sync-scroll": "enableSyncScroll",
      "opt-live-spotlight": "enableLiveSpotlight",
      "opt-auto-save": "enableAutoSave",
      "opt-status-bar": "enableStatusBar",
      "opt-editor-toolbar": "enableEditorToolbar",
      "opt-typewriter": "enableTypewriter",
      "opt-unslop-helper": "enableUnslopHelper",
      "opt-slash-menu": "enableSlashMenu",
      "opt-editor-syntax": "enableEditorSyntax",
      "opt-auto-pairs": "enableAutoPairs",
      "opt-focus-mode": "enableFocusMode",
      "opt-smart-list": "enableSmartList",
      "opt-editor-font-sync": "applyFontToEditor",
      "opt-quick-mini": "quickOpenAsMini",
      "opt-space-preview": "enableSpacePreview",
      "opt-lock-window-size": "lockWindowSize",
      "opt-auto-check-update": "autoCheckUpdate",
      "opt-auto-update": "autoUpdate",
    };
    Object.entries(map).forEach(([id, key]) => {
      const el = $(id);
      if (el) el.checked = !!u[key];
    });
    if ($("opt-remove-confirm")) $("opt-remove-confirm").checked = !u.skipRemoveConfirm;

    // 同步窗口尺寸锁定状态（四边/四角缩放热区 + 顶栏锁图标 + 原生 API）
    const winLocked = Boolean(u.lockWindowSize);
    document.documentElement.setAttribute("data-win-locked", winLocked ? "1" : "0");
    if ($("win-lock-size")) {
      $("win-lock-size").classList.toggle("active", winLocked);
      $("win-lock-size").title = winLocked ? "窗口尺寸已锁定（点击解锁可拖拽四边/四角缩放）" : "锁定窗口尺寸（当前可自由拖拽四边/四角缩放）";
    }
    if ($("win-lock-icon-open")) $("win-lock-icon-open").hidden = winLocked;
    if ($("win-lock-icon-closed")) $("win-lock-icon-closed").hidden = !winLocked;
    if (window.pywebview && window.pywebview.api && window.pywebview.api.set_size_locked) {
      try { window.pywebview.api.set_size_locked(winLocked); } catch (_) {}
    }

    const pEngine = u.previewEngine || "deskmd";
    document.querySelectorAll("[data-pengine]").forEach((b) => {
      b.classList.toggle("active", b.dataset.pengine === pEngine);
    });
    if ($("preview-engine-deskmd-box")) $("preview-engine-deskmd-box").hidden = pEngine !== "deskmd";
    if ($("preview-engine-ql-box")) $("preview-engine-ql-box").hidden = pEngine !== "quicklook";

    const closeAct = u.closeAction || "tray";
    document.querySelectorAll("[data-closeaction]").forEach((b) => {
      b.classList.toggle("active", b.dataset.closeaction === closeAct);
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

    // 更新快捷键提示与渲染列表 + 抽屉速查
    $("search-input").placeholder = `秒搜文件名或正文 (${u.shortcuts.search})...`;
    renderShortcutsList();
    renderToolboxShortcuts();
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

  async function loadMcpInfo() {
    const box = $("mcp-config-code");
    if (!box) return;
    try {
      const info = await api("/api/mcp-info");
      box.textContent = typeof info.config_json === "string"
        ? info.config_json
        : JSON.stringify(info.config_json || {}, null, 2);
      state.mcpAgentPrompt = info.agent_install_prompt || box.textContent;
      if ($("mcp-security-note") && info.security_note) {
        $("mcp-security-note").textContent = info.security_note;
      }
    } catch (_) {
      box.textContent = "无法加载本机 MCP 配置，请重启 DeskMD 后重试";
    }
  }

  async function loadSettings() {
    try {
      const res = await api("/api/settings");
      if (res.ui_settings) applyUiSettings(res.ui_settings);
      if (res.session_state) state.sessionState = { ...res.session_state };
      if (res.system) renderSystemStatus(res.system);
      loadMcpInfo();
    } catch (_) {}
  }

  function renderSystemStatus(sys) {
    if ($("opt-autostart") && sys && typeof sys.autostart_enabled === "boolean") {
      $("opt-autostart").checked = sys.autostart_enabled;
    }
    const winSec = $("settings-win-section");
    const chip = (label, ok) => `<span class="status-chip ${ok ? "ok" : ""}">${ok ? "✓" : "○"} ${label}</span>`;
    if (!sys || !sys.is_windows) {
      const chips = [
        chip(".md 默认打开", Boolean(sys && sys.default_md_progid)),
        chip(".txt 默认打开", Boolean(sys && sys.default_txt_progid)),
        chip("开机自动启动", Boolean(sys && sys.autostart_enabled)),
        chip("苹果液态水滴界面", true),
      ].join("");
      winSec.innerHTML = `
        <div class="settings-section-title">macOS 原生默认打开与系统关联（Apple Silicon M1+）</div>
        <div id="sys-status-bar" class="sys-status-bar">${chips}</div>
        <div class="sys-action-grid">
          <button id="mac-btn-default-md" class="btn btn-primary btn-sm">设为 .md 默认打开软件</button>
          <button id="mac-btn-default-txt" class="btn btn-soft btn-sm">设为 .txt 默认打开软件</button>
        </div>
        <div class="sys-tip-box">提示：点击上方按钮将调用 macOS 原生系统接口一键注册默认打开；也可在访达右键任意 <code>.md</code> → 显示简介 → 全部更改确认。</div>`;
      const btnMd = winSec.querySelector("#mac-btn-default-md");
      const btnTxt = winSec.querySelector("#mac-btn-default-txt");
      if (btnMd) btnMd.onclick = async () => {
        const r = await api("/api/system/default-ext", { method: "POST", body: JSON.stringify({ ext: ".md" }) });
        if (r.status) renderSystemStatus(r.status);
        showToast(r.message || "已设为 .md 默认打开软件");
      };
      if (btnTxt) btnTxt.onclick = async () => {
        const r = await api("/api/system/default-ext", { method: "POST", body: JSON.stringify({ ext: ".txt" }) });
        if (r.status) renderSystemStatus(r.status);
        showToast(r.message || "已设为 .txt 默认打开软件");
      };
      return;
    }
    $("sys-status-bar").innerHTML = [
      chip("右键极速小窗 (.md/.txt)", sys.context_menu_md && sys.context_menu_txt),
      chip(".md 默认关联", sys.default_md_progid),
      chip(".txt 默认关联", sys.default_txt_progid),
      chip("桌面/开始菜单图标", sys.desktop_shortcut && sys.start_menu_shortcut),
      chip("文件夹窗格纯文本预览", sys.explorer_preview_md),
      chip("开机自启", sys.autostart_enabled),
    ].join("");
    $("sys-btn-explorer-preview").dataset.enabled = sys.explorer_preview_md ? "1" : "0";
    $("sys-btn-explorer-preview").textContent = sys.explorer_preview_md ? "关闭文件夹窗格纯文本预览" : "开启文件夹窗格纯文本预览";
    if ($("sys-btn-quicklook")) $("sys-btn-quicklook").disabled = !sys.quicklook_installed;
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

  async function switchTabByOffset(delta) {
    if (!state.openTabs.length) return showToast("当前尚未打开任何笔记");
    if (state.openTabs.length === 1) return showToast("当前仅打开 1 篇笔记，再打开一篇即可快捷切换");
    const curIdx = state.currentFile
      ? state.openTabs.findIndex((t) => normPath(t.path) === normPath(state.currentFile.path))
      : 0;
    const nextIdx = (Math.max(0, curIdx) + delta + state.openTabs.length) % state.openTabs.length;
    const target = state.openTabs[nextIdx];
    if (target) {
      await switchToTab(target.path);
      showToast(`已切换笔记 (${nextIdx + 1}/${state.openTabs.length})：${target.name}`);
    }
  }

  function runShortcutAction(action) {
    if (action === "save") saveCurrentFile(false);
    else if (action === "search") {
      $("sidebar-left").classList.remove("collapsed");
      elSearch.focus();
      elSearch.select();
    } else if (action === "findReplace") openFindBar(false);
    else if (action === "quickOpen") openQuickOpen();
    else if (action === "cycleView") {
      const order = ["read", "split", "write"];
      const next = order[(order.indexOf(state.view) + 1) % order.length];
      setView(next);
    } else if (action === "nextTab") switchTabByOffset(1);
    else if (action === "prevTab") switchTabByOffset(-1);
    else if (action === "toggleSidebar") $("btn-toggle-sidebar").click();
    else if (action === "toggleToc") $("btn-toggle-toc").click();
    else if (action === "toggleZen") setZenMode(!state.zenMode);
    else if (action === "toggleTheme") $("btn-toggle-theme").click();
    else if (action === "copyWechat") copyRichTextWithImages();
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

    // Ctrl+1 ~ Ctrl+9 快速直达对应已打开笔记标签页
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key >= "1" && e.key <= "9") {
      const idx = Number(e.key) - 1;
      if (idx < state.openTabs.length) {
        e.preventDefault();
        const target = state.openTabs[idx];
        switchToTab(target.path);
        showToast(`已切换笔记 (${idx + 1}/${state.openTabs.length})：${target.name}`);
        return;
      }
    }

    // Ctrl+H 直接打开查找与替换展开态
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "h") {
      e.preventDefault();
      openFindBar(true);
      return;
    }

    // 编辑区内置撤回/重做/加粗/斜体快捷键（完整接管 Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z）
    if (elEditor.isFocused() && (e.ctrlKey || e.metaKey) && !e.altKey) {
      const lk = e.key.toLowerCase();
      if (!e.shiftKey && lk === "z") { e.preventDefault(); undoEditor(); return; }
      if ((e.shiftKey && lk === "z") || (!e.shiftKey && lk === "y")) { e.preventDefault(); redoEditor(); return; }
      if (!e.shiftKey && lk === "b") { e.preventDefault(); wrapSelection("**", "**", "加粗文字"); return; }
      if (!e.shiftKey && lk === "i") { e.preventDefault(); wrapSelection("*", "*", "斜体文字"); return; }
    }

    const combo = eventToCombo(e);
    if (!combo) return;
    const matched = Object.entries(state.uiSettings.shortcuts).find(([, v]) => v.toLowerCase() === combo.toLowerCase());
    if (matched) {
      e.preventDefault();
      runShortcutAction(matched[0]);
    }
  });

  // ==================== 多步撤回 / 重做历史栈（低内存限额，兼容所有工具栏/斜杠/排版操作） ====================
  const MAX_HISTORY_STEPS = 120;
  const MAX_HISTORY_CHARS = 2_000_000;
  let historyDebounceTimer = null;

  function makeFreshHistory(value) {
    return { stack: [{ value: String(value || ""), start: 0, end: 0 }], index: 0 };
  }

  function trimHistoryMemory(hist) {
    while (hist.stack.length > MAX_HISTORY_STEPS) {
      hist.stack.shift();
      hist.index = Math.max(0, hist.index - 1);
    }
    let total = hist.stack.reduce((acc, it) => acc + it.value.length, 0);
    while (total > MAX_HISTORY_CHARS && hist.stack.length > 10 && hist.index > 2) {
      const removed = hist.stack.shift();
      total -= removed.value.length;
      hist.index = Math.max(0, hist.index - 1);
    }
  }

  function updateHistoryButtons() {
    const h = state.history;
    const canUndo = Boolean(h && h.index > 0);
    const canRedo = Boolean(h && h.index < h.stack.length - 1);
    if ($("btn-undo")) {
      $("btn-undo").disabled = !canUndo;
      $("btn-undo").title = canUndo ? `撤回 (Ctrl+Z) · 可撤回 ${h.index} 步` : "撤回 (Ctrl+Z)";
    }
    if ($("btn-redo")) {
      $("btn-redo").disabled = !canRedo;
      $("btn-redo").title = canRedo ? `重做 (Ctrl+Y) · 可重做 ${h.stack.length - 1 - h.index} 步` : "重做 (Ctrl+Y / Ctrl+Shift+Z)";
    }
  }

  function resetEditorHistory(content) {
    clearTimeout(historyDebounceTimer);
    state.history = makeFreshHistory(content);
    updateHistoryButtons();
  }

  function pushHistorySnapshot(val, start, end) {
    const h = state.history;
    const cur = h.stack[h.index];
    if (cur && cur.value === val) {
      cur.start = start;
      cur.end = end;
      updateHistoryButtons();
      return;
    }
    if (h.index < h.stack.length - 1) {
      h.stack = h.stack.slice(0, h.index + 1);
    }
    h.stack.push({ value: val, start, end });
    h.index = h.stack.length - 1;
    trimHistoryMemory(h);
    updateHistoryButtons();
  }

  function scheduleInputHistorySnapshot() {
    clearTimeout(historyDebounceTimer);
    historyDebounceTimer = setTimeout(() => {
      pushHistorySnapshot(elEditor.value, elEditor.selectionStart || 0, elEditor.selectionEnd || 0);
    }, 320);
  }

  function applyEditorChange(nextValue, selStart, selEnd, immediate = true) {
    clearTimeout(historyDebounceTimer);
    // 确保变更前当前文本已在栈顶（防止连续打字未满 320ms 就点工具栏导致丢步）
    pushHistorySnapshot(elEditor.value, elEditor.selectionStart || 0, elEditor.selectionEnd || 0);
    elEditor.value = nextValue;
    elEditor.focus();
    elEditor.setSelectionRange(selStart, selEnd);
    if (immediate) pushHistorySnapshot(nextValue, selStart, selEnd);
    onEditorChanged(true);
  }

  function undoEditor() {
    clearTimeout(historyDebounceTimer);
    // 若用户刚打完字还没入栈，先入栈再撤回
    const h = state.history;
    if (h.stack[h.index] && h.stack[h.index].value !== elEditor.value) {
      pushHistorySnapshot(elEditor.value, elEditor.selectionStart || 0, elEditor.selectionEnd || 0);
    }
    if (h.index <= 0) return showToast("已经是最早一步，无法继续撤回");
    h.index -= 1;
    const snap = h.stack[h.index];
    elEditor.value = snap.value;
    elEditor.focus();
    elEditor.setSelectionRange(snap.start, snap.end);
    updateHistoryButtons();
    closeSlashMenu();
    hideSelectionBubble();
    onEditorChanged(true);
  }

  function redoEditor() {
    clearTimeout(historyDebounceTimer);
    const h = state.history;
    if (h.index >= h.stack.length - 1) return showToast("已经是最新一步");
    h.index += 1;
    const snap = h.stack[h.index];
    elEditor.value = snap.value;
    elEditor.focus();
    elEditor.setSelectionRange(snap.start, snap.end);
    updateHistoryButtons();
    closeSlashMenu();
    hideSelectionBubble();
    onEditorChanged(true);
  }

  function wrapSelection(prefix, suffix, placeholder) {
    const start = elEditor.selectionStart;
    const end = elEditor.selectionEnd;
    const val = elEditor.value;
    const sel = val.slice(start, end) || placeholder;
    const next = val.slice(0, start) + prefix + sel + suffix + val.slice(end);
    applyEditorChange(next, start + prefix.length, start + prefix.length + sel.length, true);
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
      const pos = Math.min(elEditor.selectionStart || 0, text.length);
      applyEditorChange(text, pos, pos, true);
    }
    if (found.length) {
      showToast(`排版已整理（可 Ctrl+Z 撤回）；检出 ${found.length} 处疑似 AI 套话：${found.slice(0, 4).join("、")}`);
    } else {
      showToast(changed ? "已完成中英文排版整理（可 Ctrl+Z 撤回），未检出常见 AI 套话！" : "排版已很规范，未检出常见 AI 套话！");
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
      btn.title = `${ws.name} (${ws.path})\n右键可从侧边栏移除（绝不删硬盘原文件夹）`;
      btn.innerHTML = `<span class="ws-tab-label">${escapeHtml(ws.name)}</span>`;
      btn.onclick = () => selectWorkspace(ws);
      btn.oncontextmenu = (e) => showFileContextMenu(e, { path: ws.path, name: ws.name, isDir: true, isTab: false, removableType: "workspace" });
      box.appendChild(btn);
    });
  }

  function requestRemoveWithConfirm(label, onConfirm) {
    if (state.uiSettings.skipRemoveConfirm) {
      onConfirm();
      return;
    }
    state.pendingRemoveAction = onConfirm;
    $("confirm-remove-desc").textContent = `确定从侧边栏移除「${label}」吗？`;
    $("confirm-remove-skip").checked = false;
    $("confirm-remove-modal").hidden = false;
  }

  async function removeWorkspaceItem(ws) {
    try {
      const res = await api("/api/workspaces/remove", { method: "POST", body: JSON.stringify({ path: ws.path }) });
      state.workspaces = res.workspaces || [];
      const wasActive = state.activeWorkspace && normPath(state.activeWorkspace.path) === normPath(ws.path);
      if (wasActive) {
        state.activeWorkspace = state.workspaces.find((w) => w.exists) || state.workspaces[0] || null;
      }
      renderWorkspaceTabs();
      if (wasActive) {
        if (state.activeWorkspace) await selectWorkspace(state.activeWorkspace);
        else {
          $("tree-title").textContent = "目录文件";
          elTree.innerHTML = `<div class="toc-empty">暂无已挂载文件夹，点上方「+ 文件夹」添加</div>`;
        }
      }
      showToast(`已从侧栏移除「${ws.name}」（硬盘原文件夹完好无损）`);
    } catch (e) {
      showToast(`移除失败：${e.message}`);
    }
  }

  async function removeRecentItem(filePath, clearAll = false) {
    try {
      const res = await api("/api/recent/remove", {
        method: "POST",
        body: JSON.stringify(clearAll ? { clear_all: true } : { path: filePath }),
      });
      state.recentFiles = res.recent_files || [];
      renderRecent();
      showToast(clearAll ? "已清空最近打开列表（未删硬盘文件）" : "已从最近打开移除（未删硬盘文件）");
    } catch (e) {
      showToast(`移除失败：${e.message}`);
    }
  }

  function renderRecent() {
    const block = $("recent-block");
    const list = $("recent-list");
    list.innerHTML = "";
    if (!state.recentFiles.length) { block.hidden = true; return; }
    block.hidden = false;
    state.recentFiles.slice(0, 8).forEach((rf) => {
      const row = document.createElement("div");
      row.className = "recent-item";
      row.title = rf.path;
      const left = document.createElement("span");
      left.className = "tree-label";
      left.style.cssText = "display:flex;align-items:center;gap:6px;min-width:0";
      left.innerHTML = `${SVG_FILE}<span class="tree-label">${escapeHtml(rf.name)}</span>`;
      const right = document.createElement("span");
      right.className = "recent-item-right";
      right.innerHTML = `<span class="recent-parent">${escapeHtml(rf.parent)}</span>`;
      const rmBtn = document.createElement("button");
      rmBtn.className = "recent-remove-btn";
      rmBtn.textContent = "×";
      rmBtn.title = "从侧边栏移除（不删硬盘原文件）";
      rmBtn.onclick = (e) => {
        e.stopPropagation();
        requestRemoveWithConfirm(rf.name, () => removeRecentItem(rf.path, false));
      };
      right.appendChild(rmBtn);
      row.appendChild(left);
      row.appendChild(right);
      row.onclick = () => openFile(rf.path, true);
      row.oncontextmenu = (e) => showFileContextMenu(e, { path: rf.path, name: rf.name, isTab: false, removableType: "recent" });
      list.appendChild(row);
    });
  }

  function flattenTreeFiles(nodes, out = []) {
    for (const node of nodes || []) {
      if (node.type === "dir") flattenTreeFiles(node.children || [], out);
      else out.push({ path: node.path, name: node.name, rel: node.rel || node.name });
    }
    return out;
  }

  async function selectWorkspace(ws) {
    state.activeWorkspace = ws;
    scheduleSaveSession({ lastWorkspacePath: ws.path });
    renderWorkspaceTabs();
    $("tree-title").textContent = `${ws.name} · ${ws.subtitle || ""}`;
    if (!ws.exists) {
      state.workspaceFilesFlat = [];
      elTree.innerHTML = `<div class="toc-empty">目录不存在：${escapeHtml(ws.path)}</div>`;
      return;
    }
    elTree.innerHTML = `<div class="toc-empty">正在读取目录...</div>`;
    try {
      const data = await api(`/api/tree?workspace_path=${encodeURIComponent(ws.path)}`);
      state.workspaceFilesFlat = flattenTreeFiles(data.tree || []);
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
        wrap.dataset.dirPath = node.path;
        const row = document.createElement("div");
        row.className = "tree-dir-row";
        const emptyTag = node.empty ? `<span class="tree-empty-tag">空</span>` : "";
        row.innerHTML = `<span class="tree-caret">▶</span>${SVG_FOLDER}<span class="tree-label">${escapeHtml(node.name)}</span>${emptyTag}`;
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
      t.history = state.history;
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
    state.history = tab.history || makeFreshHistory(tab.content);
    updateHistoryButtons();
    closeSlashMenu();
    hideSelectionBubble();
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

  function parentDirOf(p) {
    const clean = String(p || "").replace(/[\\/]+$/, "");
    const idx = Math.max(clean.lastIndexOf("/"), clean.lastIndexOf("\\"));
    return idx > 0 ? clean.slice(0, idx) : clean;
  }

  function showFileContextMenu(e, target) {
    e.preventDefault();
    e.stopPropagation();
    state.contextTarget = target;
    const menu = $("file-context-menu");
    $("ctx-close-tab").hidden = !target.isTab;
    const rmBtn = $("ctx-remove-item");
    if (rmBtn) {
      rmBtn.hidden = !target.removableType;
      rmBtn.textContent = target.removableType === "workspace"
        ? "从侧边栏移除该文件夹（不删硬盘）"
        : "从最近列表移除（不删硬盘文件）";
    }
    menu.querySelector('[data-ctx="open"]').hidden = Boolean(target.isDir);
    if ($("ctx-new-file")) $("ctx-new-file").hidden = false;
    if ($("ctx-new-folder")) $("ctx-new-folder").hidden = false;
    menu.hidden = false;
    const x = Math.min(e.clientX, window.innerWidth - 230);
    const y = Math.min(e.clientY, window.innerHeight - 260);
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
      } else if (act === "new-file") {
        openNewFileModal(t.isDir ? t.path : parentDirOf(t.path));
      } else if (act === "new-folder") {
        openNewFolderModal(t.isDir ? t.path : parentDirOf(t.path));
      } else if (act === "reveal") {
        try {
          await api("/api/reveal", { method: "POST", body: JSON.stringify({ path: t.path }) });
        } catch (err) {
          showToast(`定位失败：${err.message}`);
        }
      } else if (act === "copy-path") {
        try { await navigator.clipboard.writeText(t.path); showToast("已复制完整路径"); } catch (_) {}
      } else if (act === "copy-name") {
        try { await navigator.clipboard.writeText(t.name); showToast("已复制名称"); } catch (_) {}
      } else if (act === "close-tab") {
        await closeTab(t.path);
      } else if (act === "remove-item") {
        if (t.removableType === "workspace") {
          requestRemoveWithConfirm(t.name, () => removeWorkspaceItem(t));
        } else if (t.removableType === "recent") {
          requestRemoveWithConfirm(t.name, () => removeRecentItem(t.path, false));
        }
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
      resetEditorHistory(data.content);
      closeSlashMenu();
      hideSelectionBubble();
      elBreadcrumb.textContent = data.name;
      elBreadcrumb.title = data.path;
      document.title = "DeskMD";

      const tabEntry = { path: data.path, name: data.name, dir: data.dir, content: data.content, originalContent: data.content, dirty: false, history: state.history };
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
      // 若注册了外部新文件，顺手刷新一下侧边栏最近打开列表
      if (register) {
        api("/api/workspaces").then((w) => { state.recentFiles = w.recent_files || []; renderRecent(); }).catch(() => {});
      }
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

  // 直接读取段落编辑器真实 .ed-line 行坐标（零额外镜像 DOM 内存占用，且天然精准对齐段间距！）
  function ensureMirrorLineRects() {
    const kids = elEditorEl.children;
    const key = `${elEditorEl.clientWidth}:${kids.length}:${elEditorEl.scrollHeight}`;
    if (state.mirrorCacheKey === key && state.mirrorLineRects.length === kids.length) {
      return state.mirrorLineRects;
    }
    const rects = [];
    for (let i = 0; i < kids.length; i++) {
      const c = kids[i];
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

  let tocSpyRaf = 0;
  function updateTocActiveOnScroll() {
    if (tocSpyRaf) return;
    tocSpyRaf = requestAnimationFrame(() => {
      tocSpyRaf = 0;
      const headings = Array.from(elPreview.querySelectorAll("h1, h2, h3, h4"));
      if (!headings.length) return;
      const curTop = elPreviewPane.scrollTop + 48;
      let activeIdx = 0;
      for (let i = 0; i < headings.length; i++) {
        if (headings[i].offsetTop <= curTop) activeIdx = i;
        else break;
      }
      const items = elToc.querySelectorAll(".toc-item");
      items.forEach((it, idx) => it.classList.toggle("active", idx === activeIdx));
    });
  }

  elPreviewPane.addEventListener("scroll", () => {
    scheduleSaveSession({ previewScrollTop: Math.round(elPreviewPane.scrollTop) });
    updateTocActiveOnScroll();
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

  // 鼠标指向 Markdown 某行（rAF 节流 + 精确折行镜像层）；鼠标移出编辑区立刻清除高亮，彻底消除视觉疲劳！
  let hoverRafId = 0;
  let lastHoverY = 0;
  elEditor.addEventListener("mousemove", (e) => {
    if (!state.uiSettings.enableLiveSpotlight || state.view !== "split") return;
    lastHoverY = e.clientY;
    if (hoverRafId) return;
    hoverRafId = requestAnimationFrame(() => {
      hoverRafId = 0;
      const rect = elEditor.getBoundingClientRect();
      const yInContent = lastHoverY - rect.top + elEditor.scrollTop;
      const exactLine = pixelYToExactLogicalLine(yInContent);
      spotlightByLine(exactLine, false);
    });
  });
  elEditor.addEventListener("mouseleave", () => {
    if (hoverRafId) { cancelAnimationFrame(hoverRafId); hoverRafId = 0; }
    clearSpotlight();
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
      if (state.uiSettings.enableTypewriter) {
        elEditor.scrollLineToCenter(row);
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

  const CODE_FILE_LANG = {
    ".html": "html", ".htm": "html", ".svg": "xml", ".xml": "xml",
    ".css": "css", ".js": "javascript", ".ts": "typescript",
    ".json": "json", ".py": "python", ".sh": "bash", ".yaml": "yaml", ".yml": "yaml",
  };

  function getCurrentCodeExt() {
    if (!state.currentFile || !state.currentFile.name) return "";
    const m = state.currentFile.name.toLowerCase().match(/(\.[a-z0-9]+)$/);
    const ext = m ? m[1] : "";
    return CODE_FILE_LANG[ext] ? ext : "";
  }

  async function renderPreview() {
    const md = elEditor.value;
    updateCursorStats();
    if (!state.currentFile && !md.trim()) return;
    state.lastRenderedKey = `${state.currentFile ? state.currentFile.path : ""}:${md.length}:${state.codePreviewMode}`;

    // 代码 / HTML 文件专属高亮与沙盒实时预览模式
    const codeExt = getCurrentCodeExt();
    if (codeExt) {
      const lang = CODE_FILE_LANG[codeExt] || "plaintext";
      const canLive = (codeExt === ".html" || codeExt === ".htm" || codeExt === ".svg");
      const showLive = canLive && state.codePreviewMode === "live";
      elPreview.innerHTML = "";
      const bar = document.createElement("div");
      bar.className = "code-file-bar";
      bar.innerHTML = `<span>代码文件 · <strong>${escapeHtml(state.currentFile.name)}</strong> (${escapeHtml(lang.toUpperCase())})</span>`;
      const right = document.createElement("div");
      right.style.cssText = "display:flex;gap:6px;align-items:center";
      if (canLive) {
        const bCode = document.createElement("button");
        bCode.className = "btn btn-xs " + (!showLive ? "btn-primary" : "btn-soft");
        bCode.textContent = "代码源码";
        bCode.onclick = () => { state.codePreviewMode = "code"; renderPreview(); };
        const bLive = document.createElement("button");
        bLive.className = "btn btn-xs " + (showLive ? "btn-primary" : "btn-soft");
        bLive.textContent = "▶ 网页实时预览";
        bLive.onclick = () => { state.codePreviewMode = "live"; renderPreview(); };
        right.appendChild(bCode);
        right.appendChild(bLive);
      }
      const bCopy = document.createElement("button");
      bCopy.className = "btn btn-xs btn-soft";
      bCopy.textContent = "一键复制代码";
      bCopy.onclick = () => copyPlainText(md, "已复制完整代码内容");
      right.appendChild(bCopy);
      bar.appendChild(right);
      elPreview.appendChild(bar);

      if (showLive) {
        const ifr = document.createElement("iframe");
        ifr.className = "code-inline-iframe";
        ifr.setAttribute("sandbox", "allow-scripts");
        ifr.srcdoc = codeExt === ".svg"
          ? `<!DOCTYPE html><html><body style="margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#faf9f6">${md}</body></html>`
          : md;
        elPreview.appendChild(ifr);
      } else {
        const pre = document.createElement("pre");
        const code = document.createElement("code");
        code.className = `language-${lang}`;
        code.textContent = md;
        pre.appendChild(code);
        elPreview.appendChild(pre);
        if (window.hljs) {
          try { window.hljs.highlightElement(code); } catch (_) {}
        }
      }
      elToc.innerHTML = `<div class="toc-empty">代码文件模式（${escapeHtml(lang.toUpperCase())}）</div>`;
      return;
    }

    // 按需懒加载 KaTeX（仅含数学公式时加载）
    if (/(?:\$\$[\s\S]+?\$\$|(?<!\$)\$(?!\$)[^\n$]+?\$)/.test(md) && !window.katex) {
      await ensureScript("/static/vendor/katex.min.js", () => Boolean(window.katex));
    }

    state.tableBlocks = extractMarkdownTables(md);
    state.lastSpotlightLine = -1;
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
      } else {
        if (window.hljs) {
          try { window.hljs.highlightElement(codeEl); } catch (_) {}
        }
        const preEl = codeEl.parentElement;
        if (preEl && !preEl.querySelector(".code-block-actions")) {
          preEl.classList.add("code-block-wrap");
          const rawCode = codeEl.textContent || "";
          const actions = document.createElement("div");
          actions.className = "code-block-actions";
          if (/\blanguage-(html|htm|svg)\b/i.test(cls)) {
            const pvBtn = document.createElement("button");
            pvBtn.className = "code-action-btn";
            pvBtn.textContent = "▶ 实时预览";
            pvBtn.onclick = (e) => {
              e.stopPropagation();
              const isSvg = /\blanguage-svg\b/i.test(cls);
              const docHtml = isSvg
                ? `<!DOCTYPE html><html><body style="margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#fff">${rawCode}</body></html>`
                : rawCode;
              openHtmlModal("sandbox", docHtml, "代码块实时沙盒预览");
            };
            actions.appendChild(pvBtn);
          }
          const cpBtn = document.createElement("button");
          cpBtn.className = "code-action-btn";
          cpBtn.textContent = "复制";
          cpBtn.onclick = (e) => {
            e.stopPropagation();
            copyPlainText(rawCode, "已复制代码块");
          };
          actions.appendChild(cpBtn);
          preEl.appendChild(actions);
        }
      }
    });

    if (mermaidNodes.length) {
      await ensureScript("/static/vendor/mermaid.min.js", () => Boolean(window.mermaid));
      if (window.mermaid) {
        try {
          const isDark = document.documentElement.getAttribute("data-dark") === "1";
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
          const pos = elEditor.selectionStart || 0;
          applyEditorChange(updated, pos, pos, true);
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
      const next = lines.join("\n");
      applyEditorChange(next, Math.min(elEditor.selectionStart || 0, next.length), Math.min(elEditor.selectionStart || 0, next.length), true);
    } else {
      insertAtCursor(`\n${newMd}\n\n`);
    }
    $("table-modal").hidden = true;
    showToast("表格已写回 Markdown（可 Ctrl+Z 撤回）");
  };
  $("tbl-cancel").onclick = $("btn-close-table-modal").onclick = () => { $("table-modal").hidden = true; };
  $("btn-insert-table").onclick = () => openTableEditor(-1);

  // ==================== 粘图存本地相对路径 + 纯文本无污染粘贴 ====================
  elEditor.addEventListener("paste", async (e) => {
    const items = Array.from((e.clipboardData || {}).items || []);
    const imgItem = items.find((it) => it.type && it.type.startsWith("image/"));
    if (imgItem) {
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
      return;
    }
    const plain = (e.clipboardData && e.clipboardData.getData("text/plain")) || "";
    if (plain) {
      e.preventDefault();
      insertAtCursor(plain.replace(/\r\n?/g, "\n"));
      elEditor.scrollCaretIntoView();
    }
  });

  function insertAtCursor(snippet, cursorOffset = null) {
    const start = elEditor.selectionStart;
    const end = elEditor.selectionEnd;
    const next = elEditor.value.slice(0, start) + snippet + elEditor.value.slice(end);
    const pos = cursorOffset !== null ? start + cursorOffset : start + snippet.length;
    applyEditorChange(next, pos, pos, true);
  }

  let renderTimer = null;
  function onEditorChanged(fromHistoryOp = false) {
    state.dirty = elEditor.value !== state.originalContent;
    if (!fromHistoryOp) scheduleInputHistorySnapshot();
    syncActiveTabBuffer();
    updateSaveBadge();
    renderTabsBar();
    scheduleAutoSave();
    clearTimeout(renderTimer);
    renderTimer = setTimeout(renderPreview, 120);
  }
  // ==================== 成对符号自动补全 + 划词包裹 + 中文输入法括号智能闭合 ====================
  const AUTO_PAIR_MAP = {
    "(": ")", "[": "]", "{": "}", "`": "`",
    "「": "」", "【": "】", "（": "）", "《": "》", "“": "”",
  };
  const WRAP_ONLY_MAP = { "*": "*", "~": "~", "=": "=", '"': '"' };
  const CLOSING_SET = new Set(Object.values(AUTO_PAIR_MAP));
  const IME_OPEN_PAIRS = { "「": "」", "【": "】", "（": "）", "《": "》", "“": "”" };
  let prevInputLen = 0;
  elEditor.addEventListener("focus", () => { prevInputLen = elEditor.value.length; });

  function maybeAutoCloseImeBracket() {
    if (!state.uiSettings.enableAutoPairs) return;
    const val = elEditor.value;
    const pos = elEditor.selectionStart;
    if (pos !== elEditor.selectionEnd || pos < 1) { prevInputLen = val.length; return; }
    if (val.length === prevInputLen + 1) {
      const ch = val[pos - 1];
      const closer = IME_OPEN_PAIRS[ch];
      const nextCh = val[pos] || "";
      if (closer && nextCh !== closer && (!nextCh || /[\s\n，。！？；：、)\]】」）》”]/.test(nextCh))) {
        const nextVal = val.slice(0, pos) + closer + val.slice(pos);
        applyEditorChange(nextVal, pos, pos, true);
        prevInputLen = nextVal.length;
        return;
      }
    }
    prevInputLen = val.length;
  }

  function handleSmartIndent(outdent) {
    const val = elEditor.value;
    const start = elEditor.selectionStart;
    const end = elEditor.selectionEnd;
    const lineStart = val.lastIndexOf("\n", start - 1) + 1;
    const lineEndIdx = val.indexOf("\n", end);
    const blockEnd = lineEndIdx < 0 ? val.length : lineEndIdx;
    const block = val.slice(lineStart, blockEnd);
    const isMultiLine = block.includes("\n");
    const isListLine = /^\s*(?:[-*+•▸]\s|\d+\.\s|[①-⑳]\s?|>\s)/.test(block);

    if (!isMultiLine && !isListLine && !outdent) {
      insertAtCursor("  ");
      return;
    }
    const lines = block.split("\n");
    let firstDelta = 0;
    let totalDelta = 0;
    const updated = lines.map((line, i) => {
      if (outdent) {
        const m = line.match(/^( {1,2}|\t)/);
        if (!m) return line;
        const d = -m[0].length;
        if (i === 0) firstDelta = d;
        totalDelta += d;
        return line.slice(m[0].length);
      }
      if (i === 0) firstDelta = 2;
      totalDelta += 2;
      return "  " + line;
    }).join("\n");

    const next = val.slice(0, lineStart) + updated + val.slice(blockEnd);
    const newStart = Math.max(lineStart, start + firstDelta);
    const newEnd = Math.max(newStart, end + totalDelta);
    applyEditorChange(next, newStart, newEnd, true);
  }

  elEditor.addEventListener("input", () => {
    if (elEditor.isComposing) return;
    elEditor.normalizeDomIfNeeded();
    maybeAutoCloseImeBracket();
    onEditorChanged(false);
    checkSlashCommandTrigger();
    hideSelectionBubble();
  });

  // ==================== 工具栏可折叠抽屉：常用符号、精美标号与快捷键速查 ====================
  const TOOLBOX_SYMBOLS = [
    { label: "☑️", insert: "☑️ ", title: "勾选复选框" },
    { label: "✅", insert: "✅ ", title: "已完成/通过" },
    { label: "❌", insert: "❌ ", title: "否决/错误" },
    { label: "⚠️", insert: "⚠️ ", title: "警告提醒" },
    { label: "💡", insert: "💡 ", title: "灵感提示" },
    { label: "📌", insert: "📌 ", title: "置顶重点" },
    { label: "🔥", insert: "🔥 ", title: "高优/热点" },
    { label: "🎯", insert: "🎯 ", title: "核心目标" },
    { label: "⭐", insert: "⭐ ", title: "星标推荐" },
    { label: "✨", insert: "✨ ", title: "亮点" },
    { label: "⏳", insert: "⏳ ", title: "进行中/待办" },
    { label: "🔒", insert: "🔒 ", title: "隐私/锁定" },
    { label: "→", insert: " → ", title: "右箭头推导" },
    { label: "⇒", insert: " ⇒ ", title: "双线结论箭头" },
    { label: "·", insert: " · ", title: "优雅间隔点" },
    { label: "—", insert: "——", title: "中文破折号" },
    { label: "「」", wrap: ["「", "」"], title: "直角书名/强调引号" },
    { label: "【】", wrap: ["【", "】"], title: "方头重点括号" },
  ];

  const TOOLBOX_MARKERS = [
    { label: "① 序号", insert: "\n① ", title: "圆圈标号（回车自动续写 ② ③）" },
    { label: "01. 序号", insert: "\n01. ", title: "杂志双位序号（回车自动续写 02.）" },
    { label: "☑️ 待办", insert: "\n- [ ] ", title: "交互勾选待办（回车自动续写）" },
    { label: "• 要点", insert: "\n• ", title: "极简圆点列表（回车自动续写）" },
    { label: "▸ 小节", insert: "\n▸ ", title: "三角引导点（回车自动续写）" },
    { label: "📌 重点", insert: "\n📌 **重点**：", title: "重点标注句" },
    { label: "💡 提示卡", insert: "\n> [!TIP]\n> ", title: "绿色提示卡片" },
    { label: "── 分割", insert: "\n---\n\n", title: "章节分割线" },
  ];

  function renderToolboxContent() {
    const symBox = $("toolbox-symbols");
    const mkBox = $("toolbox-markers");
    if (symBox) {
      symBox.innerHTML = "";
      TOOLBOX_SYMBOLS.forEach((s) => {
        const b = document.createElement("button");
        b.className = "sym-chip";
        b.textContent = s.label;
        b.title = s.title;
        b.onclick = (e) => {
          e.stopPropagation();
          if (s.wrap) wrapSelection(s.wrap[0], s.wrap[1], "文字");
          else insertAtCursor(s.insert);
        };
        symBox.appendChild(b);
      });
    }
    if (mkBox) {
      mkBox.innerHTML = "";
      TOOLBOX_MARKERS.forEach((m) => {
        const b = document.createElement("button");
        b.className = "sym-chip";
        b.textContent = m.label;
        b.title = m.title;
        b.onclick = (e) => {
          e.stopPropagation();
          insertAtCursor(m.insert);
        };
        mkBox.appendChild(b);
      });
    }
    renderToolboxShortcuts();
  }

  function renderToolboxShortcuts() {
    const scBox = $("toolbox-shortcuts");
    if (!scBox) return;
    const sc = (state.uiSettings && state.uiSettings.shortcuts) || DEFAULT_SHORTCUTS;
    const pairs = [
      ["撤回", "Ctrl+Z"],
      ["重做", "Ctrl+Y"],
      ["快捷排版", "/"],
      ["切笔记", sc.nextTab || "Ctrl+Tab"],
      ["保存", sc.save || "Ctrl+S"],
      ["秒搜", sc.search || "Ctrl+K"],
      ["专注", sc.toggleZen || "Ctrl+Shift+Z"],
      ["切视图", sc.cycleView || "Ctrl+E"],
    ];
    scBox.innerHTML = pairs.map(([k, v]) => `<span class="sc-chip">${k} <kbd>${escapeHtml(v)}</kbd></span>`).join("");
  }

  function setToolboxExpanded(expanded, persist = true) {
    state.toolboxExpanded = Boolean(expanded);
    const box = $("editor-toolbox");
    const btn = $("btn-toggle-toolbox");
    if (box) box.hidden = !state.toolboxExpanded || !state.uiSettings.enableEditorToolbar;
    if (btn) btn.classList.toggle("active", state.toolboxExpanded);
    if (persist) scheduleSaveSession({ toolboxExpanded: state.toolboxExpanded });
  }

  // ==================== 沉浸式写作三件套：斜杠 / 命令（28 项全集）+ 智能回车续写 + 划词气泡 ====================
  const SLASH_COMMANDS = [
    // 标题结构
    { tag: "标题", icon: "H1", title: "一级主标题", desc: "# 文章大标题", keys: "h1 title heading biaoti 一级 标题 大标题", snippet: "# " },
    { tag: "标题", icon: "H2", title: "二级章节标题", desc: "## 清晰区分文章主章节", keys: "h2 heading biaoti 二级 标题 章节", snippet: "## " },
    { tag: "标题", icon: "H3", title: "三级小标题", desc: "### 细分论点与步骤", keys: "h3 biaoti 三级 小标题", snippet: "### " },
    { tag: "标题", icon: "H4", title: "四级子标题", desc: "#### 更细粒度的条目标题", keys: "h4 biaoti 四级 子标题", snippet: "#### " },
    // 标号与清单
    { tag: "标号", icon: "☑️", title: "待办清单", desc: "可交互勾选的任务项 (- [ ] )", keys: "todo task daiban 待办 清单 勾选 ☑️", snippet: "- [ ] " },
    { tag: "标号", icon: "①", title: "圆圈标号", desc: "① ② ③ 优雅序号（回车自动递增）", keys: "circle yuanquan biaohao xuhao 圆圈 标号 序号 1", snippet: "① " },
    { tag: "标号", icon: "01", title: "杂志双位序号", desc: "01. 02. 03. 精致编号（回车递增）", keys: "num 01 xuhao biaohao 序号 编号 清单", snippet: "01. " },
    { tag: "标号", icon: "1.", title: "普通有序列表", desc: "1. 2. 3. 标准数字编号（回车递增）", keys: "ol order list 1 youxu 有序 数字 列表", snippet: "1. " },
    { tag: "标号", icon: "-", title: "无序要点列表", desc: "- 简洁要点项（回车续写）", keys: "ul bullet wuxu liebiao 无序 列表 要点", snippet: "- " },
    { tag: "标号", icon: "•", title: "圆点引导清单", desc: "• 轻量阅读感圆点列表", keys: "dot yuandian 圆点 清单", snippet: "• " },
    { tag: "标号", icon: "▸", title: "三角引导条目", desc: "▸ 精致层级引导小项", keys: "arrow sanjiao 三角 条目", snippet: "▸ " },
    { tag: "重点", icon: "📌", title: "重点标注句", desc: "📌 **核心观点**：直接写正文", keys: "pin zhongdian 重点 置顶 核心", snippet: "📌 **核心观点**：" },
    // 文本样式与引用
    { tag: "样式", icon: "B", title: "加粗强调", desc: "**加粗重点词**", keys: "bold jiacu 加粗 重点", snippet: "**重点文字**", cursorOffset: 2 },
    { tag: "样式", icon: "🖍", title: "荧光高亮", desc: "==荧光笔标出关键句==", keys: "mark highlight gaoliang 高亮 荧光", snippet: "==重点高亮==", cursorOffset: 2 },
    { tag: "样式", icon: "S", title: "删除线", desc: "~~划掉旧方案或已废弃项~~", keys: "strike del shanchuxian 删除线", snippet: "~~已删除内容~~", cursorOffset: 2 },
    { tag: "样式", icon: "`c`", title: "行内代码", desc: "`命令或变量名`", keys: "inline code hangnei 行内 代码", snippet: "`code`", cursorOffset: 1 },
    { tag: "引用", icon: "💬", title: "优雅引用块", desc: "带左竖线与柔雾底色的引用段落", keys: "quote yinyong 引用 金句", snippet: "> " },
    // 提示卡片
    { tag: "卡片", icon: "💡", title: "提示卡片 (TIP)", desc: "柔和绿色建议卡片", keys: "tip callout tishi 提示 建议 卡片", snippet: "> [!TIP]\n> " },
    { tag: "卡片", icon: "📘", title: "说明卡片 (NOTE)", desc: "柔和蓝色背景说明卡片", keys: "note shuoming 说明 备注 卡片", snippet: "> [!NOTE]\n> " },
    { tag: "卡片", icon: "⚠️", title: "警告卡片 (WARN)", desc: "琥珀色注意事项卡片", keys: "warn warning jinggao 警告 注意 避坑", snippet: "> [!WARNING]\n> " },
    { tag: "卡片", icon: "🔴", title: "红线重点 (IMPORTANT)", desc: "醒目红框核心红线", keys: "important hongxian 红线 重点 关键", snippet: "> [!IMPORTANT]\n> " },
    // 结构与媒体
    { tag: "结构", icon: "──", title: "章节分割线", desc: "清爽分隔上下文段落", keys: "hr divider fengexian 分割线 隔断", snippet: "---\n\n" },
    { tag: "结构", icon: "📊", title: "可视化表格", desc: "弹窗像 Excel 一样填表格", keys: "table biaoge 表格 对比", action: "table" },
    { tag: "结构", icon: "🆚", title: "双栏对比卡片", desc: "左右双栏展示利弊/方案对比", keys: "compare duibi 对比 双栏 方案", snippet: '\n<div class="md-compare">\n  <div class="md-compare-card">\n    <h4>方案 A</h4>\n    <ul><li>要点一</li></ul>\n  </div>\n  <div class="md-compare-card">\n    <h4>方案 B</h4>\n    <ul><li>要点一</li></ul>\n  </div>\n</div>\n\n' },
    { tag: "组件", icon: "📈", title: "进度条", desc: "可视化进度条 [[progress:75%]]", keys: "progress jindu 进度条", snippet: "[[progress:75% 当前进度]]\n" },
    { tag: "组件", icon: "📂", title: "折叠抽屉", desc: "点击展开隐藏详细内容", keys: "details zhedie 折叠 抽屉 隐藏", snippet: "<details>\n<summary>点击展开详情</summary>\n\n这里写折叠内容\n\n</details>\n" },
    { tag: "组件", icon: "🏷️", title: "状态徽章", desc: "彩色胶囊标签（已完成/进行中）", keys: "badge huizhang 徽章 状态 标签", snippet: "[[badge:green:已完成]] " },
    { tag: "组件", icon: "⌨️", title: "键盘快捷键样式", desc: "<kbd>Ctrl</kbd> + <kbd>S</kbd>", keys: "kbd key jianpan 键盘 快捷键", snippet: "<kbd>Ctrl</kbd> + <kbd>K</kbd>" },
    // 链接、时间与代码图表
    { tag: "媒体", icon: "🔗", title: "超链接", desc: "[链接文字](https://example.com)", keys: "link url lianjie 超链接 网址", snippet: "[链接文字](https://)", cursorOffset: 1 },
    { tag: "媒体", icon: "🖼️", title: "插入图片", desc: "![图片说明](assets/img.png)", keys: "image img pic tupian 图片 插图", snippet: "![图片说明](assets/)", cursorOffset: 2 },
    { tag: "模板", icon: "🕒", title: "当前日期时间", desc: "一键插入此时此刻 YYYY-MM-DD HH:MM", keys: "time date now riqi shijian 日期 时间", action: "timestamp" },
    { tag: "模板", icon: "📝", title: "会议/复盘模板", desc: "一键插入目标-结论-待办结构", keys: "meeting fupan huiyi 会议 复盘 模板", action: "meeting" },
    { tag: "模板", icon: "📑", title: "YAML 文档属性头", desc: "顶部标题/日期/标签元信息块", keys: "yaml frontmatter meta 属性 头", action: "frontmatter" },
    { tag: "模板", icon: "¹", title: "尾注 / 引用脚注", desc: "文末补充来源说明 [^1]", keys: "footnote jiaozhu weizhu 脚注 尾注 出处", snippet: "这里补充参考观点[^1]。\n\n[^1]: 参考来源说明。\n" },
    { tag: "代码", icon: "💻", title: "代码块", desc: "带语法高亮的代码块", keys: "code daima 代码", snippet: "```text\n\n```", cursorOffset: 8 },
    { tag: "图表", icon: "🔀", title: "Mermaid 流程图", desc: "离线渲染清晰流程走向图", keys: "mermaid flow liuchengtu 流程图 图表", snippet: "\n```mermaid\nflowchart LR\n  A[想法] --> B[执行] --> C[验收]\n```\n" },
    { tag: "图表", icon: "🧠", title: "Mermaid 思维导图", desc: "离线渲染树状思维导图", keys: "mindmap siweidaotu 思维导图 脑图", snippet: "\n```mermaid\nmindmap\n  root((核心主题))\n    方向一\n      要点 A\n    方向二\n      要点 B\n```\n" },
    { tag: "公式", icon: "∑", title: "数学公式 (KaTeX)", desc: "块级 LaTeX 数学公式", keys: "math latex gongshi 公式 数学", snippet: "\n$$\nE = mc^2\n$$\n" },
  ];

  function getCaretOverlayCoords(charIdx) {
    const val = elEditor.value.slice(0, charIdx);
    const lines = val.split("\n");
    const rowNo = lines.length;
    const colLen = (lines[rowNo - 1] || "").length;
    const lineEl = elEditor.getLineElement(rowNo);
    const cs = getComputedStyle(elEditorEl);
    const padLeft = parseFloat(cs.paddingLeft) || 28;
    let top = 48;
    if (lineEl) {
      top = Math.max(8, lineEl.offsetTop + lineEl.offsetHeight - elEditor.scrollTop + 4);
    } else {
      const lh = parseFloat(cs.lineHeight) || 24;
      top = Math.max(8, 24 + rowNo * lh - elEditor.scrollTop + 4);
    }
    const estLeft = padLeft + Math.min(colLen * 9, elEditor.clientWidth - 330);
    return {
      top: Math.min(top, Math.max(20, elEditor.clientHeight - 260)),
      left: Math.max(12, Math.min(estLeft, Math.max(12, elEditor.clientWidth - 324))),
    };
  }

  function closeSlashMenu() {
    state.slash.open = false;
    state.slash.triggerPos = -1;
    if ($("slash-menu")) $("slash-menu").hidden = true;
  }

  function renderSlashMenuList() {
    const list = $("slash-menu-list");
    if (!list) return;
    const q = state.slash.query.trim().toLowerCase();
    const matched = q
      ? SLASH_COMMANDS.filter((c) => c.title.toLowerCase().includes(q) || c.desc.toLowerCase().includes(q) || c.keys.toLowerCase().includes(q))
      : SLASH_COMMANDS;
    state.slash.items = matched;
    if (state.slash.activeIdx >= matched.length) state.slash.activeIdx = 0;

    if (!matched.length) {
      list.innerHTML = `<div class="slash-empty">未找到匹配“${escapeHtml(q)}”的格式，按 Esc 关闭</div>`;
      return;
    }
    list.innerHTML = "";
    matched.forEach((item, idx) => {
      const btn = document.createElement("button");
      btn.className = "slash-item" + (idx === state.slash.activeIdx ? " active" : "");
      const tagHtml = item.tag ? `<span class="slash-tag">${escapeHtml(item.tag)}</span>` : "";
      btn.innerHTML = `<span class="slash-icon">${escapeHtml(item.icon)}</span><span class="slash-text"><span class="slash-title-row"><span class="slash-title">${escapeHtml(item.title)}</span>${tagHtml}</span><span class="slash-desc">${escapeHtml(item.desc)}</span></span>`;
      btn.onmousedown = (e) => {
        e.preventDefault();
        executeSlashCommand(item);
      };
      list.appendChild(btn);
    });
    const activeEl = list.children[state.slash.activeIdx];
    if (activeEl) activeEl.scrollIntoView({ block: "nearest" });
  }

  function executeSlashCommand(item) {
    const trig = state.slash.triggerPos;
    const curEnd = elEditor.selectionEnd;
    closeSlashMenu();
    if (trig < 0) return;

    const before = elEditor.value.slice(0, trig);
    const after = elEditor.value.slice(curEnd);

    if (item.action === "table") {
      applyEditorChange(before + after, trig, trig, true);
      openTableEditor(-1);
      return;
    }
    let snippet = item.snippet || "";
    if (item.action === "meeting") {
      snippet = `## ${nowStamp().slice(0, 10)} 会议 / 复盘记录\n\n- **核心目标**：\n- **已拍板决定**：\n- **下一步行动**：\n  - [ ] 行动项 1\n\n`;
    } else if (item.action === "timestamp") {
      snippet = nowStamp();
    } else if (item.action === "frontmatter") {
      snippet = `---\ntitle: 文档标题\ndate: ${nowStamp()}\ntags: [笔记]\n---\n\n`;
    }
    const next = before + snippet + after;
    const caretPos = item.cursorOffset !== undefined ? trig + item.cursorOffset : trig + snippet.length;
    applyEditorChange(next, caretPos, caretPos, true);
  }

  function checkSlashCommandTrigger() {
    if (!state.uiSettings.enableSlashMenu) return closeSlashMenu();
    const pos = elEditor.selectionStart;
    if (pos !== elEditor.selectionEnd) return closeSlashMenu();
    const lineStart = elEditor.value.lastIndexOf("\n", pos - 1) + 1;
    const beforeCursor = elEditor.value.slice(lineStart, pos);
    // 同时支持英文 / 、中文全角 ／ 、以及中文输入法连续两次顿号 、、 （彻底免切输入法！）
    const m = beforeCursor.match(/(?:^|\s)(\/|／|、、)([^\s/／、]{0,16})$/);
    if (!m) return closeSlashMenu();
    const trigToken = m[1];
    const queryStr = m[2] || "";
    const relIdx = beforeCursor.length - trigToken.length - queryStr.length;
    state.slash.triggerPos = lineStart + relIdx;
    state.slash.query = queryStr;
    state.slash.activeIdx = 0;
    state.slash.open = true;

    const menu = $("slash-menu");
    const coords = getCaretOverlayCoords(state.slash.triggerPos);
    menu.style.left = `${coords.left}px`;
    menu.style.top = `${coords.top}px`;
    $("slash-menu-hint").textContent = state.slash.query ? `筛选：${trigToken}${state.slash.query}` : "快捷插入格式与标号（支持 /、／、、、 与中英文筛选）";
    menu.hidden = false;
    renderSlashMenuList();
  }

  // 智能回车续写：待办、列表、双位序号(01.)、普通序号(1.)、圆圈标号(①②③)、引用(>)
  const CIRCLE_NUMS = "①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳";
  function handleSmartEnter(e) {
    if (!state.uiSettings.enableSmartList || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return false;
    const start = elEditor.selectionStart;
    const end = elEditor.selectionEnd;
    if (start !== end) return false;
    const val = elEditor.value;
    const lineStart = val.lastIndexOf("\n", start - 1) + 1;
    const lineText = val.slice(lineStart, start);

    // 1. 待办清单
    let m = lineText.match(/^(\s*[-*+]\s+\[[ xX]\]\s+)(.*)$/);
    if (m) {
      e.preventDefault();
      if (!m[2].trim()) {
        applyEditorChange(val.slice(0, lineStart) + val.slice(start), lineStart, lineStart, true);
      } else {
        const nextPrefix = m[1].replace(/\[[xX]\]/, "[ ]");
        insertAtCursor(`\n${nextPrefix}`);
      }
      return true;
    }

    // 2. 圆圈标号 ① ② ③
    m = lineText.match(/^(\s*)([①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳])(\s*)(.*)$/);
    if (m) {
      e.preventDefault();
      if (!m[4].trim()) {
        applyEditorChange(val.slice(0, lineStart) + val.slice(start), lineStart, lineStart, true);
      } else {
        const idx = CIRCLE_NUMS.indexOf(m[2]);
        const nextChar = idx >= 0 && idx + 1 < CIRCLE_NUMS.length ? CIRCLE_NUMS[idx + 1] : "•";
        insertAtCursor(`\n${m[1]}${nextChar}${m[3] || " "}`);
      }
      return true;
    }

    // 3. 数字序号 1. / 01. （保留双位补零风格！）
    m = lineText.match(/^(\s*)(\d+)(\.\s+)(.*)$/);
    if (m) {
      e.preventDefault();
      if (!m[4].trim()) {
        applyEditorChange(val.slice(0, lineStart) + val.slice(start), lineStart, lineStart, true);
      } else {
        const rawNum = m[2];
        const nextNum = String(Number(rawNum) + 1);
        const padded = rawNum.length >= 2 && rawNum.startsWith("0") ? nextNum.padStart(rawNum.length, "0") : nextNum;
        insertAtCursor(`\n${m[1]}${padded}${m[3]}`);
      }
      return true;
    }

    // 4. 无序列表 / 圆点 / 三角 / 引用
    m = lineText.match(/^(\s*(?:[-*+•▸]|>)\s+)(.*)$/);
    if (m) {
      e.preventDefault();
      if (!m[2].trim()) {
        applyEditorChange(val.slice(0, lineStart) + val.slice(start), lineStart, lineStart, true);
      } else {
        insertAtCursor(`\n${m[1]}`);
      }
      return true;
    }
    return false;
  }

  // 划词迷你排版气泡（写完顺手一划，无痛美化格式/标号）
  function hideSelectionBubble() {
    const b = $("selection-bubble");
    if (b) b.hidden = true;
  }

  function maybeShowSelectionBubble() {
    const bubble = $("selection-bubble");
    if (!bubble || !state.uiSettings.enableSmartList || state.slash.open) return hideSelectionBubble();
    const start = elEditor.selectionStart;
    const end = elEditor.selectionEnd;
    if (end <= start || !elEditor.value.slice(start, end).trim()) return hideSelectionBubble();
    const coords = getCaretOverlayCoords(start);
    bubble.hidden = false;
    const top = Math.max(8, coords.top - 58);
    const left = Math.max(12, Math.min(coords.left, Math.max(12, elEditor.clientWidth - 360)));
    bubble.style.top = `${top}px`;
    bubble.style.left = `${left}px`;
  }

  function applyBubbleFormat(kind) {
    const start = elEditor.selectionStart;
    const end = elEditor.selectionEnd;
    const val = elEditor.value;
    const selected = val.slice(start, end);
    hideSelectionBubble();
    if (!selected) return;

    if (kind === "bold") return wrapSelection("**", "**", "加粗文字");
    if (kind === "mark") return wrapSelection("==", "==", "重点高亮");
    const lines = selected.split("\n");
    let transformed = "";
    if (kind === "quote") {
      transformed = lines.map((l) => (l.trim() ? `> ${l.replace(/^>\s*/, "")}` : l)).join("\n");
    } else if (kind === "todo") {
      transformed = lines.map((l) => (l.trim() ? `- [ ] ${l.replace(/^([-*+]\s+\[[ xX]\]\s+|[-*+•▸]\s+)/, "")}` : l)).join("\n");
    } else if (kind === "circle") {
      let n = 0;
      transformed = lines.map((l) => {
        if (!l.trim()) return l;
        const ch = CIRCLE_NUMS[n++] || `${n}.`;
        return `${ch} ${l.replace(/^([①-⑳]\s*|\d+\.\s+|[-*+•▸]\s+)/, "")}`;
      }).join("\n");
    } else if (kind === "num01") {
      let n = 1;
      transformed = lines.map((l) => {
        if (!l.trim()) return l;
        const num = String(n++).padStart(2, "0");
        return `${num}. ${l.replace(/^([①-⑳]\s*|\d+\.\s+|[-*+•▸]\s+)/, "")}`;
      }).join("\n");
    } else if (kind === "pin") {
      transformed = lines.map((l) => (l.trim() ? `📌 ${l.replace(/^📌\s*/, "")}` : l)).join("\n");
    }
    const next = val.slice(0, start) + transformed + val.slice(end);
    applyEditorChange(next, start, start + transformed.length, true);
  }

  $("selection-bubble").querySelectorAll("button").forEach((btn) => {
    btn.onmousedown = (e) => {
      e.preventDefault();
      applyBubbleFormat(btn.dataset.bubble);
    };
  });
  elEditor.addEventListener("mouseup", () => setTimeout(maybeShowSelectionBubble, 15));
  elEditor.addEventListener("keyup", (e) => {
    if (e.shiftKey) maybeShowSelectionBubble();
  });
  elEditor.addEventListener("scroll", () => {
    closeSlashMenu();
    hideSelectionBubble();
  });

  // ==================== 5 套旗舰杂志公众号内联复制（带 Base64 图片内嵌） & HTML/代码沙盒弹窗 ====================
  const SKIN_INLINE = {
    "business-blue": {
      wrap: "font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;font-size:15.5px;line-height:1.85;color:#1e293b;letter-spacing:0.015em;padding:4px 2px;",
      h1: "font-size:23px;font-weight:700;color:#0f2557;border-bottom:3px solid #2563eb;padding-bottom:10px;margin:20px 0 16px;letter-spacing:0.01em;",
      h2: "font-size:18px;font-weight:700;color:#1d4ed8;border-left:4px solid #2563eb;background:#f0f6ff;padding:7px 14px;border-radius:0 8px 8px 0;margin:24px 0 12px;",
      h3: "font-size:16px;font-weight:700;color:#1e293b;margin:18px 0 8px;",
      blockquote: "margin:16px 0;padding:13px 16px;border-left:4px solid #3b82f6;background:#f0f6ff;color:#334155;border-radius:0 10px 10px 0;",
      strong: "color:#1d4ed8;font-weight:700;",
      th: "border:1px solid #cbd5e1;background:#eff6ff;color:#1e3a8a;padding:9px 11px;text-align:left;font-weight:700;",
    },
    "warm-paper": {
      wrap: "font-family:'Songti SC','Noto Serif SC','PingFang SC','Microsoft YaHei',serif;font-size:15.5px;line-height:1.9;color:#332920;background:#fbf7ee;padding:18px 16px;border-radius:10px;border:1px solid #e6dac4;",
      h1: "font-size:23px;font-weight:700;color:#5c3718;text-align:center;border-bottom:3px double #d1b892;padding-bottom:10px;margin:18px 0 16px;letter-spacing:0.04em;",
      h2: "font-size:18px;font-weight:700;color:#7c4819;border-bottom:1.5px solid #decba9;padding-bottom:7px;margin:24px 0 12px;letter-spacing:0.03em;",
      h3: "font-size:16px;font-weight:700;color:#5c3718;margin:18px 0 8px;",
      blockquote: "margin:16px 0;padding:13px 16px;border-left:3px solid #a8702a;background:#f4ebd8;color:#594633;border-radius:8px;",
      strong: "color:#8c4818;font-weight:700;",
      th: "border:1px solid #decba9;background:#efe4cc;color:#5c3718;padding:9px 11px;text-align:left;font-weight:700;",
    },
    "geek-code": {
      wrap: "font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;font-size:15.2px;line-height:1.85;color:#1e293b;",
      h1: "font-size:22px;font-weight:700;color:#0f172a;border-bottom:2px solid #06b6d4;padding-bottom:10px;margin:18px 0 16px;",
      h2: "font-size:17px;font-weight:700;color:#38bdf8;background:#0f172a;display:inline-block;padding:5px 15px;border-radius:8px;margin:24px 0 12px;",
      h3: "font-size:16px;font-weight:700;color:#0e7490;margin:18px 0 8px;",
      blockquote: "margin:16px 0;padding:13px 16px;border-left:4px solid #06b6d4;background:#f0fdfa;color:#155e75;border-radius:0 10px 10px 0;",
      strong: "color:#0284c7;font-weight:700;",
      th: "border:1px solid #334155;background:#0f172a;color:#e2e8f0;padding:9px 11px;text-align:left;font-weight:700;",
    },
    "fresh-mag": {
      wrap: "font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;font-size:15.5px;line-height:1.86;color:#223429;",
      h1: "font-size:22px;font-weight:700;color:#14532d;border-bottom:2px solid #86efac;padding-bottom:10px;margin:18px 0 16px;",
      h2: "font-size:17.5px;font-weight:700;color:#166534;border-left:4px solid #16a34a;background:#ecfdf3;display:inline-block;padding:5px 16px;border-radius:4px 999px 999px 4px;margin:24px 0 12px;",
      h3: "font-size:16px;font-weight:700;color:#15803d;margin:18px 0 8px;",
      blockquote: "margin:16px 0;padding:13px 16px;border-left:4px solid #22c55e;background:#f2fbf5;color:#1e4d31;border-radius:10px;",
      strong: "color:#15803d;font-weight:700;",
      th: "border:1px solid #bbf7d0;background:#e8f7ee;color:#14532d;padding:9px 11px;text-align:left;font-weight:700;",
    },
    "xhs-card": {
      wrap: "font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;font-size:15.2px;line-height:1.85;color:#262224;background:#fffafa;padding:18px 16px;border-radius:14px;border:1px solid #fecdd3;border-top:4px solid #f43f5e;",
      h1: "font-size:22px;font-weight:700;color:#be123c;border-bottom:2px dashed #fda4af;padding-bottom:10px;margin:16px 0 14px;",
      h2: "font-size:17px;font-weight:700;color:#be123c;background:#fff1f2;border:1px solid #fda4af;display:inline-block;padding:4px 15px;border-radius:999px;margin:22px 0 12px;",
      h3: "font-size:16px;font-weight:700;color:#9f1239;margin:16px 0 8px;",
      blockquote: "margin:16px 0;padding:13px 16px;border-left:4px solid #f43f5e;background:#fff5f6;color:#881337;border-radius:10px;",
      strong: "color:#e11d48;font-weight:700;",
      th: "border:1px solid #fecdd3;background:#fff1f2;color:#9f1239;padding:9px 11px;text-align:left;font-weight:700;",
    },
  };

  const imgDataUrlCache = new Map();
  function imgToDataUrlSync(imgEl) {
    try {
      const src = imgEl.getAttribute("src") || "";
      if (!src || src.startsWith("data:")) return src;
      if (imgDataUrlCache.has(src)) return imgDataUrlCache.get(src);
      if (!imgEl.complete || !imgEl.naturalWidth) return src;
      const maxDim = 1600;
      let w = imgEl.naturalWidth;
      let h = imgEl.naturalHeight;
      if (w > maxDim || h > maxDim) {
        const scale = maxDim / Math.max(w, h);
        w = Math.round(w * scale);
        h = Math.round(h * scale);
      }
      const cv = document.createElement("canvas");
      cv.width = w;
      cv.height = h;
      const ctx = cv.getContext("2d");
      ctx.drawImage(imgEl, 0, 0, w, h);
      const dataUrl = cv.toDataURL("image/png");
      if (imgDataUrlCache.size > 28) imgDataUrlCache.clear();
      imgDataUrlCache.set(src, dataUrl);
      return dataUrl;
    } catch (_) {
      return imgEl.getAttribute("src") || "";
    }
  }

  async function fetchImgAsDataUrl(src) {
    if (!src || src.startsWith("data:")) return src;
    if (imgDataUrlCache.has(src)) return imgDataUrlCache.get(src);
    try {
      const resp = await fetch(src);
      if (!resp.ok) return src;
      const blob = await resp.blob();
      const dataUrl = await new Promise((resolve) => {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result || src));
        fr.onerror = () => resolve(src);
        fr.readAsDataURL(blob);
      });
      if (imgDataUrlCache.size > 28) imgDataUrlCache.clear();
      imgDataUrlCache.set(src, dataUrl);
      return dataUrl;
    } catch (_) {
      return src;
    }
  }

  function buildWeChatHtml(inlineDataMap = null) {
    const style = SKIN_INLINE[state.skin] || SKIN_INLINE["business-blue"];
    const clone = elPreview.cloneNode(true);
    clone.querySelectorAll(".table-edit-trigger, .code-block-actions, .code-file-bar").forEach((n) => n.remove());
    clone.querySelectorAll(".spotlight-active").forEach((n) => n.classList.remove("spotlight-active"));
    clone.querySelectorAll("h1").forEach((n) => n.setAttribute("style", style.h1));
    clone.querySelectorAll("h2").forEach((n) => n.setAttribute("style", style.h2));
    clone.querySelectorAll("h3, h4").forEach((n) => n.setAttribute("style", style.h3));
    clone.querySelectorAll("p").forEach((n) => n.setAttribute("style", "margin:12px 0;line-height:1.85;"));
    clone.querySelectorAll("blockquote").forEach((n) => n.setAttribute("style", style.blockquote));
    clone.querySelectorAll("strong").forEach((n) => n.setAttribute("style", style.strong));
    clone.querySelectorAll("ul, ol").forEach((n) => n.setAttribute("style", "padding-left:22px;margin:10px 0;"));
    clone.querySelectorAll("li").forEach((n) => n.setAttribute("style", "margin:6px 0;line-height:1.8;"));
    clone.querySelectorAll("pre").forEach((n) => n.setAttribute("style", "background:#161b26;color:#e6edf3;padding:15px 16px;border-radius:10px;overflow-x:auto;font-size:13px;line-height:1.58;margin:14px 0;"));
    clone.querySelectorAll("code").forEach((n) => {
      if (n.parentElement && n.parentElement.tagName !== "PRE") n.setAttribute("style", "background:#f1f5f9;color:#0f172a;padding:2px 6px;border-radius:4px;font-size:13.5px;");
    });
    clone.querySelectorAll("table").forEach((n) => n.setAttribute("style", "width:100%;border-collapse:collapse;margin:16px 0;font-size:14px;"));
    clone.querySelectorAll("th").forEach((n) => n.setAttribute("style", style.th || "border:1px solid #d1d5db;background:#f3f4f6;padding:8px 10px;text-align:left;font-weight:700;"));
    clone.querySelectorAll("td").forEach((n) => n.setAttribute("style", "border:1px solid #e5e7eb;padding:8px 10px;text-align:left;"));
    clone.querySelectorAll("img").forEach((n) => {
      const orig = n.getAttribute("src") || "";
      if (inlineDataMap && inlineDataMap.has(orig)) {
        n.setAttribute("src", inlineDataMap.get(orig));
      }
      n.setAttribute("style", "max-width:100%;border-radius:10px;margin:12px auto;display:block;");
    });
    return `<section style="${style.wrap}">${clone.innerHTML}</section>`;
  }

  async function buildWeChatHtmlWithEmbeddedImages() {
    const imgs = Array.from(elPreview.querySelectorAll("img"));
    const map = new Map();
    for (const img of imgs) {
      const raw = img.getAttribute("src") || "";
      if (!raw || raw.startsWith("data:") || map.has(raw)) continue;
      let dataUrl = imgToDataUrlSync(img);
      if (!dataUrl.startsWith("data:")) dataUrl = await fetchImgAsDataUrl(raw);
      if (dataUrl.startsWith("data:")) map.set(raw, dataUrl);
    }
    return { html: buildWeChatHtml(map), embeddedCount: map.size };
  }

  async function copyRichTextWithImages() {
    const { html, embeddedCount } = await buildWeChatHtmlWithEmbeddedImages();
    const plain = elPreview.innerText;
    const tip = embeddedCount > 0
      ? `已复制图文富文本（含 ${embeddedCount} 张内嵌图片，可直接粘贴到公众号 / Word / 飞书）`
      : "已复制富文本，可直接粘贴到公众号 / Word / CMS";
    try {
      if (navigator.clipboard && window.ClipboardItem) {
        await navigator.clipboard.write([new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([plain], { type: "text/plain" }),
        })]);
        showToast(tip);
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
    showToast(tip);
  }

  // 预览区原生 Ctrl+C / Cmd+C 复制选区时，自动把选中的本地图片转成 Base64 一并写入剪贴板！
  elPreview.addEventListener("copy", (e) => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return;
    const frag = sel.getRangeAt(0).cloneContents();
    const wrap = document.createElement("div");
    wrap.appendChild(frag);
    const fragImgs = Array.from(wrap.querySelectorAll("img"));
    if (!fragImgs.length) return;
    const liveImgs = Array.from(elPreview.querySelectorAll("img"));
    let converted = 0;
    fragImgs.forEach((fImg) => {
      const raw = fImg.getAttribute("src") || "";
      if (!raw || raw.startsWith("data:")) return;
      const match = liveImgs.find((li) => (li.getAttribute("src") || "") === raw || li.src === raw);
      if (match) {
        const durl = imgToDataUrlSync(match);
        if (durl.startsWith("data:")) {
          fImg.setAttribute("src", durl);
          converted++;
        }
      }
    });
    if (converted > 0 && e.clipboardData) {
      e.preventDefault();
      wrap.querySelectorAll(".table-edit-trigger, .code-block-actions").forEach((n) => n.remove());
      e.clipboardData.setData("text/html", wrap.innerHTML);
      e.clipboardData.setData("text/plain", sel.toString());
      showToast(`已复制选区内容（含 ${converted} 张内嵌图片）`);
    }
  });

  // HTML 源码查看、一键复制与零进程沙盒实时预览弹窗
  function buildStandaloneHtmlDoc(bodyHtml) {
    const title = state.currentFile ? state.currentFile.name.replace(/\.(md|txt|html|htm)$/i, "") : "DeskMD导出文档";
    return `<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n  <meta charset="UTF-8" />\n  <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n  <title>${escapeHtml(title)}</title>\n  <style>body{max-width:800px;margin:32px auto;padding:0 20px;background:#faf9f6;}</style>\n</head>\n<body>\n${bodyHtml}\n</body>\n</html>`;
  }

  function renderHtmlModalTab(tab) {
    state.htmlModalMode = tab;
    document.querySelectorAll("[data-htmltab]").forEach((b) => {
      b.classList.toggle("active", b.dataset.htmltab === tab);
    });
    const codeBox = $("html-source-code");
    const frame = $("sandbox-preview-frame");
    const inlineHtml = buildWeChatHtml();
    const standalone = state.htmlCustomPreview || buildStandaloneHtmlDoc(inlineHtml);
    if (tab === "sandbox") {
      codeBox.hidden = true;
      frame.hidden = false;
      frame.srcdoc = standalone;
    } else {
      frame.hidden = true;
      frame.srcdoc = "";
      codeBox.hidden = false;
      codeBox.textContent = tab === "inline" ? inlineHtml : standalone;
    }
  }

  function openHtmlModal(initialTab = "inline", customHtml = "", title = "HTML 源码与实时预览") {
    state.htmlCustomPreview = customHtml || "";
    if ($("html-modal-title")) $("html-modal-title").textContent = title;
    $("html-modal").hidden = false;
    renderHtmlModalTab(initialTab);
  }

  function closeHtmlModal() {
    $("html-modal").hidden = true;
    state.htmlCustomPreview = "";
    if ($("sandbox-preview-frame")) $("sandbox-preview-frame").srcdoc = "";
  }

  document.querySelectorAll("[data-htmltab]").forEach((b) => {
    b.onclick = () => renderHtmlModalTab(b.dataset.htmltab);
  });
  $("btn-close-html-modal").onclick = $("btn-done-html-modal").onclick = () => closeHtmlModal();
  $("btn-copy-html-source").onclick = async () => {
    const content = state.htmlModalMode === "inline"
      ? (await buildWeChatHtmlWithEmbeddedImages()).html
      : (state.htmlCustomPreview || buildStandaloneHtmlDoc((await buildWeChatHtmlWithEmbeddedImages()).html));
    await copyPlainText(content, "已复制 HTML 代码（本地图片已自动内嵌）");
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
    const { html } = await buildWeChatHtmlWithEmbeddedImages();
    const full = buildStandaloneHtmlDoc(html);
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
  $("btn-publish-copy").onclick = () => copyRichTextWithImages();
  $("btn-publish-png").onclick = () => exportPng();
  $("btn-publish-html").onclick = () => openHtmlModal("inline");
  $("btn-publish-exit").onclick = () => setView("split");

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
  $("btn-quick-mini").onclick = () => {
    enterQuickMode(true);
    showToast("已切换至低内存极速小窗预览（按 Esc 收起，点右上角可回到完整工作台）");
  };
  $("btn-undo").onclick = () => undoEditor();
  $("btn-redo").onclick = () => redoEditor();
  $("btn-toggle-toolbox").onclick = (e) => {
    e.stopPropagation();
    setToolboxExpanded(!state.toolboxExpanded, true);
  };
  $("btn-toolbox-more-sc").onclick = async () => {
    $("settings-modal").hidden = false;
    await loadSettings();
    const t = document.querySelector('.settings-tab[data-stab="shortcuts"]');
    if (t) t.click();
  };
  $("btn-clear-recent").onclick = () => removeRecentItem("", true);
  $("btn-clean-format").onclick = () => runCleanAndUnslop();
  $("btn-refresh-tree").onclick = () => state.activeWorkspace && selectWorkspace(state.activeWorkspace);

  // 状态栏快捷开关
  if ($("stat-focus-pill")) {
    $("stat-focus-pill").onclick = () => {
      const next = !state.uiSettings.enableFocusMode;
      saveUiSettings({ enableFocusMode: next }, false, true);
      showToast(next ? "已开启段聚焦模式（当前段落清晰，上下文柔淡）" : "已关闭段聚焦模式");
    };
  }
  $("stat-sync-pill").onclick = () => saveUiSettings({ enableSyncScroll: !state.uiSettings.enableSyncScroll }, false, true);
  $("stat-spot-pill").onclick = () => saveUiSettings({ enableLiveSpotlight: !state.uiSettings.enableLiveSpotlight }, false, true);
  $("stat-zen-pill").onclick = () => setZenMode(!state.zenMode);

  // 窗口控制（pywebview 无边框模式，含 8 向四边四角缩放、锁定与拖拽空白区双击最大化）
  $("win-lock-size").onclick = () => {
    const next = !state.uiSettings.lockWindowSize;
    saveUiSettings({ lockWindowSize: next }, false, true);
    showToast(next ? "已锁定窗口尺寸（防止误拉伸）" : "已解锁窗口尺寸（可拖动四边或四角自由缩放）");
  };
  $("win-min").onclick = () => window.pywebview && window.pywebview.api.minimize();
  $("win-max").onclick = () => window.pywebview && window.pywebview.api.toggle_maximize();
  $("win-close").onclick = () => window.pywebview && window.pywebview.api.close();

  // 8 向无边框拖拽缩放（Windows 走 DWM 原生 WM_NCLBUTTONDOWN；macOS 走前端位移兜底）
  $("win-resize-handles").querySelectorAll("[data-rz]").forEach((handle) => {
    handle.addEventListener("mousedown", (e) => {
      if (e.button !== 0 || state.uiSettings.lockWindowSize) return;
      e.preventDefault();
      e.stopPropagation();
      const edge = handle.dataset.rz;
      if (window.pywebview && window.pywebview.api && window.pywebview.api.start_resize) {
        window.pywebview.api.start_resize(edge).then((ok) => {
          if (ok || !window.pywebview.api.resize_to) return;
          // macOS 兜底：基于位移实时调整窗口宽高
          const sx = e.screenX, sy = e.screenY;
          const sw = window.outerWidth, sh = window.outerHeight;
          const onMove = (ev) => {
            const dx = ev.screenX - sx;
            const dy = ev.screenY - sy;
            const nw = edge.includes("e") ? sw + dx : (edge.includes("w") ? sw - dx : sw);
            const nh = edge.includes("s") ? sh + dy : (edge.includes("n") ? sh - dy : sh);
            window.pywebview.api.resize_to(nw, nh);
          };
          const onUp = () => {
            document.removeEventListener("mousemove", onMove);
            document.removeEventListener("mouseup", onUp);
          };
          document.addEventListener("mousemove", onMove);
          document.addEventListener("mouseup", onUp);
        }).catch(() => {});
      }
    });
  });

  let winResizeTimer = null;
  window.addEventListener("resize", () => {
    state.mirrorCacheKey = "";
    closeSlashMenu();
    hideSelectionBubble();
    if (!state.quickMode && window.outerWidth >= 620 && window.outerHeight >= 460) {
      clearTimeout(winResizeTimer);
      winResizeTimer = setTimeout(() => {
        scheduleSaveSession({ windowWidth: window.outerWidth, windowHeight: window.outerHeight });
      }, 350);
    }
  });
  // 顶栏 120Hz 原生拖动（主工作台与极速阅读小窗全通用！点击任意非按钮区域按住即拖，绝不吞按钮点击）
  $("topbar").addEventListener("mousedown", (e) => {
    if (e.button !== 0 || !state.frameless) return;
    if (e.target.closest("button, input, a, .segmented, .dropdown-menu, .win-controls")) return;
    if (e.detail >= 2) return; // 双击留给最大化/还原
    if (window.pywebview && window.pywebview.api && window.pywebview.api.start_drag) {
      e.preventDefault();
      window.pywebview.api.start_drag();
    }
  });
  $("topbar").addEventListener("dblclick", (e) => {
    if (!state.frameless || e.target.closest("button, input, a, .segmented, .dropdown-menu, .win-controls")) return;
    if (window.pywebview && window.pywebview.api) window.pywebview.api.toggle_maximize();
  });

  // 所有弹窗支持点击遮罩关闭 + 新建文档/子文件夹支持回车提交 + 编辑区智能括号/Tab缩进
  ["settings-modal", "table-modal", "newfile-modal", "newfolder-modal", "confirm-remove-modal", "quickopen-modal", "html-modal"].forEach((mid) => {
    $(mid).addEventListener("click", (e) => {
      if (e.target === $(mid)) {
        state.recordingShortcutKey = null;
        state.pendingRemoveAction = null;
        if (mid === "html-modal") closeHtmlModal();
        else $(mid).hidden = true;
      }
    });
  });
  $("btn-close-confirm-remove").onclick = $("confirm-remove-cancel").onclick = () => {
    state.pendingRemoveAction = null;
    $("confirm-remove-modal").hidden = true;
  };
  $("confirm-remove-ok").onclick = async () => {
    const fn = state.pendingRemoveAction;
    state.pendingRemoveAction = null;
    const skip = $("confirm-remove-skip").checked;
    $("confirm-remove-modal").hidden = true;
    if (skip) await saveUiSettings({ skipRemoveConfirm: true }, false, true);
    if (typeof fn === "function") await fn();
  };
  $("newfile-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); $("newfile-confirm").click(); }
  });
  $("newfolder-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); $("newfolder-confirm").click(); }
  });
  elEditor.addEventListener("keydown", (e) => {
    if (elEditor.isComposing || e.isComposing) return;
    if (state.slash.open) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (state.slash.items.length) {
          state.slash.activeIdx = (state.slash.activeIdx + 1) % state.slash.items.length;
          renderSlashMenuList();
        }
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        if (state.slash.items.length) {
          state.slash.activeIdx = (state.slash.activeIdx - 1 + state.slash.items.length) % state.slash.items.length;
          renderSlashMenuList();
        }
        return;
      }
      if (e.key === "Enter" || (e.key === "Tab" && !e.ctrlKey && !e.metaKey && !e.altKey)) {
        if (state.slash.items.length) {
          e.preventDefault();
          executeSlashCommand(state.slash.items[state.slash.activeIdx] || state.slash.items[0]);
          return;
        }
        closeSlashMenu();
      }
      if (e.key === "Escape") {
        e.preventDefault();
        closeSlashMenu();
        return;
      }
    }
    if (e.key === "Enter") {
      if (handleSmartEnter(e)) {
        elEditor.scrollCaretIntoView();
        return;
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        insertAtCursor("\n");
        elEditor.scrollCaretIntoView();
        return;
      }
    }
    if (e.key === "Tab" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      handleSmartIndent(Boolean(e.shiftKey));
      return;
    }

    // 成对符号自动补全 + 划词直接包裹 + 越过右括号 + 空括号成对退格
    if (state.uiSettings.enableAutoPairs && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const start = elEditor.selectionStart;
      const end = elEditor.selectionEnd;
      const val = elEditor.value;

      if (e.key === "Backspace" && start === end && start > 0) {
        const leftCh = val[start - 1];
        const rightCh = val[start];
        if (AUTO_PAIR_MAP[leftCh] && AUTO_PAIR_MAP[leftCh] === rightCh) {
          e.preventDefault();
          applyEditorChange(val.slice(0, start - 1) + val.slice(start + 1), start - 1, start - 1, true);
          prevInputLen = val.length - 2;
          return;
        }
      }

      if (e.key.length === 1) {
        const pairClose = AUTO_PAIR_MAP[e.key] || (end > start ? WRAP_ONLY_MAP[e.key] : null);
        if (end > start && pairClose) {
          e.preventDefault();
          const sel = val.slice(start, end);
          const next = val.slice(0, start) + e.key + sel + pairClose + val.slice(end);
          applyEditorChange(next, start + 1, end + 1, true);
          prevInputLen = next.length;
          return;
        }
        if (start === end && CLOSING_SET.has(e.key) && val[start] === e.key && (!AUTO_PAIR_MAP[e.key] || e.key === "`")) {
          e.preventDefault();
          elEditor.setSelectionRange(start + 1, start + 1);
          return;
        }
        if (start === end && AUTO_PAIR_MAP[e.key]) {
          const nextCh = val[start] || "";
          if (!nextCh || /[\s\n，。！？；：、)\]】」）》”]/.test(nextCh)) {
            e.preventDefault();
            const closeCh = AUTO_PAIR_MAP[e.key];
            const next = val.slice(0, start) + e.key + closeCh + val.slice(start);
            applyEditorChange(next, start + 1, start + 1, true);
            prevInputLen = next.length;
            return;
          }
        }
      }
    }
  });

  // ==================== 文档内查找与替换 (Ctrl+F / Ctrl+H) ====================
  function computeFindMatches(query) {
    const q = String(query || "");
    if (!q) return [];
    const text = elEditor.value.toLowerCase();
    const needle = q.toLowerCase();
    const out = [];
    let pos = 0;
    while (pos <= text.length - needle.length) {
      const hit = text.indexOf(needle, pos);
      if (hit < 0) break;
      out.push({ start: hit, end: hit + needle.length });
      pos = hit + Math.max(1, needle.length);
    }
    return out;
  }

  function highlightFindMatch(idx) {
    const m = state.find.matches[idx];
    if (!m) {
      $("find-count").textContent = "0 / 0";
      return;
    }
    state.find.idx = idx;
    $("find-count").textContent = `${idx + 1} / ${state.find.matches.length}`;
    elEditor.setSelectionRange(m.start, m.end);
    const lineNo = elEditor.value.slice(0, m.start).split("\n").length;
    elEditor.scrollLineToCenter(lineNo);
  }

  function refreshFindMatches(jump = true) {
    const q = $("find-input").value;
    state.find.matches = computeFindMatches(q);
    if (!state.find.matches.length) {
      state.find.idx = -1;
      $("find-count").textContent = q ? "0 / 0" : "0 / 0";
      return;
    }
    if (jump) highlightFindMatch(0);
    else $("find-count").textContent = `${Math.max(1, state.find.idx + 1)} / ${state.find.matches.length}`;
  }

  function openFindBar(showReplace = false) {
    if (state.view === "read") setView("split");
    $("find-bar").hidden = false;
    $("replace-row").hidden = !showReplace;
    $("btn-toggle-replace").classList.toggle("active", showReplace);
    const sel = elEditor.value.slice(elEditor.selectionStart, elEditor.selectionEnd);
    if (sel && !sel.includes("\n") && sel.length <= 40) {
      $("find-input").value = sel;
    }
    $("find-input").focus();
    $("find-input").select();
    refreshFindMatches(true);
  }

  function closeFindBar() {
    $("find-bar").hidden = true;
    elEditor.focus();
  }

  $("find-input").addEventListener("input", () => refreshFindMatches(true));
  $("find-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (!state.find.matches.length) return;
      const step = e.shiftKey ? -1 : 1;
      const next = (state.find.idx + step + state.find.matches.length) % state.find.matches.length;
      highlightFindMatch(next);
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeFindBar();
    }
  });
  $("replace-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); $("btn-replace-one").click(); }
    else if (e.key === "Escape") { e.preventDefault(); closeFindBar(); }
  });
  $("btn-find-prev").onclick = () => {
    if (!state.find.matches.length) return;
    highlightFindMatch((state.find.idx - 1 + state.find.matches.length) % state.find.matches.length);
  };
  $("btn-find-next").onclick = () => {
    if (!state.find.matches.length) return;
    highlightFindMatch((state.find.idx + 1) % state.find.matches.length);
  };
  $("btn-toggle-replace").onclick = () => {
    const show = $("replace-row").hidden;
    $("replace-row").hidden = !show;
    $("btn-toggle-replace").classList.toggle("active", show);
    if (show) $("replace-input").focus();
  };
  $("btn-close-find").onclick = () => closeFindBar();
  $("btn-replace-one").onclick = () => {
    if (!state.find.matches.length) return showToast("当前没有可替换的匹配项");
    const idx = Math.max(0, state.find.idx);
    const m = state.find.matches[idx];
    const rep = $("replace-input").value;
    const val = elEditor.value;
    const next = val.slice(0, m.start) + rep + val.slice(m.end);
    applyEditorChange(next, m.start, m.start + rep.length, true);
    refreshFindMatches(true);
  };
  $("btn-replace-all").onclick = () => {
    const q = $("find-input").value;
    if (!q || !state.find.matches.length) return showToast("未找到匹配项");
    const rep = $("replace-input").value;
    const esc = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const count = state.find.matches.length;
    const next = elEditor.value.replace(new RegExp(esc, "gi"), () => rep);
    applyEditorChange(next, 0, 0, true);
    refreshFindMatches(false);
    showToast(`已替换全部 ${count} 处（可 Ctrl+Z 一键撤回）`);
  };

  // ==================== Ctrl+P 快速切文件命令面板 ====================
  function buildQuickOpenPool() {
    const seen = new Set();
    const pool = [];
    const pushItem = (path, name, meta, tag) => {
      const k = normPath(path);
      if (!k || seen.has(k)) return;
      seen.add(k);
      pool.push({ path, name, meta, tag });
    };
    state.openTabs.forEach((t) => pushItem(t.path, t.name, t.path, "已打开"));
    state.recentFiles.forEach((r) => pushItem(r.path, r.name, r.parent || r.path, "最近"));
    state.workspaceFilesFlat.forEach((f) => pushItem(f.path, f.name, f.rel, state.activeWorkspace ? state.activeWorkspace.name : "目录"));
    return pool;
  }

  function renderQuickOpenList() {
    const q = $("quickopen-input").value.trim().toLowerCase();
    const pool = buildQuickOpenPool();
    const matched = q
      ? pool.filter((it) => it.name.toLowerCase().includes(q) || it.meta.toLowerCase().includes(q))
      : pool;
    state.quickOpen.items = matched.slice(0, 40);
    if (state.quickOpen.activeIdx >= state.quickOpen.items.length) state.quickOpen.activeIdx = 0;

    const list = $("quickopen-list");
    if (!state.quickOpen.items.length) {
      list.innerHTML = `<div class="slash-empty">未找到匹配“${escapeHtml(q)}”的笔记</div>`;
      return;
    }
    list.innerHTML = "";
    state.quickOpen.items.forEach((it, idx) => {
      const btn = document.createElement("button");
      btn.className = "quickopen-item" + (idx === state.quickOpen.activeIdx ? " active" : "");
      btn.innerHTML = `<span class="quickopen-name">${escapeHtml(it.name)}</span><span style="display:flex;align-items:center;gap:6px;min-width:0"><span class="quickopen-meta">${escapeHtml(it.meta)}</span><span class="quickopen-badge">${escapeHtml(it.tag)}</span></span>`;
      btn.onclick = async () => {
        $("quickopen-modal").hidden = true;
        await openFile(it.path, true);
      };
      list.appendChild(btn);
    });
    const active = list.children[state.quickOpen.activeIdx];
    if (active) active.scrollIntoView({ block: "nearest" });
  }

  function openQuickOpen() {
    $("quickopen-modal").hidden = false;
    $("quickopen-input").value = "";
    state.quickOpen.activeIdx = 0;
    renderQuickOpenList();
    setTimeout(() => $("quickopen-input").focus(), 20);
  }

  $("quickopen-input").addEventListener("input", () => {
    state.quickOpen.activeIdx = 0;
    renderQuickOpenList();
  });
  $("quickopen-input").addEventListener("keydown", async (e) => {
    const items = state.quickOpen.items;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (items.length) { state.quickOpen.activeIdx = (state.quickOpen.activeIdx + 1) % items.length; renderQuickOpenList(); }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (items.length) { state.quickOpen.activeIdx = (state.quickOpen.activeIdx - 1 + items.length) % items.length; renderQuickOpenList(); }
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = items[state.quickOpen.activeIdx] || items[0];
      if (target) {
        $("quickopen-modal").hidden = true;
        await openFile(target.path, true);
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      $("quickopen-modal").hidden = true;
    }
  });

  // 设置弹窗：左侧分区切换 + 顶部实时检索
  let activeSettingsTab = "appearance";
  function applySettingsSearchFilter(rawQuery) {
    const q = String(rawQuery || "").trim().toLowerCase();
    const clearBtn = $("btn-clear-settings-search");
    const emptyBox = $("settings-search-empty");
    if (clearBtn) clearBtn.hidden = !q;

    const panes = Array.from(document.querySelectorAll(".settings-pane"));
    if (!q) {
      if (emptyBox) emptyBox.hidden = true;
      panes.forEach((p) => {
        p.hidden = p.dataset.spane !== activeSettingsTab;
        p.querySelectorAll(".settings-section, .switch-row, .setting-row-inline, .shortcut-row").forEach((el) => {
          el.hidden = false;
        });
      });
      return;
    }

    let totalMatches = 0;
    panes.forEach((pane) => {
      let paneHas = false;
      pane.querySelectorAll(".settings-section").forEach((sec) => {
        const rows = Array.from(sec.querySelectorAll(".switch-row, .setting-row-inline, .shortcut-row"));
        const secTitle = (sec.querySelector(".settings-section-title")?.textContent || "").toLowerCase();
        if (!rows.length) {
          const hit = sec.textContent.toLowerCase().includes(q);
          sec.hidden = !hit;
          if (hit) { paneHas = true; totalMatches++; }
          return;
        }
        let secHas = false;
        rows.forEach((row) => {
          const hit = secTitle.includes(q) || row.textContent.toLowerCase().includes(q);
          row.hidden = !hit;
          if (hit) { secHas = true; totalMatches++; }
        });
        sec.hidden = !secHas;
        if (secHas) paneHas = true;
      });
      pane.hidden = !paneHas;
    });
    if (emptyBox) emptyBox.hidden = totalMatches > 0;
  }

  function resetSettingsSearch() {
    const inp = $("settings-search-input");
    if (inp && inp.value) {
      inp.value = "";
      applySettingsSearchFilter("");
    }
  }

  if ($("settings-search-input")) {
    $("settings-search-input").addEventListener("input", (e) => applySettingsSearchFilter(e.target.value));
  }
  if ($("btn-clear-settings-search")) {
    $("btn-clear-settings-search").onclick = () => {
      $("settings-search-input").value = "";
      applySettingsSearchFilter("");
      $("settings-search-input").focus();
    };
  }

  document.querySelectorAll(".settings-tab").forEach((tab) => {
    tab.onclick = () => {
      activeSettingsTab = tab.dataset.stab;
      resetSettingsSearch();
      document.querySelectorAll(".settings-tab").forEach((t) => t.classList.toggle("active", t === tab));
      document.querySelectorAll(".settings-pane").forEach((p) => { p.hidden = p.dataset.spane !== activeSettingsTab; });
    };
  });

  $("btn-open-settings").onclick = async () => {
    resetSettingsSearch();
    $("settings-modal").hidden = false;
    await loadSettings();
  };
  $("btn-close-settings").onclick = $("btn-done-settings").onclick = () => {
    state.recordingShortcutKey = null;
    resetSettingsSearch();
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
  document.querySelectorAll("[data-pengine]").forEach((b) => {
    b.onclick = () => saveUiSettings({ previewEngine: b.dataset.pengine });
  });
  document.querySelectorAll("[data-closeaction]").forEach((b) => {
    b.onclick = () => saveUiSettings({ closeAction: b.dataset.closeaction });
  });
  if ($("opt-autostart")) {
    $("opt-autostart").onchange = async (e) => {
      const enable = e.target.checked;
      try {
        const r = await api("/api/system/autostart", { method: "POST", body: JSON.stringify({ enable }) });
        if (r.status) renderSystemStatus(r.status);
        showToast(r.message || (enable ? "已开启开机自动启动" : "已关闭开机自动启动"));
      } catch (err) {
        e.target.checked = !enable;
        showToast(`设置开机自启失败：${err.message}`);
      }
    };
  }
  if ($("btn-quit-app")) {
    $("btn-quit-app").onclick = () => {
      if (window.pywebview && window.pywebview.api && window.pywebview.api.quit_app) {
        window.pywebview.api.quit_app();
      } else {
        api("/api/system/quit", { method: "POST", body: JSON.stringify({}) }).catch(() => {
          showToast("当前在浏览器预览模式，直接关闭标签页即可退出");
        });
      }
    };
  }
  async function copyPlainText(text, okMsg) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(okMsg);
    } catch (_) {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.cssText = "position:fixed;left:-9999px";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      showToast(okMsg);
    }
  }
  if ($("btn-copy-mcp-agent")) {
    $("btn-copy-mcp-agent").onclick = async () => {
      const prompt = state.mcpAgentPrompt || (($("mcp-config-code") && $("mcp-config-code").textContent) || "");
      if (!prompt || prompt.startsWith("正在")) return showToast("安装指令尚未就绪，请稍候");
      await copyPlainText(prompt, "已复制 Agent 自动安装指令！直接粘贴发给 Antigravity / Claude / Cursor / Codex 即可自动装好");
    };
  }
  if ($("btn-copy-mcp-json")) {
    $("btn-copy-mcp-json").onclick = async () => {
      const text = ($("mcp-config-code") && $("mcp-config-code").textContent) || "";
      if (!text || text.startsWith("正在")) return showToast("配置尚未就绪，请稍候");
      await copyPlainText(text, "已复制 MCP 配置 JSON，可直接粘贴到对应配置文件");
    };
  }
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
    ["opt-export-menu", "enableExportMenu", false],
    ["opt-quick-preview-btn", "enableQuickPreviewBtn", false],
    ["opt-toc-btn", "enableTocBtn", false],
    ["opt-win-lock-btn", "enableWinLockBtn", false],
    ["opt-txt-files", "enableTxtFiles", true],
    ["opt-code-files", "enableCodeFiles", true],
    ["opt-sync-scroll", "enableSyncScroll", false],
    ["opt-live-spotlight", "enableLiveSpotlight", false],
    ["opt-auto-save", "enableAutoSave", false],
    ["opt-status-bar", "enableStatusBar", false],
    ["opt-editor-toolbar", "enableEditorToolbar", false],
    ["opt-typewriter", "enableTypewriter", false],
    ["opt-unslop-helper", "enableUnslopHelper", false],
    ["opt-slash-menu", "enableSlashMenu", false],
    ["opt-editor-syntax", "enableEditorSyntax", false],
    ["opt-auto-pairs", "enableAutoPairs", false],
    ["opt-focus-mode", "enableFocusMode", false],
    ["opt-smart-list", "enableSmartList", false],
    ["opt-editor-font-sync", "applyFontToEditor", false],
    ["opt-quick-mini", "quickOpenAsMini", false],
    ["opt-space-preview", "enableSpacePreview", false],
    ["opt-lock-window-size", "lockWindowSize", false],
    ["opt-auto-check-update", "autoCheckUpdate", false],
    ["opt-auto-update", "autoUpdate", false],
  ];
  toggleBindings.forEach(([id, key, reloadTree]) => {
    $(id).onchange = (e) => saveUiSettings({ [key]: e.target.checked }, reloadTree);
  });
  $("opt-remove-confirm").onchange = (e) => saveUiSettings({ skipRemoveConfirm: !e.target.checked }, false);

  $("btn-reset-all-settings").onclick = async () => {
    try {
      const res = await api("/api/settings/reset", { method: "POST", body: JSON.stringify({}) });
      if (res.ui_settings) applyUiSettings(res.ui_settings);
      if (res.workspaces) {
        state.workspaces = res.workspaces;
        renderWorkspaceTabs();
      }
      showToast("已恢复全部默认设置（你的本地文件完好无损）");
    } catch (e) {
      showToast(`恢复失败：${e.message}`);
    }
  };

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

  // ==================== 自动检查与一键更新 ====================
  let updatePollTimer = null;

  async function checkUpdates(silent = false) {
    const stEl = $("update-status-text");
    const btnCheck = $("btn-check-update");
    const btnInstall = $("btn-install-update");
    if (!silent && stEl) stEl.textContent = "正在连接 GitHub Releases 检查最新版本...";
    if (btnCheck) btnCheck.disabled = true;
    try {
      const res = await api("/api/update/check");
      state.updateInfo = res;
      if (!res.ok) {
        if (!silent) {
          if (stEl) stEl.textContent = res.message || "检查更新失败，请检查网络连接";
          showToast(res.message || "检查更新失败");
        }
        return res;
      }
      if (res.has_update) {
        const msg = `发现新版本 v${res.latest_version}（当前 v${res.current_version}）`;
        if (stEl) stEl.textContent = `${msg} · 可一键自动下载安装`;
        if (btnInstall) {
          btnInstall.hidden = false;
          btnInstall.textContent = `立即下载并安装 v${res.latest_version}`;
        }
        if ($("update-banner") && $("update-banner-text")) {
          $("update-banner-text").textContent = `${msg}，点击右侧即可升级`;
          $("update-banner").hidden = false;
        }
        if (silent && state.uiSettings.autoUpdate) {
          showToast(`${msg}，已开启自动更新，正在后台下载...`);
          triggerInstallUpdate();
        } else if (!silent) {
          showToast(msg);
        }
      } else {
        if (stEl) stEl.textContent = `当前已是最新版本 (v${res.current_version})`;
        if (btnInstall) btnInstall.hidden = true;
        if (!silent) showToast(`当前已是最新版本 (v${res.current_version})`);
      }
      return res;
    } catch (err) {
      if (!silent) {
        if (stEl) stEl.textContent = `检查更新失败：${err.message}`;
        showToast(`检查更新失败：${err.message}`);
      }
      return null;
    } finally {
      if (btnCheck) btnCheck.disabled = false;
    }
  }

  function pollUpdateProgress() {
    clearInterval(updatePollTimer);
    updatePollTimer = setInterval(async () => {
      try {
        const st = await api("/api/update/status");
        const stEl = $("update-status-text");
        if (st.message && stEl) stEl.textContent = st.message;
        if (st.message && $("update-banner") && !$("update-banner").hidden) {
          $("update-banner-text").textContent = st.message;
        }
        if (st.state === "ready_to_restart" || st.state === "downloaded" || st.state === "error") {
          clearInterval(updatePollTimer);
          if (st.message) showToast(st.message);
          if ($("btn-install-update")) $("btn-install-update").disabled = false;
          if ($("btn-banner-update")) $("btn-banner-update").disabled = false;
        }
      } catch (_) {
        clearInterval(updatePollTimer);
      }
    }, 600);
  }

  async function triggerInstallUpdate() {
    const info = state.updateInfo || {};
    if ($("btn-install-update")) $("btn-install-update").disabled = true;
    if ($("btn-banner-update")) $("btn-banner-update").disabled = true;
    try {
      const res = await api("/api/update/install", {
        method: "POST",
        body: JSON.stringify({
          download_url: info.download_url || "",
          asset_name: info.asset_name || "",
          latest_version: info.latest_version || "",
        }),
      });
      if (!res.ok) {
        showToast(res.message || "无法启动更新下载");
        if ($("btn-install-update")) $("btn-install-update").disabled = false;
        if ($("btn-banner-update")) $("btn-banner-update").disabled = false;
        return;
      }
      showToast("正在后台下载新版本，请稍候...");
      pollUpdateProgress();
    } catch (err) {
      showToast(`启动更新失败：${err.message}`);
      if ($("btn-install-update")) $("btn-install-update").disabled = false;
      if ($("btn-banner-update")) $("btn-banner-update").disabled = false;
    }
  }

  $("btn-check-update").onclick = () => checkUpdates(false);
  $("btn-install-update").onclick = () => triggerInstallUpdate();
  $("btn-banner-update").onclick = () => triggerInstallUpdate();
  $("btn-banner-dismiss").onclick = () => { $("update-banner").hidden = true; };

  // 打开目录/文件/新建文档/新建子文件夹
  $("btn-add-folder").onclick = async () => {
    const res = await api("/api/pick-folder", { method: "POST" });
    if (!res.cancelled && res.workspace) { await loadWorkspaces(res.workspace.path); showToast(`已挂载目录：${res.workspace.name}`); }
  };
  $("btn-open-file").onclick = async () => {
    const res = await api("/api/pick-file", { method: "POST" });
    if (!res.cancelled && res.path) await openFile(res.path, true);
  };

  function openNewFileModal(parentDir = "") {
    if (!parentDir && !state.activeWorkspace) return showToast("请先选择一个工作区");
    state.pendingParentDir = parentDir || state.activeWorkspace.path;
    const tip = $("newfile-parent-tip");
    if (tip) {
      tip.textContent = `创建位置：${state.pendingParentDir}`;
      tip.hidden = false;
    }
    $("newfile-input").value = "";
    $("newfile-modal").hidden = false;
    setTimeout(() => $("newfile-input").focus(), 30);
  }

  function openNewFolderModal(parentDir = "") {
    if (!parentDir && !state.activeWorkspace) return showToast("请先选择一个工作区");
    state.pendingParentDir = parentDir || state.activeWorkspace.path;
    const tip = $("newfolder-parent-tip");
    if (tip) tip.textContent = `父目录：${state.pendingParentDir}`;
    $("newfolder-input").value = "";
    $("newfolder-modal").hidden = false;
    setTimeout(() => $("newfolder-input").focus(), 30);
  }

  function expandTreeToPath(targetPath) {
    const normT = normPath(targetPath);
    document.querySelectorAll(".tree-dir[data-dir-path]").forEach((el) => {
      const dp = normPath(el.dataset.dirPath);
      if (normT === dp || normT.startsWith(dp + "/")) el.classList.add("open");
    });
  }

  $("btn-new-file").onclick = () => openNewFileModal("");
  $("btn-new-folder").onclick = () => openNewFolderModal("");
  $("newfile-cancel").onclick = $("btn-close-newfile").onclick = () => { $("newfile-modal").hidden = true; };
  $("newfile-confirm").onclick = async () => {
    const rel = $("newfile-input").value.trim();
    if (!rel) return;
    try {
      const res = await api("/api/file/create", {
        method: "POST",
        body: JSON.stringify({
          workspace_path: state.activeWorkspace ? state.activeWorkspace.path : state.pendingParentDir,
          parent_dir: state.pendingParentDir,
          rel_path: rel,
        }),
      });
      $("newfile-modal").hidden = true;
      if (state.activeWorkspace) {
        await selectWorkspace(state.activeWorkspace);
        expandTreeToPath(parentDirOf(res.path));
      }
      await openFile(res.path);
      showToast(`已新建：${res.name}`);
    } catch (e) { showToast(`新建失败：${e.message}`); }
  };

  $("newfolder-cancel").onclick = $("btn-close-newfolder").onclick = () => { $("newfolder-modal").hidden = true; };
  $("newfolder-confirm").onclick = async () => {
    const rel = $("newfolder-input").value.trim();
    if (!rel) return;
    try {
      const res = await api("/api/folder/create", {
        method: "POST",
        body: JSON.stringify({
          workspace_path: state.activeWorkspace ? state.activeWorkspace.path : state.pendingParentDir,
          parent_dir: state.pendingParentDir,
          rel_path: rel,
        }),
      });
      $("newfolder-modal").hidden = true;
      if (state.activeWorkspace) {
        await selectWorkspace(state.activeWorkspace);
        expandTreeToPath(res.path);
      }
      showToast(`已创建子文件夹：${res.name}`);
    } catch (e) { showToast(`创建文件夹失败：${e.message}`); }
  };

  // 导出下拉 & 编辑栏菜单统一互斥关闭
  const expMenu = $("export-dropdown");
  const closeAllMenus = () => {
    expMenu.hidden = true;
    hideFileContextMenu();
    closeSlashMenu();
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
      if (t === "wechat-mode") {
        setView("publish");
      } else if (t === "copy-wechat") {
        await copyRichTextWithImages();
      } else if (t === "view-html") {
        openHtmlModal("inline");
      } else if (t === "preview-code") {
        const ext = getCurrentCodeExt();
        if (ext === ".html" || ext === ".htm") openHtmlModal("sandbox", elEditor.value, "HTML 实时预览");
        else if (ext === ".svg") openHtmlModal("sandbox", `<!DOCTYPE html><html><body style="margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#fff">${elEditor.value}</body></html>`, "SVG 实时预览");
        else openHtmlModal("sandbox", "", "当前文档网页实时预览");
      } else if (t === "saveas") {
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
    circleList: "\n① 第一项要点\n② 第二项要点\n③ 第三项要点\n",
    numList01: "\n01. 第一步核心行动\n02. 第二步落地细节\n03. 第三步复盘验收\n",
    pinList: "\n📌 **核心结论**：一句话说明重点\n💡 **实用建议**：补充关键做法\n",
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

  // 拖入文件（支持 .md/.txt 打开预览，拖入图片直接自动存入 assets/ 并插入文章！）
  const dropOverlay = $("drop-overlay");
  document.addEventListener("dragover", (e) => { e.preventDefault(); dropOverlay.hidden = false; });
  document.addEventListener("dragleave", (e) => { if (e.target === dropOverlay) dropOverlay.hidden = true; });
  document.addEventListener("drop", (e) => {
    e.preventDefault();
    dropOverlay.hidden = true;
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file) return;
    if (file.type && file.type.startsWith("image/")) {
      if (!state.currentFile) return showToast("请先打开或新建一篇文档，再拖入图片插入");
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          showToast("正在保存图片到本地 assets/ ...");
          const res = await api("/api/upload-image", {
            method: "POST",
            body: JSON.stringify({ md_path: state.currentFile.path, filename: file.name || "image.png", data_url: reader.result }),
          });
          const alt = (file.name || "图片").replace(/\.[^.]+$/, "");
          insertAtCursor(`![${alt}](${res.rel_path})`);
          showToast(`图片已存入并插入：${res.rel_path}`);
        } catch (err) {
          showToast(`插入图片失败：${err.message}`);
        }
      };
      reader.readAsDataURL(file);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      state.currentFile = null;
      state.originalContent = String(reader.result || "");
      state.dirty = false;
      elEditor.value = state.originalContent;
      resetEditorHistory(state.originalContent);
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
    const osOverride = params.get("os");
    const isMacOs = osOverride === "mac" || (!osOverride && /Mac|Macintosh/i.test(navigator.platform || navigator.userAgent || ""));
    document.documentElement.setAttribute("data-os", isMacOs ? "mac" : "win");
    // macOS 原生标题栏无需 pywebview-drag-region，彻底杜绝 WKWebView 吞掉首次按钮点击！
    if (isMacOs) {
      document.querySelectorAll(".pywebview-drag-region").forEach((el) => el.classList.remove("pywebview-drag-region"));
    }
    state.frameless = params.get("frameless") === "1";
    $("win-controls").hidden = !state.frameless;
    $("win-resize-handles").hidden = !state.frameless;

    renderToolboxContent();
    updateHistoryButtons();
    await loadSettings();
    const sess = state.sessionState || {};
    const initialTheme = themeOverride || sess.theme || localStorage.getItem("deskmd_theme") || "light";
    setTheme(initialTheme, false);

    await loadWorkspaces(sess.lastWorkspacePath || null);

    if (mode === "quick" && fileParam && state.uiSettings.quickOpenAsMini !== false) {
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
    if (params.get("demo_toolbox") === "1") {
      setToolboxExpanded(true, false);
    }
    if (params.get("demo_spotlight") === "1") {
      setTimeout(() => spotlightByLine(5, false), 450);
    }

    // 毫秒级单实例长轮询（Event 驱动 < 10ms 响应 + 窗口恢复可见瞬间立刻拉取防白屏！）
    async function handleOpenRequests(reqs) {
      for (const item of reqs) {
        if (item && item.file) {
          const wantQuick = item.mode === "quick" && state.uiSettings.quickOpenAsMini !== false;
          enterQuickMode(wantQuick);
          await openFile(item.file, true);
          // 强制触发一帧布局重绘，彻底杜绝最小化唤醒后 WebView2 空白帧
          void document.body.offsetHeight;
          window.focus();
          showToast(wantQuick ? `极速预览：${item.file.split(/[\\/]/).pop()}（按 Esc 退出）` : `已打开：${item.file.split(/[\\/]/).pop()}`);
        } else if (item && item.mode === "focus" && state.quickMode) {
          enterQuickMode(false);
          void document.body.offsetHeight;
        }
      }
    }

    async function flushPendingOpensNow() {
      try {
        const r = await api("/api/open-poll");
        const reqs = (r && r.requests) || [];
        if (reqs.length) await handleOpenRequests(reqs);
      } catch (_) {}
    }

    if (params.get("qa") !== "1") {
      if (state.uiSettings.autoCheckUpdate !== false) {
        setTimeout(() => { checkUpdates(true); }, 3500);
      }
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) flushPendingOpensNow();
      });
      window.addEventListener("focus", () => { flushPendingOpensNow(); });
      (async function longPollLoop() {
        while (true) {
          try {
            const r = await api("/api/open-wait");
            const reqs = (r && r.requests) || [];
            if (reqs.length) await handleOpenRequests(reqs);
          } catch (_) {
            await new Promise((res) => setTimeout(res, 600));
          }
        }
      })();
    }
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
      if (mode === "quick" && state.uiSettings.quickOpenAsMini !== false) enterQuickMode(true);
      else enterQuickMode(false);
      await openFile(fpath, true);
      showToast(`已瞬开：${fpath.split(/[\\/]/).pop()}`);
    }
  };

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (state.slash.open) { closeSlashMenu(); return; }
      if (!$("selection-bubble").hidden) { hideSelectionBubble(); return; }
      if (!$("find-bar").hidden) { closeFindBar(); return; }
      if (!$("quickopen-modal").hidden) { $("quickopen-modal").hidden = true; return; }
      if (!$("settings-modal").hidden && !state.recordingShortcutKey) { $("settings-modal").hidden = true; return; }
      if (!$("table-modal").hidden) { $("table-modal").hidden = true; return; }
      if (!$("confirm-remove-modal").hidden) { state.pendingRemoveAction = null; $("confirm-remove-modal").hidden = true; return; }
      if (!$("newfile-modal").hidden) { $("newfile-modal").hidden = true; return; }
      if (!$("newfolder-modal").hidden) { $("newfolder-modal").hidden = true; return; }
      if (!$("html-modal").hidden) { closeHtmlModal(); return; }
      if (state.quickMode && window.pywebview && window.pywebview.api) {
        if (window.pywebview.api.dismiss_quick) window.pywebview.api.dismiss_quick();
        else window.pywebview.api.minimize();
      }
    } else if (e.key === " " && state.quickMode && !elEditor.isFocused() && document.activeElement !== elSearch && $("settings-modal").hidden) {
      e.preventDefault();
      if (window.pywebview && window.pywebview.api) {
        if (window.pywebview.api.dismiss_quick) window.pywebview.api.dismiss_quick();
        else window.pywebview.api.minimize();
      }
    }
  });

  init();
})();
