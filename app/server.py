"""DeskMD — 零第三方服务依赖的极速低内存本地后端引擎（纯 Python 标准库 ThreadingHTTPServer）。"""
from __future__ import annotations

import base64
import json
import mimetypes
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.parse
import uuid
from datetime import datetime
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

if not getattr(sys, "frozen", False):
    _root_str = str(Path(__file__).resolve().parent.parent)
    if _root_str not in sys.path:
        sys.path.insert(0, _root_str)

from app import updater, win_integration

# 兼容 PyInstaller 打包（_MEIPASS）与源码运行；macOS 打包态严格写入 ~/Library/Application Support/DeskMD（杜绝 .app/.dmg 只读目录崩溃！）
if getattr(sys, "frozen", False):
    BUNDLE_ROOT = Path(getattr(sys, "_MEIPASS", Path(sys.executable).parent))
    APP_ROOT = Path(sys.executable).resolve().parent
    if sys.platform == "darwin":
        DATA_DIR = Path.home() / "Library" / "Application Support" / "DeskMD"
        DEFAULT_NOTES_DIR = Path.home() / "Documents" / "DeskMD-Notes"
    else:
        DATA_DIR = APP_ROOT / "data"
        DEFAULT_NOTES_DIR = APP_ROOT / "notes"
else:
    APP_ROOT = Path(__file__).resolve().parent.parent
    BUNDLE_ROOT = APP_ROOT
    DATA_DIR = APP_ROOT / "data"
    DEFAULT_NOTES_DIR = APP_ROOT / "notes"

WEB_DIR = BUNDLE_ROOT / "web"
EXAMPLES_DIR = BUNDLE_ROOT / "examples"
try:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
except OSError:
    DATA_DIR = Path.home() / ".deskmd_data"
    DATA_DIR.mkdir(parents=True, exist_ok=True)
CONFIG_FILE = DATA_DIR / "config.json"

# 单实例瞬开回调与待打开队列（Event 驱动毫秒级推送，彻底告别 450ms 轮询延迟）
_OPEN_EVENT = threading.Event()
_RUNTIME: dict[str, Any] = {"open_cb": None, "pending_queue": []}
_CONFIG_LOCK = threading.RLock()


def set_open_callback(cb) -> None:
    _RUNTIME["open_cb"] = cb


def enqueue_open_request(fpath: str, mode: str = "quick") -> None:
    if fpath and Path(fpath).exists():
        fpath = register_external_file(fpath)
    _RUNTIME["pending_queue"].append({"file": fpath, "mode": mode, "ts": time.time()})
    if len(_RUNTIME["pending_queue"]) > 20:
        _RUNTIME["pending_queue"] = _RUNTIME["pending_queue"][-20:]
    _OPEN_EVENT.set()

SKIP_DIRS = {
    ".git",
    "node_modules",
    "__pycache__",
    ".venv",
    "venv",
    "dist",
    "build",
    ".next",
    ".nuxt",
    ".idea",
    ".vscode",
    "synced_backup",
    "archived_removed",
    "desktop_window_profile",
}

DEFAULT_SHORTCUTS = {
    "save": "Ctrl+S",
    "search": "Ctrl+K",
    "findReplace": "Ctrl+F",
    "quickOpen": "Ctrl+P",
    "nextTab": "Ctrl+Tab",
    "prevTab": "Ctrl+Shift+Tab",
    "cycleView": "Ctrl+E",
    "toggleSidebar": "Ctrl+\\",
    "toggleToc": "Ctrl+Shift+O",
    "toggleZen": "Ctrl+Shift+Z",
    "toggleTheme": "Ctrl+Shift+D",
    "copyWechat": "Ctrl+Shift+C",
    "newFile": "Ctrl+N",
    "openSettings": "Ctrl+,",
    "insertTable": "Ctrl+Shift+T",
    "formatClean": "Ctrl+Shift+F",
}

DEFAULT_UI_SETTINGS: dict[str, Any] = {
    "enableWechatMode": True,
    "enableXhsSkin": True,
    "enableWechatCopyBtn": True,
    "enableExportMenu": True,
    "enableQuickPreviewBtn": True,
    "enableTocBtn": True,
    "enableWinLockBtn": True,
    "skipRemoveConfirm": False,
    "enableTxtFiles": True,
    "enableCodeFiles": True,
    "multiFileMode": "tabs",
    "enableSyncScroll": True,
    "enableLiveSpotlight": True,
    "enableAutoSave": True,
    "autoSaveIntervalSec": 2,
    "defaultSaveDir": str(DEFAULT_NOTES_DIR.resolve()),
    "backupCopyDir": "",
    "enableStatusBar": True,
    "enableEditorToolbar": True,
    "enableTypewriter": False,
    "enableUnslopHelper": True,
    "enableSlashMenu": True,
    "enableSmartList": True,
    "enableEditorSyntax": True,
    "enableAutoPairs": True,
    "enableFocusMode": False,
    "applyFontToEditor": False,
    "quickOpenAsMini": True,
    "previewEngine": "deskmd",
    "enableSpacePreview": True,
    "lockWindowSize": False,
    "closeAction": "tray",
    "autoCheckUpdate": True,
    "autoUpdate": False,
    "defaultView": "split",
    "fontSize": 15.5,
    "lineHeight": 1.82,
    "fontFamily": "sans",
    "shortcuts": dict(DEFAULT_SHORTCUTS),
}

DEFAULT_SESSION_STATE: dict[str, Any] = {
    "theme": "light",
    "lastWorkspacePath": "",
    "lastFilePath": "",
    "openTabs": [],
    "lastView": "split",
    "lastSkin": "business-blue",
    "lastCanvasWidth": "desktop",
    "sidebarCollapsed": False,
    "tocCollapsed": False,
    "zenMode": False,
    "toolboxExpanded": False,
    "windowWidth": 1380,
    "windowHeight": 880,
    "splitRatio": 0.48,
    "editorScrollTop": 0,
    "previewScrollTop": 0,
    "expandedDirs": [],
}


def get_public_default_workspaces() -> list[dict[str, Any]]:
    """开箱即用的跨平台通用默认工作区（零硬编码个人/公司隐私路径；macOS 自动落可写用户目录）。"""
    home = Path.home()
    docs = home / "Documents"
    notes = DEFAULT_NOTES_DIR
    try:
        notes.mkdir(parents=True, exist_ok=True)
    except OSError:
        notes = DATA_DIR / "notes"
        notes.mkdir(parents=True, exist_ok=True)
    items = [
        {"id": "notes", "name": "我的笔记", "subtitle": notes.name, "path": str(notes.resolve()), "badge": "默认"},
    ]
    if EXAMPLES_DIR.exists():
        items.append({"id": "examples", "name": "示例文档", "subtitle": "Examples", "path": str(EXAMPLES_DIR.resolve()), "badge": "演示"})
    if docs.exists():
        items.append({"id": "docs", "name": "本机文档", "subtitle": "Documents", "path": str(docs.resolve()), "badge": "本机"})
    return items


def load_config() -> dict[str, Any]:
    cfg: dict[str, Any] = {}
    if CONFIG_FILE.exists():
        try:
            raw = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                cfg = raw
        except Exception:
            cfg = {}

    cfg.setdefault("custom_workspaces", [])
    cfg.setdefault("hidden_default_workspaces", [])
    cfg.setdefault("recent_files", [])
    cfg.setdefault("allowed_external_files", [])
    cfg.setdefault("use_public_defaults", True)

    ui = dict(DEFAULT_UI_SETTINGS)
    saved_ui = cfg.get("ui_settings") or {}
    if isinstance(saved_ui, dict):
        ui.update(saved_ui)
    sc = dict(DEFAULT_SHORTCUTS)
    if isinstance(saved_ui.get("shortcuts"), dict):
        sc.update(saved_ui["shortcuts"])
    ui["shortcuts"] = sc
    cfg["ui_settings"] = ui

    sess = dict(DEFAULT_SESSION_STATE)
    saved_sess = cfg.get("session_state") or {}
    if isinstance(saved_sess, dict):
        sess.update(saved_sess)
    cfg["session_state"] = sess
    return cfg


def save_config(cfg: dict[str, Any]) -> None:
    """线程安全 + 跨进程容错原子写配置（彻底杜绝 Windows 并发 replace 触发 WinError 32）。"""
    payload = json.dumps(cfg, ensure_ascii=False, indent=2)
    with _CONFIG_LOCK:
        tmp = CONFIG_FILE.with_name(f"config.{os.getpid()}.{threading.get_ident()}.{uuid.uuid4().hex[:6]}.tmp")
        try:
            tmp.write_text(payload, encoding="utf-8")
            for attempt in range(16):
                try:
                    tmp.replace(CONFIG_FILE)
                    return
                except PermissionError:
                    if attempt == 15:
                        # 兜底直接覆写，避免崩溃弹窗
                        CONFIG_FILE.write_text(payload, encoding="utf-8")
                        return
                    time.sleep(0.025)
        finally:
            try:
                if tmp.exists():
                    tmp.unlink()
            except OSError:
                pass


def all_workspaces(cfg: dict[str, Any]) -> list[dict[str, Any]]:
    customs = [{**c, "removable": True, "is_custom": True} for c in cfg.get("custom_workspaces", [])]
    hidden_defaults = {os.path.normcase(os.path.abspath(p)) for p in cfg.get("hidden_default_workspaces", []) if p}
    defaults = [
        {**d, "removable": True, "is_custom": False}
        for d in get_public_default_workspaces()
        if os.path.normcase(os.path.abspath(str(d.get("path", "")))) not in hidden_defaults
    ]
    base = customs if (customs and not cfg.get("use_public_defaults", True)) else (customs + defaults)
    items = []
    seen = set()
    for ws in base:
        p = str(ws.get("path", "")).strip()
        if not p:
            continue
        key = os.path.normcase(os.path.abspath(p))
        if key in seen:
            continue
        seen.add(key)
        items.append({**ws, "exists": Path(p).exists()})
    return items


CODE_EXTS = {".html", ".htm", ".css", ".js", ".ts", ".json", ".py", ".sh", ".yaml", ".yml", ".xml", ".svg"}


def active_exts(cfg: dict[str, Any]) -> set[str]:
    exts = {".md", ".markdown", ".mdown"}
    ui = cfg.get("ui_settings", {})
    if ui.get("enableTxtFiles", True):
        exts.add(".txt")
    if ui.get("enableCodeFiles", True):
        exts |= CODE_EXTS
    return exts


def add_recent_file(cfg: dict[str, Any], file_path: str) -> None:
    recent = [r for r in cfg.get("recent_files", []) if os.path.normcase(r) != os.path.normcase(file_path)]
    recent.insert(0, file_path)
    cfg["recent_files"] = recent[:25]


def register_external_file(file_path: str) -> str:
    p = Path(file_path).resolve()
    cfg = load_config()
    allowed = cfg.get("allowed_external_files", [])
    s = str(p)
    if s not in allowed:
        allowed.insert(0, s)
        cfg["allowed_external_files"] = allowed[:100]
    add_recent_file(cfg, s)
    save_config(cfg)
    return s


def is_path_allowed(target: Path, cfg: dict[str, Any]) -> bool:
    try:
        resolved = target.resolve()
    except Exception:
        return False

    # 允许默认保存目录与备份目录
    for extra_key in ("defaultSaveDir", "backupCopyDir"):
        ep_str = str(cfg.get("ui_settings", {}).get(extra_key, "")).strip()
        if ep_str:
            try:
                ep = Path(ep_str).resolve()
                if resolved == ep or ep in resolved.parents:
                    return True
            except Exception:
                pass

    # 允许当前应用自带示例目录
    for builtin_dir in (APP_ROOT, EXAMPLES_DIR):
        try:
            bd = builtin_dir.resolve()
            if resolved == bd or bd in resolved.parents:
                return True
        except Exception:
            pass

    for ws in all_workspaces(cfg):
        try:
            root = Path(ws["path"]).resolve()
            if resolved == root or root in resolved.parents:
                return True
        except Exception:
            continue

    for ext in cfg.get("allowed_external_files", []):
        try:
            ep = Path(ext).resolve()
            if resolved == ep or ep.parent in resolved.parents or resolved.parent == ep.parent:
                return True
        except Exception:
            continue
    return False


def build_tree(root: Path, base: Path, allowed_exts: set[str], depth: int = 0, max_depth: int = 6) -> list[dict[str, Any]]:
    if depth > max_depth or not root.exists():
        return []
    nodes: list[dict[str, Any]] = []
    try:
        entries = sorted(root.iterdir(), key=lambda e: (not e.is_dir(), e.name.lower()))
    except PermissionError:
        return []

    for entry in entries:
        name = entry.name
        if name.startswith(".") and name not in {".github"}:
            continue
        if entry.is_dir():
            if name in SKIP_DIRS:
                continue
            children = build_tree(entry, base, allowed_exts, depth + 1, max_depth)
            is_empty_dir = False
            if not children and name.lower() not in {"assets", "images", "img", "static", "media"}:
                try:
                    is_empty_dir = next(entry.iterdir(), None) is None
                except OSError:
                    is_empty_dir = False
            if children or is_empty_dir:
                nodes.append(
                    {
                        "type": "dir",
                        "name": name,
                        "path": str(entry),
                        "rel": entry.relative_to(base).as_posix(),
                        "children": children,
                        "empty": is_empty_dir,
                    }
                )
        elif entry.suffix.lower() in allowed_exts:
            try:
                st = entry.stat()
                mtime, size = st.st_mtime, st.st_size
            except OSError:
                mtime, size = 0, 0
            nodes.append(
                {
                    "type": "file",
                    "name": name,
                    "path": str(entry),
                    "rel": entry.relative_to(base).as_posix(),
                    "ext": entry.suffix.lower(),
                    "mtime": mtime,
                    "size": size,
                }
            )
    return nodes


def _pick_folder_dialog(title: str) -> str:
    import tkinter as tk
    from tkinter import filedialog

    root = tk.Tk()
    root.withdraw()
    root.attributes("-topmost", True)
    folder = filedialog.askdirectory(title=title)
    root.destroy()
    return folder or ""


def _pick_file_dialog(title: str) -> str:
    import tkinter as tk
    from tkinter import filedialog

    root = tk.Tk()
    root.withdraw()
    root.attributes("-topmost", True)
    fp = filedialog.askopenfilename(
        title=title,
        filetypes=[
            ("Markdown / 文本 / 代码文件", "*.md *.markdown *.txt *.html *.htm *.css *.js *.ts *.json *.py *.svg *.yaml *.yml *.xml"),
            ("所有文件", "*.*"),
        ],
    )
    root.destroy()
    return fp or ""


def _save_as_dialog(initial_dir: str, initial_name: str) -> str:
    import tkinter as tk
    from tkinter import filedialog

    root = tk.Tk()
    root.withdraw()
    root.attributes("-topmost", True)
    fp = filedialog.asksaveasfilename(
        title="另存为 Markdown / 文本文件",
        initialdir=initial_dir if initial_dir and Path(initial_dir).exists() else str(Path.home()),
        initialfile=initial_name or "新建文档.md",
        defaultextension=".md",
        filetypes=[("Markdown 文件", "*.md"), ("纯文本文件", "*.txt"), ("所有文件", "*.*")],
    )
    root.destroy()
    return fp or ""


def _mirror_backup(target: Path, content: str, cfg: dict[str, Any]) -> str | None:
    bdir_str = str(cfg.get("ui_settings", {}).get("backupCopyDir", "")).strip()
    if not bdir_str:
        return None
    try:
        bdir = Path(bdir_str).resolve()
        bdir.mkdir(parents=True, exist_ok=True)
        dest = bdir / target.name
        if os.path.normcase(str(dest)) == os.path.normcase(str(target)):
            return None
        tmp = dest.with_suffix(dest.suffix + ".bak_tmp")
        tmp.write_text(content, encoding="utf-8")
        tmp.replace(dest)
        return str(dest)
    except Exception:
        return None


class DeskMDHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:
        # 静音正常访问日志，减少 IO 与内存开销
        return

    def _send_json(self, data: Any, status: int = 200) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _send_error_json(self, status: int, detail: str) -> None:
        self._send_json({"detail": detail}, status=status)

    def _send_file(self, path: Path, cache: bool = False) -> None:
        if not path.exists() or not path.is_file():
            self._send_error_json(404, "资源不存在")
            return
        data = path.read_bytes()
        ctype, _ = mimetypes.guess_type(str(path))
        if path.suffix.lower() == ".js":
            ctype = "application/javascript; charset=utf-8"
        elif path.suffix.lower() == ".css":
            ctype = "text/css; charset=utf-8"
        elif path.suffix.lower() == ".svg":
            ctype = "image/svg+xml"
        elif path.suffix.lower() == ".html":
            ctype = "text/html; charset=utf-8"
        self.send_response(200)
        self.send_header("Content-Type", ctype or "application/octet-stream")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "public, max-age=86400" if cache else "no-cache")
        self.end_headers()
        self.wfile.write(data)

    def _read_json_body(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        route = parsed.path
        qs = {k: v[0] for k, v in urllib.parse.parse_qs(parsed.query).items()}

        try:
            if route == "/":
                self._send_file(WEB_DIR / "index.html", cache=False)
                return
            if route.startswith("/static/"):
                rel = urllib.parse.unquote(route[len("/static/"):]).lstrip("/")
                target = (WEB_DIR / rel).resolve()
                if WEB_DIR.resolve() not in target.parents and target != WEB_DIR.resolve():
                    self._send_error_json(403, "非法静态路径")
                    return
                self._send_file(target, cache=("/vendor/" in route))
                return

            if route == "/api/health":
                self._send_json({"status": "ok", "app": "DeskMD", "version": updater.APP_VERSION, "time": time.time()})
                return

            if route == "/api/mcp-info":
                self._send_json(win_integration.get_mcp_config_info())
                return

            if route == "/api/update/check":
                self._send_json(updater.check_for_updates(updater.APP_VERSION))
                return

            if route == "/api/update/status":
                self._send_json(updater.get_update_status())
                return

            if route == "/api/workspaces":
                cfg = load_config()
                recent = []
                for rf in cfg.get("recent_files", []):
                    p = Path(rf)
                    if p.exists() and p.is_file():
                        recent.append({"name": p.name, "path": str(p), "parent": p.parent.name})
                self._send_json({"workspaces": all_workspaces(cfg), "recent_files": recent[:12]})
                return

            if route == "/api/tree":
                ws_path = qs.get("workspace_path", "")
                cfg = load_config()
                root = Path(ws_path).resolve()
                if not is_path_allowed(root, cfg):
                    self._send_error_json(403, "未授权访问该目录")
                    return
                if not root.exists():
                    self._send_error_json(404, "工作区目录不存在")
                    return
                self._send_json({"root": str(root), "tree": build_tree(root, root, active_exts(cfg))})
                return

            if route == "/api/search":
                ws_path = qs.get("workspace_path", "")
                q = qs.get("q", "").strip()
                limit = min(120, max(1, int(qs.get("limit", "40") or 40)))
                cfg = load_config()
                root = Path(ws_path).resolve()
                if not is_path_allowed(root, cfg):
                    self._send_error_json(403, "未授权访问该目录")
                    return
                terms = [t.lower() for t in q.split() if t.strip()]
                if not root.exists() or not terms:
                    self._send_json({"query": q, "count": 0, "results": []})
                    return
                exts = active_exts(cfg)
                results: list[dict[str, Any]] = []
                for folder, dirs, names in os.walk(root):
                    dirs[:] = [d for d in dirs if d not in SKIP_DIRS and not d.startswith(".")]
                    for name in names:
                        p = Path(folder) / name
                        if p.suffix.lower() not in exts:
                            continue
                        rel = p.relative_to(root).as_posix()
                        name_match = all(t in rel.lower() for t in terms)
                        snippets: list[dict[str, Any]] = []
                        try:
                            if p.stat().st_size <= 2_500_000:
                                text = p.read_text(encoding="utf-8-sig", errors="replace")
                                for idx, line in enumerate(text.splitlines(), 1):
                                    low = line.lower()
                                    if all(t in low for t in terms):
                                        pos = low.find(terms[0])
                                        start = max(0, pos - 36)
                                        end = min(len(line), pos + 100)
                                        snippets.append({"line": idx, "text": line[start:end].strip()})
                                        if len(snippets) >= 3:
                                            break
                        except OSError:
                            continue
                        if name_match or snippets:
                            results.append({"name": name, "path": str(p), "rel": rel, "name_match": name_match, "snippets": snippets})
                            if len(results) >= limit:
                                break
                    if len(results) >= limit:
                        break
                results.sort(key=lambda r: (not r["name_match"], len(r["rel"])))
                self._send_json({"query": q, "count": len(results), "results": results})
                return

            if route == "/api/file":
                fpath = qs.get("path", "")
                reg = qs.get("register", "false").lower() == "true"
                target = Path(fpath).resolve()
                cfg = load_config()
                if reg and target.exists() and target.is_file() and target.suffix.lower() in ({" .md".strip(), ".markdown", ".mdown", ".txt"} | CODE_EXTS):
                    register_external_file(str(target))
                    cfg = load_config()
                if not is_path_allowed(target, cfg):
                    self._send_error_json(403, "该文件路径不在已挂载工作区或允许列表中")
                    return
                if not target.exists() or not target.is_file():
                    self._send_error_json(404, "文件不存在")
                    return
                content = target.read_text(encoding="utf-8-sig", errors="replace")
                add_recent_file(cfg, str(target))
                save_config(cfg)
                st = target.stat()
                self._send_json({
                    "path": str(target),
                    "name": target.name,
                    "dir": str(target.parent),
                    "content": content,
                    "size": st.st_size,
                    "mtime": st.st_mtime,
                })
                return

            if route == "/api/asset":
                md_path = qs.get("md_path", "")
                rel = qs.get("rel", "")
                cfg = load_config()
                md_file = Path(md_path).resolve()
                if not is_path_allowed(md_file, cfg):
                    self._send_error_json(403, "未授权访问")
                    return
                asset = (md_file.parent / urllib.parse.unquote(rel)).resolve()
                if not is_path_allowed(asset, cfg):
                    self._send_error_json(403, "图片路径超出允许范围")
                    return
                self._send_file(asset, cache=False)
                return

            if route == "/api/open-poll":
                q = list(_RUNTIME["pending_queue"])
                _RUNTIME["pending_queue"].clear()
                _OPEN_EVENT.clear()
                self._send_json({"requests": q})
                return

            if route == "/api/open-wait":
                # 毫秒级阻塞长轮询：一有外部打开/空格预览请求立即唤醒返回（< 10ms）
                if not _RUNTIME["pending_queue"]:
                    _OPEN_EVENT.wait(timeout=20.0)
                q = list(_RUNTIME["pending_queue"])
                _RUNTIME["pending_queue"].clear()
                _OPEN_EVENT.clear()
                self._send_json({"requests": q})
                return

            if route == "/api/settings":
                cfg = load_config()
                self._send_json({
                    "ui_settings": cfg.get("ui_settings", dict(DEFAULT_UI_SETTINGS)),
                    "session_state": cfg.get("session_state", dict(DEFAULT_SESSION_STATE)),
                    "system": win_integration.get_integration_status(),
                })
                return

            self._send_error_json(404, f"未知接口: {route}")
        except Exception as e:
            self._send_error_json(500, str(e))

    def do_POST(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        route = parsed.path

        try:
            body = self._read_json_body()

            if route == "/api/workspaces":
                p = Path(str(body.get("path", ""))).resolve()
                if not p.exists() or not p.is_dir():
                    self._send_error_json(400, f"目录不存在: {p}")
                    return
                cfg = load_config()
                name = str(body.get("name") or p.name).strip() or p.name
                entry = {"id": f"custom_{int(time.time())}", "name": name, "subtitle": p.name, "path": str(p), "badge": "自选"}
                customs = [c for c in cfg.get("custom_workspaces", []) if os.path.normcase(c.get("path", "")) != os.path.normcase(str(p))]
                customs.append(entry)
                cfg["custom_workspaces"] = customs
                cfg["hidden_default_workspaces"] = [
                    hp for hp in cfg.get("hidden_default_workspaces", [])
                    if os.path.normcase(os.path.abspath(hp)) != os.path.normcase(str(p))
                ]
                save_config(cfg)
                self._send_json({"workspace": {**entry, "exists": True, "removable": True, "is_custom": True}, "workspaces": all_workspaces(cfg)})
                return

            if route == "/api/workspaces/remove":
                raw_path = str(body.get("path", "")).strip()
                if not raw_path:
                    self._send_error_json(400, "缺少要移除的目录路径")
                    return
                norm_target = os.path.normcase(os.path.abspath(raw_path))
                cfg = load_config()
                before_customs = cfg.get("custom_workspaces", [])
                after_customs = [c for c in before_customs if os.path.normcase(os.path.abspath(str(c.get("path", "")))) != norm_target]
                cfg["custom_workspaces"] = after_customs
                # 若属于内置默认工作区，则记录到隐藏列表（不删磁盘，随时可重新挂载）
                default_keys = {os.path.normcase(os.path.abspath(str(d.get("path", "")))) for d in get_public_default_workspaces()}
                if norm_target in default_keys:
                    hidden = list(cfg.get("hidden_default_workspaces", []))
                    if not any(os.path.normcase(os.path.abspath(h)) == norm_target for h in hidden):
                        hidden.append(os.path.abspath(raw_path))
                    cfg["hidden_default_workspaces"] = hidden
                save_config(cfg)
                self._send_json({"ok": True, "workspaces": all_workspaces(cfg)})
                return

            if route == "/api/recent/remove":
                cfg = load_config()
                if body.get("clear_all"):
                    cfg["recent_files"] = []
                else:
                    raw_path = str(body.get("path", "")).strip()
                    if not raw_path:
                        self._send_error_json(400, "缺少文件路径")
                        return
                    norm_target = os.path.normcase(os.path.abspath(raw_path))
                    cfg["recent_files"] = [
                        r for r in cfg.get("recent_files", [])
                        if os.path.normcase(os.path.abspath(r)) != norm_target
                    ]
                    cfg["allowed_external_files"] = [
                        a for a in cfg.get("allowed_external_files", [])
                        if os.path.normcase(os.path.abspath(a)) != norm_target
                    ]
                save_config(cfg)
                recent = []
                for rf in cfg.get("recent_files", []):
                    p = Path(rf)
                    if p.exists() and p.is_file():
                        recent.append({"name": p.name, "path": str(p), "parent": p.parent.name})
                self._send_json({"ok": True, "recent_files": recent[:12]})
                return

            if route == "/api/settings/reset":
                cfg = load_config()
                cfg["ui_settings"] = dict(DEFAULT_UI_SETTINGS)
                cfg["hidden_default_workspaces"] = []
                save_config(cfg)
                self._send_json({"ok": True, "ui_settings": cfg["ui_settings"], "workspaces": all_workspaces(cfg)})
                return

            if route == "/api/pick-folder":
                folder = _pick_folder_dialog("选择要挂载到 DeskMD 的文件夹")
                if not folder:
                    self._send_json({"cancelled": True})
                    return
                p = Path(folder).resolve()
                cfg = load_config()
                entry = {"id": f"custom_{int(time.time())}", "name": p.name, "subtitle": p.name, "path": str(p), "badge": "自选"}
                customs = [c for c in cfg.get("custom_workspaces", []) if os.path.normcase(c.get("path", "")) != os.path.normcase(str(p))]
                customs.append(entry)
                cfg["custom_workspaces"] = customs
                save_config(cfg)
                self._send_json({"cancelled": False, "workspace": {**entry, "exists": True}, "workspaces": all_workspaces(cfg)})
                return

            if route == "/api/pick-save-dir":
                title = str(body.get("title") or "选择自动保存 / 备份目录")
                folder = _pick_folder_dialog(title)
                if not folder:
                    self._send_json({"cancelled": True})
                    return
                self._send_json({"cancelled": False, "path": str(Path(folder).resolve())})
                return

            if route == "/api/pick-file":
                fp = _pick_file_dialog("选择要打开的 Markdown / TXT 文件")
                if not fp:
                    self._send_json({"cancelled": True})
                    return
                self._send_json({"cancelled": False, "path": register_external_file(fp)})
                return

            if route == "/api/file/save-as":
                cfg = load_config()
                init_dir = str(body.get("initial_dir") or cfg.get("ui_settings", {}).get("defaultSaveDir") or "")
                init_name = str(body.get("initial_name") or "未命名文档.md")
                content = str(body.get("content") or "")
                fp = _save_as_dialog(init_dir, init_name)
                if not fp:
                    self._send_json({"cancelled": True})
                    return
                target = Path(fp).resolve()
                target.parent.mkdir(parents=True, exist_ok=True)
                tmp = target.with_suffix(target.suffix + ".deskmd_tmp")
                tmp.write_text(content, encoding="utf-8")
                tmp.replace(target)
                reg_path = register_external_file(str(target))
                backup_path = _mirror_backup(target, content, load_config())
                self._send_json({"cancelled": False, "path": reg_path, "name": target.name, "backup_path": backup_path})
                return

            if route == "/api/file/autosave-draft":
                """当未打开文件直接写作时，自动落盘到指定的 defaultSaveDir。"""
                cfg = load_config()
                content = str(body.get("content") or "")
                save_dir_str = str(cfg.get("ui_settings", {}).get("defaultSaveDir") or DEFAULT_NOTES_DIR).strip()
                save_dir = Path(save_dir_str).resolve()
                save_dir.mkdir(parents=True, exist_ok=True)
                # 尝试用首行 H1 做文件名
                first_h1 = ""
                for ln in content.splitlines():
                    m = re.match(r"^\s*#\s+(.+)$", ln)
                    if m:
                        first_h1 = re.sub(r'[\\/:*?"<>|]+', "_", m.group(1).strip())[:32]
                        break
                stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
                fname = f"{first_h1}_{stamp}.md" if first_h1 else f"草稿_{stamp}.md"
                target = save_dir / fname
                target.write_text(content, encoding="utf-8")
                reg_path = register_external_file(str(target))
                backup_path = _mirror_backup(target, content, load_config())
                self._send_json({"ok": True, "path": reg_path, "name": target.name, "backup_path": backup_path})
                return

            if route == "/api/file":
                target = Path(str(body.get("path", ""))).resolve()
                content = str(body.get("content", ""))
                cfg = load_config()
                if not is_path_allowed(target, cfg):
                    self._send_error_json(403, "无权写入该路径")
                    return
                target.parent.mkdir(parents=True, exist_ok=True)
                tmp = target.with_suffix(target.suffix + ".deskmd_tmp")
                tmp.write_text(content, encoding="utf-8")
                tmp.replace(target)
                backup_path = _mirror_backup(target, content, cfg)
                st = target.stat()
                self._send_json({"ok": True, "path": str(target), "size": st.st_size, "mtime": st.st_mtime, "backup_path": backup_path})
                return

            if route == "/api/file/create":
                cfg = load_config()
                base_raw = str(body.get("parent_dir") or body.get("workspace_path") or "").strip()
                root = Path(base_raw).resolve()
                if not is_path_allowed(root, cfg) or not root.exists() or not root.is_dir():
                    self._send_error_json(403, "未授权的目标目录")
                    return
                rel = str(body.get("rel_path", "")).strip().lstrip("/\\")
                if not rel:
                    self._send_error_json(400, "文件名不能为空")
                    return
                if not rel.lower().endswith((".md", ".markdown", ".txt")):
                    rel += ".md"
                target = (root / rel).resolve()
                if root not in target.parents:
                    self._send_error_json(403, "非法相对路径")
                    return
                if target.exists():
                    self._send_error_json(409, "文件已存在")
                    return
                target.parent.mkdir(parents=True, exist_ok=True)
                initial = str(body.get("content", ""))
                if not initial.strip():
                    initial = f"# {target.stem}\n\n"
                target.write_text(initial, encoding="utf-8")
                add_recent_file(cfg, str(target))
                save_config(cfg)
                self._send_json({"ok": True, "path": str(target), "name": target.name})
                return

            if route == "/api/folder/create":
                cfg = load_config()
                base_raw = str(body.get("parent_dir") or body.get("workspace_path") or "").strip()
                if not base_raw:
                    self._send_error_json(400, "缺少目标父目录")
                    return
                root = Path(base_raw).resolve()
                if not is_path_allowed(root, cfg) or not root.exists() or not root.is_dir():
                    self._send_error_json(403, "未授权的目标目录")
                    return
                rel = str(body.get("rel_path", "")).strip().strip("/\\")
                if not rel:
                    self._send_error_json(400, "文件夹名称不能为空")
                    return
                target = (root / rel).resolve()
                if root not in target.parents:
                    self._send_error_json(403, "非法子文件夹路径")
                    return
                if target.exists():
                    self._send_error_json(409, "同名文件夹或文件已存在")
                    return
                target.mkdir(parents=True, exist_ok=True)
                self._send_json({"ok": True, "path": str(target), "name": target.name, "rel": target.relative_to(root).as_posix()})
                return

            if route == "/api/update/install":
                dl_url = str(body.get("download_url") or "").strip()
                asset_name = str(body.get("asset_name") or "").strip()
                latest_ver = str(body.get("latest_version") or "").strip()
                res = updater.start_update_install(dl_url, asset_name, latest_ver, DATA_DIR, APP_ROOT)
                self._send_json(res)
                return

            if route == "/api/upload-image":
                md_file = Path(str(body.get("md_path", ""))).resolve()
                cfg = load_config()
                if not is_path_allowed(md_file, cfg):
                    self._send_error_json(403, "无权写入该目录")
                    return
                data_url = str(body.get("data_url", ""))
                match = re.match(r"^data:image/([a-zA-Z0-9.+-]+);base64,(.+)$", data_url, re.S)
                if not match:
                    self._send_error_json(400, "无效的图片数据格式")
                    return
                ext = match.group(1).lower().replace("jpeg", "jpg").replace("svg+xml", "svg")
                if ext not in {"png", "jpg", "gif", "webp", "svg", "bmp"}:
                    ext = "png"
                raw = base64.b64decode(match.group(2))
                assets_dir = md_file.parent / "assets"
                assets_dir.mkdir(parents=True, exist_ok=True)
                stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
                suffix_ms = f"{int(time.time() * 1000) % 10000:04d}"
                safe_base = f"img_{stamp}_{suffix_ms}.{ext}"
                fname = str(body.get("filename") or "")
                if fname:
                    cleaned = re.sub(r"[^\w\u4e00-\u9fff-]+", "_", Path(fname).stem).strip("_")
                    if cleaned and cleaned.lower() != "image":
                        safe_base = f"{cleaned[:32]}_{stamp}.{ext}"
                dest = assets_dir / safe_base
                dest.write_bytes(raw)
                self._send_json({"ok": True, "rel_path": f"assets/{safe_base}", "abs_path": str(dest)})
                return

            if route == "/api/reveal":
                target = Path(str(body.get("path", ""))).resolve()
                cfg = load_config()
                if not is_path_allowed(target, cfg) or not target.exists():
                    self._send_error_json(404, "路径不存在")
                    return
                if os.name == "nt":
                    if target.is_file():
                        subprocess.Popen(["explorer", "/select,", str(target)])
                    else:
                        os.startfile(str(target))
                elif sys.platform == "darwin":
                    subprocess.Popen(["open", "-R", str(target)])
                self._send_json({"ok": True})
                return

            if route == "/api/settings":
                cfg = load_config()
                ui = dict(cfg.get("ui_settings", DEFAULT_UI_SETTINGS))
                for k, default_val in DEFAULT_UI_SETTINGS.items():
                    if k not in body:
                        continue
                    val = body[k]
                    if k == "shortcuts" and isinstance(val, dict):
                        sc = dict(DEFAULT_SHORTCUTS)
                        for sk, sv in val.items():
                            if sk in DEFAULT_SHORTCUTS and isinstance(sv, str) and sv.strip():
                                sc[sk] = sv.strip()
                        ui["shortcuts"] = sc
                    elif isinstance(default_val, bool):
                        ui[k] = bool(val)
                    elif isinstance(default_val, (int, float)):
                        try:
                            ui[k] = float(val) if isinstance(default_val, float) else int(val)
                        except (TypeError, ValueError):
                            pass
                    elif isinstance(default_val, str):
                        ui[k] = str(val).strip()
                cfg["ui_settings"] = ui
                save_config(cfg)
                self._send_json({"ok": True, "ui_settings": ui})
                return

            if route == "/api/open-external-url":
                url = str(body.get("url", "")).strip()
                if not url.lower().startswith(("http://", "https://", "mailto:")):
                    self._send_error_json(400, "不支持的链接协议")
                    return
                import webbrowser
                webbrowser.open(url)
                self._send_json({"ok": True})
                return

            if route == "/api/resolve-link":
                md_path = str(body.get("md_path", "")).strip()
                href = str(body.get("href", "")).strip()
                if not md_path or not href:
                    self._send_error_json(400, "缺少路径参数")
                    return
                clean_href = urllib.parse.unquote(href.split("#", 1)[0]).strip()
                base_dir = Path(md_path).resolve().parent
                target = (base_dir / clean_href).resolve()
                cfg = load_config()
                if not is_path_allowed(target, cfg):
                    self._send_error_json(403, "目标路径不在允许范围内")
                    return
                if not target.exists():
                    self._send_error_json(404, f"未找到链接目标：{clean_href}")
                    return
                self._send_json({"ok": True, "path": str(target), "is_dir": target.is_dir()})
                return

            if route == "/api/export/html":
                title = str(body.get("title") or "DeskMD导出文档")
                html_str = str(body.get("html") or "")
                init_dir = str(body.get("initial_dir") or "")
                import tkinter as tk
                from tkinter import filedialog
                root = tk.Tk()
                root.withdraw()
                root.attributes("-topmost", True)
                fp = filedialog.asksaveasfilename(
                    title="导出独立 HTML 文件",
                    initialdir=init_dir if init_dir and Path(init_dir).exists() else str(Path.home()),
                    initialfile=f"{title}.html",
                    defaultextension=".html",
                    filetypes=[("HTML 网页文件", "*.html")],
                )
                root.destroy()
                if not fp:
                    self._send_json({"cancelled": True})
                    return
                Path(fp).write_text(html_str, encoding="utf-8")
                self._send_json({"cancelled": False, "path": fp})
                return

            if route == "/api/export/png":
                title = str(body.get("title") or "DeskMD长图")
                data_url = str(body.get("data_url") or "")
                init_dir = str(body.get("initial_dir") or "")
                m = re.match(r"^data:image/png;base64,(.+)$", data_url, re.S)
                if not m:
                    self._send_error_json(400, "无效的 PNG 数据")
                    return
                import tkinter as tk
                from tkinter import filedialog
                root = tk.Tk()
                root.withdraw()
                root.attributes("-topmost", True)
                fp = filedialog.asksaveasfilename(
                    title="导出高清长图 (PNG)",
                    initialdir=init_dir if init_dir and Path(init_dir).exists() else str(Path.home()),
                    initialfile=f"{title}.png",
                    defaultextension=".png",
                    filetypes=[("PNG 图片", "*.png")],
                )
                root.destroy()
                if not fp:
                    self._send_json({"cancelled": True})
                    return
                Path(fp).write_bytes(base64.b64decode(m.group(1)))
                self._send_json({"cancelled": False, "path": fp})
                return

            if route == "/api/open-request":
                fpath = str(body.get("file", "")).strip()
                mode = str(body.get("mode", "quick"))
                enqueue_open_request(fpath, mode)
                cb = _RUNTIME.get("open_cb")
                if callable(cb):
                    try:
                        cb(fpath, mode)
                    except Exception:
                        pass
                self._send_json({"ok": True})
                return

            if route == "/api/session":
                cfg = load_config()
                sess = dict(cfg.get("session_state", DEFAULT_SESSION_STATE))
                for k in DEFAULT_SESSION_STATE:
                    if k in body:
                        sess[k] = body[k]
                cfg["session_state"] = sess
                save_config(cfg)
                self._send_json({"ok": True, "session_state": sess})
                return

            if route == "/api/system/context-menu":
                res = win_integration.register_context_menu(bool(body.get("include_txt", True))) if body.get("enable", True) else win_integration.unregister_context_menu()
                self._send_json(res)
                return
            if route == "/api/system/explorer-preview":
                self._send_json(win_integration.enable_explorer_md_preview(bool(body.get("enable", True))))
                return
            if route == "/api/system/default-ext":
                self._send_json(win_integration.set_default_file_association(str(body.get("ext", ".md")), bool(body.get("reset", False))))
                return
            if route == "/api/system/open-default-apps":
                self._send_json(win_integration.open_windows_default_apps())
                return
            if route == "/api/system/shortcuts":
                self._send_json(win_integration.create_shortcuts())
                return
            if route == "/api/system/quicklook":
                self._send_json(win_integration.launch_quicklook_if_installed())
                return
            if route == "/api/system/autostart":
                self._send_json(win_integration.set_autostart(bool(body.get("enable", True))))
                return

            self._send_error_json(404, f"未知接口: {route}")
        except Exception as e:
            self._send_error_json(500, str(e))


def create_server(host: str = "127.0.0.1", port: int = 18421) -> ThreadingHTTPServer:
    ThreadingHTTPServer.allow_reuse_address = True
    return ThreadingHTTPServer((host, port), DeskMDHandler)


if __name__ == "__main__":
    srv = create_server()
    print("DeskMD stdlib server running on http://127.0.0.1:18421")
    srv.serve_forever()
