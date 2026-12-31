"""DeskMD 极速低内存独立桌面启动器（零导入毫秒快转 + 精准本进程 HWND + 零白屏唤醒 + 120Hz 拖动/8向缩放）。"""
from __future__ import annotations

import os
import sys

# ==================== 极速热路径（--mcp 直入 stdio 服务；已有实例运行时 < 40ms 秒转并退出） ====================
if __name__ == "__main__" and "--mcp" in sys.argv:
    if not getattr(sys, "frozen", False):
        _root_mcp = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        if _root_mcp not in sys.path:
            sys.path.insert(0, _root_mcp)
    from app.mcp_server import run_mcp_stdio
    raise SystemExit(run_mcp_stdio())


def _fast_forward_if_running() -> bool:
    if "--server-only" in sys.argv or "--minimized" in sys.argv:
        return False
    quick_file = ""
    if "--quick" in sys.argv:
        idx = sys.argv.index("--quick")
        if idx + 1 < len(sys.argv):
            quick_file = os.path.abspath(sys.argv[idx + 1])
    import socket
    try:
        sock = socket.create_connection(("127.0.0.1", 18421), timeout=0.18)
    except OSError:
        return False
    try:
        if os.name == "nt":
            import ctypes
            try:
                ctypes.windll.user32.AllowSetForegroundWindow(-1)
            except Exception:
                pass
        import json as _json
        body = _json.dumps(
            {"file": quick_file, "mode": "quick" if quick_file else "focus"},
            ensure_ascii=False,
        ).encode("utf-8")
        req = (
            b"POST /api/open-request HTTP/1.1\r\n"
            b"Host: 127.0.0.1:18421\r\n"
            b"Content-Type: application/json\r\n"
            b"Connection: close\r\n"
            b"Content-Length: " + str(len(body)).encode("ascii") + b"\r\n\r\n" + body
        )
        sock.sendall(req)
        sock.settimeout(1.2)
        resp = sock.recv(128)
        return b"200 OK" in resp
    except Exception:
        return False
    finally:
        try:
            sock.close()
        except Exception:
            pass


if __name__ == "__main__" and _fast_forward_if_running():
    os._exit(0)

import argparse
import ctypes
import ctypes.wintypes as wt
import gc
import json
import socket
import subprocess
import threading
import time
import urllib.parse
import urllib.request
from pathlib import Path

if getattr(sys, "frozen", False):
    BUNDLE_ROOT = Path(getattr(sys, "_MEIPASS", Path(sys.executable).parent))
    APP_ROOT = Path(sys.executable).resolve().parent
    if sys.platform == "darwin":
        DATA_DIR = Path.home() / "Library" / "Application Support" / "DeskMD"
    else:
        DATA_DIR = APP_ROOT / "data"
else:
    APP_ROOT = Path(__file__).resolve().parent.parent
    BUNDLE_ROOT = APP_ROOT
    DATA_DIR = APP_ROOT / "data"
    if str(APP_ROOT) not in sys.path:
        sys.path.insert(0, str(APP_ROOT))

HOST = "127.0.0.1"
PORT = 18421
BASE_URL = f"http://{HOST}:{PORT}"
try:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
except OSError:
    DATA_DIR = Path.home() / ".deskmd_data"
    DATA_DIR.mkdir(parents=True, exist_ok=True)
PROFILE_DIR = DATA_DIR / "desktop_window_profile"
HWND_FILE = DATA_DIR / "runtime_hwnd.txt"
ICON_ICO = BUNDLE_ROOT / "web" / "icon.ico"

_MUTEX_HANDLE = None
_POSIX_LOCK_FD = None
_OWN_HWND: int = 0


def acquire_single_instance_mutex() -> bool:
    """跨平台 OS 级单实例互斥锁（Win32 Mutex / macOS flock）：防止连开多文件弹多窗卡死或爆内存。"""
    global _MUTEX_HANDLE, _POSIX_LOCK_FD
    if os.name != "nt":
        try:
            import fcntl
            lock_path = Path("/tmp/deskmd_single_instance_v2.lock")
            fd = os.open(str(lock_path), os.O_CREAT | os.O_RDWR, 0o600)
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except OSError:
                os.close(fd)
                return False
            _POSIX_LOCK_FD = fd
            return True
        except Exception:
            return not is_server_running()
    kernel32 = ctypes.windll.kernel32
    ERROR_ALREADY_EXISTS = 183
    handle = kernel32.CreateMutexW(None, False, "Local\\DeskMD_SingleInstance_Mutex_V2")
    last_err = kernel32.GetLastError()
    if last_err == ERROR_ALREADY_EXISTS:
        if handle:
            kernel32.CloseHandle(handle)
        return False
    _MUTEX_HANDLE = handle
    return True


class _MONITORINFO(ctypes.Structure):
    _fields_ = [
        ("cbSize", wt.DWORD),
        ("rcMonitor", wt.RECT),
        ("rcWork", wt.RECT),
        ("dwFlags", wt.DWORD),
    ]


def _find_hwnd_for_pid(pid: int) -> int:
    """精准按 PID 枚举当前进程自己的顶层主窗口，彻底杜绝 FindWindowW('DeskMD') 撞同名资源管理器文件夹！"""
    if os.name != "nt":
        return 0
    try:
        u = ctypes.windll.user32
        u.GetWindowThreadProcessId.argtypes = [wt.HWND, ctypes.POINTER(wt.DWORD)]
        u.GetWindowThreadProcessId.restype = wt.DWORD
        u.GetWindowTextW.argtypes = [wt.HWND, wt.LPWSTR, ctypes.c_int]
        u.GetWindowTextW.restype = ctypes.c_int
        u.GetClassNameW.argtypes = [wt.HWND, wt.LPWSTR, ctypes.c_int]
        u.GetClassNameW.restype = ctypes.c_int
        u.IsWindowVisible.argtypes = [wt.HWND]
        u.IsWindowVisible.restype = wt.BOOL

        found: list[int] = []
        fallback: list[int] = []
        ENUMPROC = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)

        def _cb(hwnd: int, _lp: int) -> bool:
            wpid = wt.DWORD(0)
            u.GetWindowThreadProcessId(hwnd, ctypes.byref(wpid))
            if wpid.value != pid:
                return True
            tbuf = ctypes.create_unicode_buffer(128)
            u.GetWindowTextW(hwnd, tbuf, 128)
            if tbuf.value == "DeskMD":
                cbuf = ctypes.create_unicode_buffer(128)
                u.GetClassNameW(hwnd, cbuf, 128)
                # 排除系统文件夹窗口类（虽然 PID 已过滤，加一层双保险）
                if cbuf.value not in ("CabinetWClass", "ExploreWClass"):
                    if u.IsWindowVisible(hwnd):
                        found.append(int(hwnd))
                    else:
                        fallback.append(int(hwnd))
            return True

        u.EnumWindows(ENUMPROC(_cb), 0)
        if found:
            return found[0]
        if fallback:
            return fallback[0]
    except Exception:
        pass
    return 0


def get_own_hwnd(win=None) -> int:
    """获取当前 DeskMD 主窗口的唯一精确 HWND，并写入 runtime_hwnd.txt 供外部单实例准确唤醒。"""
    global _OWN_HWND
    if os.name != "nt":
        return 0
    u = ctypes.windll.user32
    u.IsWindow.argtypes = [wt.HWND]
    u.IsWindow.restype = wt.BOOL
    if _OWN_HWND and u.IsWindow(_OWN_HWND):
        return _OWN_HWND

    # 1. 优先直接从 pywebview WinForms 窗体对象取原生 Handle
    if win is not None:
        try:
            native = getattr(win, "native", None)
            if native is not None and hasattr(native, "Handle"):
                h = int(native.Handle.ToInt64())
                if h and u.IsWindow(h):
                    _OWN_HWND = h
                    _persist_hwnd(h)
                    return h
        except Exception:
            pass

    # 2. 按当前进程 PID 枚举窗口
    h = _find_hwnd_for_pid(os.getpid())
    if h:
        _OWN_HWND = h
        _persist_hwnd(h)
        return h
    return 0


def _persist_hwnd(hwnd: int) -> None:
    try:
        HWND_FILE.write_text(str(int(hwnd)), encoding="utf-8")
    except Exception:
        pass


def _read_running_hwnd() -> int:
    if os.name != "nt":
        return 0
    if _OWN_HWND:
        return _OWN_HWND
    try:
        if HWND_FILE.exists():
            h = int(HWND_FILE.read_text(encoding="utf-8").strip())
            u = ctypes.windll.user32
            u.IsWindow.argtypes = [wt.HWND]
            u.IsWindow.restype = wt.BOOL
            if h and u.IsWindow(h):
                return h
    except Exception:
        pass
    return 0


def _get_work_area_for_cursor() -> tuple[int, int, int, int, int, int]:
    """返回 (cursor_x, cursor_y, work_left, work_top, work_right, work_bottom)。"""
    if os.name != "nt":
        return (400, 300, 0, 0, 1440, 900)
    try:
        u = ctypes.windll.user32
        pt = wt.POINT()
        u.GetCursorPos(ctypes.byref(pt))
        u.MonitorFromPoint.argtypes = [wt.POINT, wt.DWORD]
        u.MonitorFromPoint.restype = ctypes.c_void_p
        u.GetMonitorInfoW.argtypes = [ctypes.c_void_p, ctypes.POINTER(_MONITORINFO)]
        u.GetMonitorInfoW.restype = wt.BOOL
        hmon = u.MonitorFromPoint(pt, 2)  # MONITOR_DEFAULTTONEAREST
        mi = _MONITORINFO()
        mi.cbSize = ctypes.sizeof(_MONITORINFO)
        if hmon and u.GetMonitorInfoW(hmon, ctypes.byref(mi)):
            r = mi.rcWork
            return (pt.x, pt.y, r.left, r.top, r.right, r.bottom)
        sw = u.GetSystemMetrics(0)
        sh = u.GetSystemMetrics(1)
        return (pt.x, pt.y, 0, 0, sw, sh - 48)
    except Exception:
        return (400, 300, 0, 0, 1440, 900)


def calc_near_cursor_pos(win_w: int, win_h: int) -> tuple[int, int]:
    """计算极速预览小窗最佳坐标：优先贴近鼠标/文件旁边，右侧不够放则自动移至左侧或当前屏居中，绝不卡左上角！"""
    cx, cy, wl, wt_y, wr, wb = _get_work_area_for_cursor()
    work_w = max(win_w, wr - wl)
    gap = 34
    if cx + gap + win_w <= wr - 12:
        x = cx + gap
    elif cx - gap - win_w >= wl + 12:
        x = cx - gap - win_w
    else:
        x = wl + (work_w - win_w) // 2
    y = cy - win_h // 3
    y = max(wt_y + 18, min(y, wb - win_h - 18))
    x = max(wl + 12, min(x, wr - win_w - 12))
    return (int(x), int(y))


def move_and_resize_hwnd(hwnd: int, x: int | None, y: int | None, w: int | None, h: int | None, topmost_flash: bool = False) -> None:
    """零死锁 Win32 SetWindowPos 移动/调整指定 HWND，并强制触发 WebView2 子窗口完整重绘防白屏。"""
    if os.name != "nt" or not hwnd:
        return
    try:
        u = ctypes.windll.user32
        u.ShowWindow.argtypes = [wt.HWND, ctypes.c_int]
        u.IsIconic.argtypes = [wt.HWND]
        u.IsZoomed.argtypes = [wt.HWND]
        u.SetWindowPos.argtypes = [wt.HWND, ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wt.UINT]
        u.SetWindowPos.restype = wt.BOOL
        u.RedrawWindow.argtypes = [wt.HWND, ctypes.c_void_p, ctypes.c_void_p, wt.UINT]
        u.RedrawWindow.restype = wt.BOOL

        if u.IsIconic(hwnd) or u.IsZoomed(hwnd):
            u.ShowWindow(hwnd, 9)  # SW_RESTORE
        flags = 0x0040 | 0x0020  # SWP_SHOWWINDOW | SWP_FRAMECHANGED（强通知内嵌 WebView2 重算布局）
        if x is None or y is None:
            flags |= 0x0002  # SWP_NOMOVE
            x, y = 0, 0
        if w is None or h is None:
            flags |= 0x0001  # SWP_NOSIZE
            w, h = 0, 0
        if topmost_flash:
            u.SetWindowPos(hwnd, ctypes.c_void_p(-1), int(x), int(y), int(w), int(h), flags)
            u.SetWindowPos(hwnd, ctypes.c_void_p(-2), int(x), int(y), int(w), int(h), flags)
        else:
            u.SetWindowPos(hwnd, ctypes.c_void_p(0), int(x), int(y), int(w), int(h), flags | 0x0004)
        # RDW_INVALIDATE(1) | RDW_ERASE(4) | RDW_ALLCHILDREN(0x80) | RDW_UPDATENOW(0x100)
        u.RedrawWindow(hwnd, None, None, 0x0185)
    except Exception:
        pass


def bring_existing_window_to_front(hwnd: int = 0) -> None:
    """纯线程安全置顶与聚焦（绝不伪造 Alt 键防触发企业微信搜索，绝不 AttachThreadInput 防死锁！）。"""
    if sys.platform == "darwin":
        try:
            subprocess.Popen(
                ["osascript", "-e", 'tell application "System Events" to set frontmost of first process whose name contains "DeskMD" or name contains "Python" to true'],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        except Exception:
            pass
        return
    if os.name != "nt":
        return
    try:
        target = hwnd or _read_running_hwnd()
        if not target:
            return
        u = ctypes.windll.user32
        u.SetWindowPos.argtypes = [wt.HWND, ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wt.UINT]
        u.SetForegroundWindow.argtypes = [wt.HWND]
        u.BringWindowToTop.argtypes = [wt.HWND]
        u.ShowWindow.argtypes = [wt.HWND, ctypes.c_int]
        u.IsIconic.argtypes = [wt.HWND]

        if u.IsIconic(target):
            u.ShowWindow(target, 9)  # SW_RESTORE
        else:
            u.ShowWindow(target, 5)  # SW_SHOW

        u.SetWindowPos(target, ctypes.c_void_p(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040)
        u.SetWindowPos(target, ctypes.c_void_p(-2), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040)
        u.BringWindowToTop(target)
        u.SetForegroundWindow(target)
    except Exception:
        pass


def is_server_running() -> bool:
    try:
        with socket.create_connection((HOST, PORT), timeout=0.3):
            return True
    except OSError:
        return False


def send_single_instance_open(quick_file: str | None) -> bool:
    """向已运行的 DeskMD 实例发送打开请求（绕过代理、放行前台权、绝不碰 config.json），发完即退。"""
    for _ in range(40):
        if is_server_running():
            break
        time.sleep(0.1)

    if os.name == "nt":
        try:
            ctypes.windll.user32.AllowSetForegroundWindow(-1)  # ASFW_ANY
        except Exception:
            pass

    payload = json.dumps({
        "file": str(Path(quick_file).resolve()) if quick_file else "",
        "mode": "quick" if quick_file else "focus",
    }).encode("utf-8")
    req = urllib.request.Request(
        f"{BASE_URL}/api/open-request",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(req, timeout=2.0) as r:
            if r.status == 200:
                bring_existing_window_to_front()
                return True
    except Exception:
        pass
    return False


def find_edge_or_chrome() -> str | None:
    if sys.platform == "darwin":
        for c in (
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
            "/Applications/Chromium.app/Contents/MacOS/Chromium",
        ):
            if os.path.exists(c):
                return c
        return None
    for c in (
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    ):
        if os.path.exists(c):
            return c
    return None


def launch_browser_fallback(url: str, quick: bool = False) -> subprocess.Popen | None:
    PROFILE_DIR.mkdir(parents=True, exist_ok=True)
    browser = find_edge_or_chrome()
    if browser:
        size = "820,660" if quick else "1380,880"
        cmd = [
            browser,
            f"--app={url}",
            f"--user-data-dir={PROFILE_DIR}",
            f"--window-size={size}",
            "--disable-features=msEdgeSidebarV2",
            "--no-first-run",
            "--no-default-browser-check",
        ]
        return subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    import webbrowser
    webbrowser.open(url)
    return None


def build_url(quick_file: str | None = None, frameless: bool = False) -> str:
    params: dict[str, str] = {}
    if quick_file:
        params["mode"] = "quick"
        params["file"] = str(Path(quick_file).resolve())
    if frameless:
        params["frameless"] = "1"
    return f"{BASE_URL}/?{urllib.parse.urlencode(params)}" if params else BASE_URL


def start_stdlib_server() -> threading.Thread:
    from app.server import create_server

    srv = create_server(HOST, PORT)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return t


def launch_frameless_webview(url: str, quick: bool = False, start_hidden: bool = False) -> bool:
    try:
        import webview
    except ImportError:
        return False

    webview.settings["DRAG_REGION_DIRECT_TARGET_ONLY"] = True

    from app.server import load_config, enqueue_open_request, set_open_callback
    init_cfg = load_config()
    init_ui = init_cfg.get("ui_settings", {})
    init_sess = init_cfg.get("session_state", {})

    tray = None

    class WindowApi:
        def __init__(self) -> None:
            self._win = None
            self._maximized = False
            self._quick_active = bool(quick)
            self._size_locked = bool(init_ui.get("lockWindowSize", False))
            self._dragging = False
            self._resizing = False
            self._hidden_to_tray = bool(start_hidden)
            self._webview_suspended = False

        def bind(self, win) -> None:
            self._win = win

        def _hwnd(self) -> int:
            return get_own_hwnd(self._win)

        def _find_webview2_control(self):
            """安全定位 pywebview WinForms 内的 WebView2 控件（供托盘休眠降内存使用）。"""
            if os.name != "nt" or not self._win:
                return None
            try:
                native = getattr(self._win, "native", None)
                if native is None:
                    return None
                stack = [native]
                visited = 0
                while stack and visited < 32:
                    cur = stack.pop()
                    visited += 1
                    if hasattr(cur, "CoreWebView2") and getattr(cur, "CoreWebView2", None) is not None:
                        return cur
                    ctrls = getattr(cur, "Controls", None)
                    if ctrls is not None:
                        try:
                            for child in ctrls:
                                stack.append(child)
                        except Exception:
                            pass
            except Exception:
                pass
            return None

        def _suspend_and_trim_bg(self) -> None:
            """隐藏进托盘 450ms 后自动释放工作集并挂起 WebView2 渲染器，将后台常驻内存再压低 40%~60%。"""
            if os.name != "nt":
                return

            def _worker() -> None:
                time.sleep(0.45)
                if not self._hidden_to_tray:
                    return
                try:
                    native = getattr(self._win, "native", None)
                    wv_ctrl = self._find_webview2_control()
                    if native is not None and wv_ctrl is not None:
                        try:
                            from System import Action  # type: ignore

                            def _do_suspend() -> None:
                                try:
                                    if not self._hidden_to_tray:
                                        return
                                    core = getattr(wv_ctrl, "CoreWebView2", None)
                                    if core is not None and hasattr(core, "TrySuspendAsync"):
                                        core.TrySuspendAsync()
                                        self._webview_suspended = True
                                except Exception:
                                    pass

                            if getattr(native, "InvokeRequired", False):
                                native.BeginInvoke(Action(_do_suspend))
                            else:
                                _do_suspend()
                        except Exception:
                            pass
                except Exception:
                    pass
                try:
                    gc.collect()
                    k32 = ctypes.windll.kernel32
                    k32.GetCurrentProcess.restype = ctypes.c_void_p
                    k32.SetProcessWorkingSetSize.argtypes = [ctypes.c_void_p, ctypes.c_size_t, ctypes.c_size_t]
                    k32.SetProcessWorkingSetSize.restype = wt.BOOL
                    k32.SetProcessWorkingSetSize(k32.GetCurrentProcess(), ctypes.c_size_t(-1), ctypes.c_size_t(-1))
                except Exception:
                    pass

            threading.Thread(target=_worker, name="DeskMD-MemTrim", daemon=True).start()

        def resume_webview(self) -> None:
            """唤醒窗口前瞬间恢复被休眠的 WebView2 渲染器（毫秒无白屏）。"""
            if os.name != "nt" or not self._webview_suspended:
                return
            self._webview_suspended = False
            try:
                native = getattr(self._win, "native", None)
                wv_ctrl = self._find_webview2_control()
                if native is not None and wv_ctrl is not None:
                    from System import Action  # type: ignore

                    def _do_resume() -> None:
                        try:
                            core = getattr(wv_ctrl, "CoreWebView2", None)
                            if core is not None and hasattr(core, "Resume"):
                                core.Resume()
                        except Exception:
                            pass

                    if getattr(native, "InvokeRequired", False):
                        native.Invoke(Action(_do_resume))
                    else:
                        _do_resume()
            except Exception:
                pass

        def minimize(self) -> None:
            if self._win:
                self._win.minimize()

        def hide_to_tray(self) -> None:
            """缩小并隐藏到系统托盘（自动休眠降内存，仍保持单实例毫秒热开与空格预览）。"""
            self._hidden_to_tray = True
            if self._win:
                try:
                    self._win.hide()
                except Exception:
                    self._win.minimize()
            self._suspend_and_trim_bg()

        def dismiss_quick(self) -> None:
            """极速小窗按 Esc/Space 立即收起，自动瘦身降内存并把焦点还给刚才的文件资源管理器。"""
            self._hidden_to_tray = True
            if self._win:
                try:
                    self._win.hide()
                except Exception:
                    self._win.minimize()
            if watcher is not None:
                watcher.restore_last_explorer()
            self._suspend_and_trim_bg()

        def set_quick_state(self, active: bool) -> None:
            self._quick_active = bool(active)

        def set_size_locked(self, locked: bool) -> bool:
            self._size_locked = bool(locked)
            return self._size_locked

        def start_drag(self) -> bool:
            """顶栏自由拖拽移动窗口（主窗与极速小窗全通用，120Hz 跟手不卡顿、绝不失效）。"""
            if os.name != "nt" or self._dragging or self._resizing:
                return False
            hwnd = self._hwnd()
            if not hwnd:
                return False

            def _move_loop() -> None:
                self._dragging = True
                try:
                    u = ctypes.windll.user32
                    u.GetWindowRect.argtypes = [wt.HWND, ctypes.POINTER(wt.RECT)]
                    u.GetCursorPos.argtypes = [ctypes.POINTER(wt.POINT)]
                    u.GetAsyncKeyState.argtypes = [ctypes.c_int]
                    u.GetAsyncKeyState.restype = ctypes.c_short
                    u.IsZoomed.argtypes = [wt.HWND]
                    u.ShowWindow.argtypes = [wt.HWND, ctypes.c_int]
                    u.SetWindowPos.argtypes = [wt.HWND, ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wt.UINT]

                    pt0 = wt.POINT()
                    rect = wt.RECT()
                    if not u.GetCursorPos(ctypes.byref(pt0)) or not u.GetWindowRect(hwnd, ctypes.byref(rect)):
                        return
                    sx, sy = pt0.x, pt0.y
                    l0, t0 = rect.left, rect.top
                    w0 = rect.right - rect.left
                    was_max = bool(u.IsZoomed(hwnd) or self._maximized)
                    moved = False
                    last = (l0, t0)

                    while u.GetAsyncKeyState(0x01) & 0x8000:
                        pt = wt.POINT()
                        u.GetCursorPos(ctypes.byref(pt))
                        dx = pt.x - sx
                        dy = pt.y - sy
                        if not moved and abs(dx) < 3 and abs(dy) < 3:
                            time.sleep(0.008)
                            continue
                        if not moved and was_max:
                            u.ShowWindow(hwnd, 9)  # SW_RESTORE
                            self._maximized = False
                            r2 = wt.RECT()
                            u.GetWindowRect(hwnd, ctypes.byref(r2))
                            rw = r2.right - r2.left
                            l0 = int(pt.x - rw * (sx / max(1, w0)))
                            t0 = max(0, pt.y - 20)
                            sx, sy = pt.x, pt.y
                            dx, dy = 0, 0
                        moved = True
                        nx, ny = l0 + dx, t0 + dy
                        if (nx, ny) != last:
                            u.SetWindowPos(hwnd, ctypes.c_void_p(0), nx, ny, 0, 0, 0x0001 | 0x0004 | 0x0010)
                            last = (nx, ny)
                        time.sleep(0.008)
                except Exception:
                    pass
                finally:
                    self._dragging = False

            threading.Thread(target=_move_loop, name="DeskMD-Drag", daemon=True).start()
            return True

        def start_resize(self, edge: str) -> bool:
            """无边框窗体 8 向（四边+四角）120Hz 丝滑实时缩放（精准本进程 HWND，永不转圈永不撞同名文件夹）。"""
            if self._size_locked or self._maximized or self._resizing:
                return False
            edge_l = str(edge or "").lower()
            if edge_l not in ("n", "s", "e", "w", "nw", "ne", "sw", "se"):
                return False
            if os.name != "nt":
                return False
            hwnd = self._hwnd()
            if not hwnd:
                return False

            def _drag_loop() -> None:
                self._resizing = True
                try:
                    u = ctypes.windll.user32
                    u.GetWindowRect.argtypes = [wt.HWND, ctypes.POINTER(wt.RECT)]
                    u.GetCursorPos.argtypes = [ctypes.POINTER(wt.POINT)]
                    u.GetAsyncKeyState.argtypes = [ctypes.c_int]
                    u.GetAsyncKeyState.restype = ctypes.c_short
                    u.SetWindowPos.argtypes = [wt.HWND, ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wt.UINT]

                    rect = wt.RECT()
                    pt0 = wt.POINT()
                    if not u.GetWindowRect(hwnd, ctypes.byref(rect)) or not u.GetCursorPos(ctypes.byref(pt0)):
                        return
                    l0, t0, r0, b0 = rect.left, rect.top, rect.right, rect.bottom
                    sx, sy = pt0.x, pt0.y
                    min_w, min_h = 620, 460
                    last = (l0, t0, r0 - l0, b0 - t0)

                    while not self._size_locked and (u.GetAsyncKeyState(0x01) & 0x8000):
                        pt = wt.POINT()
                        u.GetCursorPos(ctypes.byref(pt))
                        dx = pt.x - sx
                        dy = pt.y - sy
                        nl, nt, nr, nb = l0, t0, r0, b0
                        if "e" in edge_l:
                            nr = max(l0 + min_w, r0 + dx)
                        if "s" in edge_l:
                            nb = max(t0 + min_h, b0 + dy)
                        if "w" in edge_l:
                            nl = min(r0 - min_w, l0 + dx)
                        if "n" in edge_l:
                            nt = min(b0 - min_h, t0 + dy)
                        nw = nr - nl
                        nh = nb - nt
                        cur = (nl, nt, nw, nh)
                        if cur != last:
                            u.SetWindowPos(hwnd, ctypes.c_void_p(0), nl, nt, nw, nh, 0x0004 | 0x0010)
                            last = cur
                        time.sleep(0.008)
                except Exception:
                    pass
                finally:
                    self._resizing = False

            threading.Thread(target=_drag_loop, name="DeskMD-Resize", daemon=True).start()
            return True

        def resize_to(self, width: int, height: int) -> bool:
            """非 Windows 平台（macOS）兜底缩放。"""
            if self._size_locked or self._maximized or not self._win:
                return False
            try:
                self._win.resize(max(620, min(2560, int(width))), max(460, min(1600, int(height))))
                return True
            except Exception:
                return False

        def focus_window(self) -> None:
            bring_existing_window_to_front(self._hwnd())

        def toggle_maximize(self) -> bool:
            if not self._win:
                return False
            if self._maximized:
                self._win.restore()
                self._maximized = False
            else:
                self._win.maximize()
                self._maximized = True
            return self._maximized

        def resize_mode(self, mode: str) -> None:
            """极速阅读小窗 <-> 完整工作台丝滑切换：小窗精准定位在文件/鼠标旁边，完整窗居中恢复记忆宽高。"""
            self._quick_active = (mode == "quick")
            hwnd = self._hwnd()
            if not self._win:
                return
            try:
                if mode == "quick":
                    self._maximized = False
                    qx, qy = calc_near_cursor_pos(820, 660)
                    if os.name == "nt" and hwnd:
                        move_and_resize_hwnd(hwnd, qx, qy, 820, 660, topmost_flash=True)
                    else:
                        self._win.resize(820, 660)
                else:
                    cfg_s = load_config().get("session_state", {})
                    rw = max(620, min(2560, int(cfg_s.get("windowWidth") or 1380)))
                    rh = max(460, min(1600, int(cfg_s.get("windowHeight") or 880)))
                    _, _, wl, wt_y, wr, wb = _get_work_area_for_cursor()
                    fx = wl + max(0, (wr - wl - rw) // 2)
                    fy = wt_y + max(0, (wb - wt_y - rh) // 2)
                    if os.name == "nt" and hwnd:
                        move_and_resize_hwnd(hwnd, fx, fy, rw, rh, topmost_flash=False)
                    else:
                        self._win.resize(rw, rh)
            except Exception:
                pass

        def close(self) -> None:
            """按设置决定：隐藏到系统托盘（默认，保持毫秒级预览）或彻底退出程序。"""
            try:
                action = str(load_config().get("ui_settings", {}).get("closeAction", "tray")).lower()
            except Exception:
                action = "tray"
            if action == "tray" and os.name == "nt":
                self.hide_to_tray()
                return
            self.quit_app()

        def quit_app(self) -> None:
            if tray is not None:
                tray.stop()
            if self._win:
                try:
                    self._win.destroy()
                except Exception:
                    pass
            os._exit(0)

    watcher = None
    api = WindowApi()
    saved_w = max(620, min(2560, int(init_sess.get("windowWidth") or 1380)))
    saved_h = max(460, min(1600, int(init_sess.get("windowHeight") or 880)))
    if quick:
        w, h = 820, 660
        init_x, init_y = calc_near_cursor_pos(w, h)
    else:
        w, h = saved_w, saved_h
        _, _, wl, wt_y, wr, wb = _get_work_area_for_cursor()
        init_x = wl + max(0, (wr - wl - w) // 2)
        init_y = wt_y + max(0, (wb - wt_y - h) // 2)

    is_mac = (sys.platform == "darwin")
    win = webview.create_window(
        title="DeskMD",
        url=url,
        x=None if is_mac else init_x,
        y=None if is_mac else init_y,
        width=w,
        height=h,
        min_size=(620, 460),
        resizable=True,
        frameless=not is_mac,
        easy_drag=False,
        hidden=bool(start_hidden),
        js_api=api,
        background_color="#F2F0EA",
    )
    api.bind(win)

    # 线程安全唤醒回调：先恢复休眠的 WebView2，再走 WinForms UI 线程安全恢复窗体（零白屏）并定位到鼠标旁
    def _wake_and_position(mode: str) -> None:
        hwnd = api._hwnd()
        api._hidden_to_tray = False
        api.resume_webview()
        try:
            if win is not None:
                win.show()
                win.restore()
        except Exception:
            pass

        if mode == "quick":
            api.set_quick_state(True)
            qx, qy = calc_near_cursor_pos(820, 660)
            try:
                if win is not None:
                    win.move(qx, qy)
                    win.resize(820, 660)
            except Exception:
                pass
            move_and_resize_hwnd(hwnd, qx, qy, 820, 660, topmost_flash=True)
        else:
            api.set_quick_state(False)
            api.resize_mode("full")
        bring_existing_window_to_front(hwnd)

    def _on_open_cb(_fpath: str, mode: str) -> None:
        threading.Thread(target=_wake_and_position, args=(mode,), daemon=True).start()

    set_open_callback(_on_open_cb)

    # Windows 原生系统托盘图标（零第三方依赖，点击/双击唤醒完整工作台，右键可退出）
    if os.name == "nt":
        try:
            from app.win_tray import WinTrayIcon

            def _tray_open() -> None:
                enqueue_open_request("", "focus")
                _wake_and_position("focus")

            tray = WinTrayIcon(
                icon_path=ICON_ICO if ICON_ICO.exists() else None,
                on_open=_tray_open,
                on_quit=api.quit_app,
            )
            tray.start()
        except Exception:
            tray = None

    # 启动低内存 Windows 文件夹/桌面空格键直览钩子
    if os.name == "nt":
        try:
            from app.win_space_preview import SpacePreviewWatcher

            def _space_enabled() -> bool:
                try:
                    u = load_config().get("ui_settings", {})
                    return u.get("previewEngine", "deskmd") == "deskmd" and bool(u.get("enableSpacePreview", True))
                except Exception:
                    return False

            def _is_deskmd_quick_fg(fg_hwnd: int) -> bool:
                if not api._quick_active:
                    return False
                hwnd = api._hwnd()
                return bool(hwnd and int(fg_hwnd) == int(hwnd))

            def _on_space_open(fpath: str, _explorer_hwnd: int) -> None:
                enqueue_open_request(fpath, "quick")
                _wake_and_position("quick")

            watcher = SpacePreviewWatcher(
                is_enabled_cb=_space_enabled,
                on_open_file=_on_space_open,
                is_deskmd_quick_fg_cb=_is_deskmd_quick_fg,
                on_dismiss_quick=api.dismiss_quick,
            )
            watcher.start()
        except Exception:
            watcher = None

    def _on_loaded() -> None:
        hwnd = get_own_hwnd(win)
        if start_hidden:
            try:
                win.hide()
            except Exception:
                pass
            api._suspend_and_trim_bg()
            return
        if quick and hwnd:
            move_and_resize_hwnd(hwnd, init_x, init_y, 820, 660, topmost_flash=True)
        bring_existing_window_to_front(hwnd)

    try:
        win.events.loaded += _on_loaded
    except Exception:
        pass

    start_kwargs: dict = {"private_mode": False, "storage_path": str(PROFILE_DIR)}
    if os.name == "nt":
        start_kwargs["gui"] = "edgechromium"
        if ICON_ICO.exists():
            start_kwargs["icon"] = str(ICON_ICO)
    elif sys.platform == "darwin":
        start_kwargs["gui"] = "cocoa"
    webview.start(**start_kwargs)
    return True


def main() -> int:
    parser = argparse.ArgumentParser(description="DeskMD 独立桌面工作台启动器")
    parser.add_argument("--quick", help="以极速预览浮窗打开指定 Markdown/TXT 文件")
    parser.add_argument("--server-only", action="store_true", help="仅启动本地服务不拉起窗口")
    parser.add_argument("--minimized", action="store_true", help="开机静默启动并驻留系统托盘")
    parser.add_argument("--mcp", action="store_true", help="以纯标准库 MCP Server (stdio) 模式运行")
    # 必须使用 parse_known_args：macOS 双击 .app 会自动注入 -psn_0_xxx 参数，parse_args 会直接闪退！
    args, unknown = parser.parse_known_args()

    if args.mcp:
        from app.mcp_server import run_mcp_stdio
        return run_mcp_stdio()

    quick_file = args.quick
    if not quick_file and unknown:
        for tok in unknown:
            if tok.startswith("-"):
                continue
            try:
                p = Path(tok)
                if p.exists() and p.is_file() and p.suffix.lower() in {".md", ".markdown", ".mdown", ".txt"}:
                    quick_file = str(p.resolve())
                    break
            except Exception:
                pass

    if args.server_only:
        from app.server import create_server
        create_server(HOST, PORT).serve_forever()
        return 0

    # OS 级互斥锁：已有实例正在启动或运行时，绝不碰 config.json！直接把文件路径发给唯一主实例并退出
    if not acquire_single_instance_mutex():
        send_single_instance_open(quick_file)
        return 0

    if is_server_running():
        if send_single_instance_open(quick_file):
            return 0

    if quick_file and Path(quick_file).exists():
        from app.server import register_external_file
        register_external_file(quick_file)

    start_stdlib_server()
    for _ in range(30):
        if is_server_running():
            break
        time.sleep(0.06)

    use_frameless = (sys.platform != "darwin")
    frameless_url = build_url(quick_file, frameless=use_frameless)
    if launch_frameless_webview(frameless_url, quick=bool(quick_file), start_hidden=bool(args.minimized and not quick_file)):
        os._exit(0)

    fallback_url = build_url(quick_file, frameless=False)
    start_ts = time.time()
    proc = launch_browser_fallback(fallback_url, quick=bool(quick_file))
    if proc is not None:
        proc.wait()
        if time.time() - start_ts < 3.0:
            while True:
                time.sleep(60)
        os._exit(0)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
