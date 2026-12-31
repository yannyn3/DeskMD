"""DeskMD 极速低内存独立桌面启动器（纯标准库 HTTP 服务 + pywebview 无边框窗口）。"""
from __future__ import annotations

import argparse
import os
import socket
import subprocess
import sys
import threading
import time
import urllib.parse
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


def is_server_running() -> bool:
    try:
        with socket.create_connection((HOST, PORT), timeout=0.35):
            return True
    except OSError:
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


def send_single_instance_open(quick_file: str | None) -> bool:
    """若已有 DeskMD 实例在运行，直接发本地 1ms 通知瞬开该文件并置顶窗口，免去重复冷启动！"""
    import json
    import urllib.request

    payload = json.dumps({"file": str(Path(quick_file).resolve()) if quick_file else "", "mode": "quick" if quick_file else "full"}).encode("utf-8")
    req = urllib.request.Request(
        f"{BASE_URL}/api/open-request",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=1.2) as r:
            return r.status == 200
    except Exception:
        return False


def launch_frameless_webview(url: str, quick: bool = False) -> bool:
    try:
        import webview
    except ImportError:
        return False

    # 关键修复：只允许直接点击带 .pywebview-drag-region 的空白拖拽区触发窗口拖动，
    # 绝不拦截/吞掉顶栏上任何按钮的点击事件！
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

    # 注册单实例回调：收到右键/双击新文件请求时，立刻唤醒窗口并前置，JS 侧毫秒级切换预览
    from app.server import set_open_callback
    import json as _json

    def on_external_open(fpath: str, mode: str) -> None:
        try:
            win.restore()
            win.show()
            win.on_top = True
            time.sleep(0.08)
            win.on_top = False
        except Exception:
            pass
        try:
            js = f"window.__deskmdExternalOpen && window.__deskmdExternalOpen({_json.dumps(fpath)}, {_json.dumps(mode)});"
            win.evaluate_js(js)
        except Exception:
            pass

    set_open_callback(on_external_open)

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

    # 若已有实例运行：毫秒级通知现有窗口瞬开目标文件并置顶，不再重复拉起进程！
    if is_server_running():
        if send_single_instance_open(quick_file):
            return 0

    started_here = True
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
    if proc is not None and started_here:
        proc.wait()
        if time.time() - start_ts < 3.0:
            while True:
                time.sleep(60)
        os._exit(0)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
