"""DeskMD 极速低内存独立桌面启动器（OS 级单实例互斥防卡死 + 零死锁置顶 + pywebview 无边框窗口）。"""
from __future__ import annotations

import argparse
import ctypes
import json
import os
import socket
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
from pathlib import Path

if getattr(sys, "frozen", False):
    BUNDLE_ROOT = Path(getattr(sys, "_MEIPASS", Path(sys.executable).parent))
    APP_ROOT = Path(sys.executable).resolve().parent
else:
    APP_ROOT = Path(__file__).resolve().parent.parent
    BUNDLE_ROOT = APP_ROOT
    if str(APP_ROOT) not in sys.path:
        sys.path.insert(0, str(APP_ROOT))

HOST = "127.0.0.1"
PORT = 18421
BASE_URL = f"http://{HOST}:{PORT}"
PROFILE_DIR = APP_ROOT / "data" / "desktop_window_profile"
ICON_ICO = BUNDLE_ROOT / "web" / "icon.ico"
(APP_ROOT / "data").mkdir(parents=True, exist_ok=True)

_MUTEX_HANDLE = None


def acquire_single_instance_mutex() -> bool:
    """Windows OS 级单实例互斥锁：彻底防止快速双击多个 .md 弹出多窗口导致 WebView2 卡死。"""
    global _MUTEX_HANDLE
    if os.name != "nt":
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


def bring_existing_window_to_front() -> None:
    """纯线程安全 Win32 API 唤醒并置顶现有 DeskMD 窗口（不跨线程碰 WinForms，彻底杜绝卡死）。"""
    if os.name != "nt":
        return
    try:
        user32 = ctypes.windll.user32
        hwnd = user32.FindWindowW(None, "DeskMD")
        if hwnd:
            SW_RESTORE = 9
            if user32.IsIconic(hwnd):
                user32.ShowWindow(hwnd, SW_RESTORE)
            else:
                user32.ShowWindow(hwnd, 5)  # SW_SHOW
            user32.SetForegroundWindow(hwnd)
    except Exception:
        pass


def is_server_running() -> bool:
    try:
        with socket.create_connection((HOST, PORT), timeout=0.3):
            return True
    except OSError:
        return False


def send_single_instance_open(quick_file: str | None) -> bool:
    """向已运行的 DeskMD 实例发送打开请求（最多等待主实例就绪 4 秒），发完直接退出。"""
    for _ in range(40):
        if is_server_running():
            break
        time.sleep(0.1)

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
        with urllib.request.urlopen(req, timeout=2.0) as r:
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
        size = "980,820" if quick else "1440,900"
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


def launch_frameless_webview(url: str, quick: bool = False) -> bool:
    try:
        import webview
    except ImportError:
        return False

    webview.settings["DRAG_REGION_DIRECT_TARGET_ONLY"] = True

    class WindowApi:
        def __init__(self) -> None:
            self._win = None
            self._maximized = False

        def bind(self, win) -> None:
            self._win = win

        def minimize(self) -> None:
            if self._win:
                self._win.minimize()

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

        def close(self) -> None:
            if self._win:
                self._win.destroy()

    api = WindowApi()
    w, h = (980, 820) if quick else (1440, 900)
    win = webview.create_window(
        title="DeskMD",
        url=url,
        width=w,
        height=h,
        min_size=(820, 560),
        resizable=True,
        frameless=True,
        easy_drag=False,
        js_api=api,
        background_color="#F7F6F2",
    )
    api.bind(win)

    # 线程安全唤醒回调：仅通过 Win32 API 置顶，绝不跨线程调用 WinForms/evaluate_js，杜绝死锁卡死！
    from app.server import set_open_callback
    set_open_callback(lambda _fpath, _mode: bring_existing_window_to_front())

    start_kwargs: dict = {"private_mode": False, "storage_path": str(PROFILE_DIR)}
    if os.name == "nt":
        start_kwargs["gui"] = "edgechromium"
        if ICON_ICO.exists():
            start_kwargs["icon"] = str(ICON_ICO)
    webview.start(**start_kwargs)
    return True


def main() -> int:
    parser = argparse.ArgumentParser(description="DeskMD 独立桌面工作台启动器")
    parser.add_argument("--quick", help="以极速预览浮窗打开指定 Markdown/TXT 文件")
    parser.add_argument("--server-only", action="store_true", help="仅启动本地服务不拉起窗口")
    args = parser.parse_args()

    quick_file = args.quick
    if quick_file and Path(quick_file).exists():
        from app.server import register_external_file
        register_external_file(quick_file)

    if args.server_only:
        from app.server import create_server
        create_server(HOST, PORT).serve_forever()
        return 0

    # OS 级互斥锁：已有实例正在启动或运行时，直接通知已有唯一窗口打开文件并退出！
    if not acquire_single_instance_mutex():
        send_single_instance_open(quick_file)
        return 0

    if is_server_running():
        if send_single_instance_open(quick_file):
            return 0

    start_stdlib_server()
    for _ in range(30):
        if is_server_running():
            break
        time.sleep(0.06)

    frameless_url = build_url(quick_file, frameless=True)
    if launch_frameless_webview(frameless_url, quick=bool(quick_file)):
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
