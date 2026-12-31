"""DeskMD 轻量低内存 Windows 文件夹/桌面空格键直览模块（64位精确 ctypes 钩子 + 25ms 零子进程 COM 读取）。"""
from __future__ import annotations

import ctypes
import ctypes.wintypes as wt
import os
import subprocess
import threading
import time
from pathlib import Path
from typing import Callable

SUPPORTED_SPACE_EXTS = {".md", ".markdown", ".mdown", ".txt"}

WH_KEYBOARD_LL = 13
WM_KEYDOWN = 0x0100
WM_SYSKEYDOWN = 0x0104
VK_SPACE = 0x20
VK_ESCAPE = 0x1B
VK_CONTROL = 0x11
VK_MENU = 0x12
VK_LWIN = 0x5B
VK_RWIN = 0x5C


class KBDLLHOOKSTRUCT(ctypes.Structure):
    _fields_ = [
        ("vkCode", wt.DWORD),
        ("scanCode", wt.DWORD),
        ("flags", wt.DWORD),
        ("time", wt.DWORD),
        ("dwExtraInfo", ctypes.c_size_t),
    ]


class _GUITHREADINFO(ctypes.Structure):
    _fields_ = [
        ("cbSize", wt.DWORD),
        ("flags", wt.DWORD),
        ("hwndActive", wt.HWND),
        ("hwndFocus", wt.HWND),
        ("hwndCapture", wt.HWND),
        ("hwndMenuOwner", wt.HWND),
        ("hwndMoveSize", wt.HWND),
        ("hwndCaret", wt.HWND),
        ("rcCaret", wt.RECT),
    ]


def _setup_win32_types() -> None:
    if os.name != "nt":
        return
    u = ctypes.windll.user32
    u.GetForegroundWindow.restype = wt.HWND
    u.GetClassNameW.argtypes = [wt.HWND, wt.LPWSTR, ctypes.c_int]
    u.GetClassNameW.restype = ctypes.c_int
    u.GetWindowThreadProcessId.argtypes = [wt.HWND, ctypes.POINTER(wt.DWORD)]
    u.GetWindowThreadProcessId.restype = wt.DWORD
    u.GetGUIThreadInfo.argtypes = [wt.DWORD, ctypes.POINTER(_GUITHREADINFO)]
    u.GetGUIThreadInfo.restype = wt.BOOL
    u.GetAsyncKeyState.argtypes = [ctypes.c_int]
    u.GetAsyncKeyState.restype = ctypes.c_short
    u.IsWindow.argtypes = [wt.HWND]
    u.IsWindow.restype = wt.BOOL
    u.SetForegroundWindow.argtypes = [wt.HWND]
    u.SetForegroundWindow.restype = wt.BOOL


def _get_class_name(hwnd: int) -> str:
    if not hwnd:
        return ""
    buf = ctypes.create_unicode_buffer(128)
    ctypes.windll.user32.GetClassNameW(hwnd, buf, 128)
    return buf.value


def _explorer_kind(fg_hwnd: int) -> str | None:
    """识别当前前台是否为资源管理器文件夹('folder')或桌面('desktop')，并排除重命名/搜索输入框。"""
    cls = _get_class_name(fg_hwnd)
    if cls in ("CabinetWClass", "ExploreWClass"):
        kind = "folder"
    elif cls in ("Progman", "WorkerW"):
        kind = "desktop"
    else:
        return None

    user32 = ctypes.windll.user32
    tid = user32.GetWindowThreadProcessId(fg_hwnd, None)
    gti = _GUITHREADINFO()
    gti.cbSize = ctypes.sizeof(_GUITHREADINFO)
    if user32.GetGUIThreadInfo(tid, ctypes.byref(gti)) and gti.hwndFocus:
        fcls = _get_class_name(gti.hwndFocus)
        if any(k in fcls for k in ("Edit", "RichEdit", "Search", "ComboBox", "TextBox", "XamlEdit")):
            return None
    return kind


def _get_folder_selected_via_clr(fg_hwnd: int) -> str | None:
    """通过进程内已有 pythonnet (clr) 调 Shell.Application COM，~25ms 零子进程完美支持中文与 Win11 多标签。"""
    try:
        ctypes.windll.ole32.CoInitialize(None)
    except Exception:
        pass
    try:
        import clr  # noqa: F401
        import System
        from System.Reflection import BindingFlags as BF

        def getp(o, name: str):
            return o.GetType().InvokeMember(name, BF.GetProperty, None, o, None)

        def callm(o, name: str, args=None):
            arr = System.Array[System.Object](args) if args is not None else None
            return o.GetType().InvokeMember(name, BF.InvokeMethod, None, o, arr)

        sh = System.Activator.CreateInstance(System.Type.GetTypeFromProgID("Shell.Application"))
        wins = callm(sh, "Windows")
        cnt = int(getp(wins, "Count"))

        # 精确匹配当前活动资源管理器 HWND（遍历所有 Win11 标签页，找到选中唯一文件的那个）
        for i in range(cnt):
            try:
                w = callm(wins, "Item", [System.Int32(i)])
                if int(getp(w, "HWND")) != int(fg_hwnd):
                    continue
                doc = getp(w, "Document")
                sel = callm(doc, "SelectedItems")
                if int(getp(sel, "Count")) == 1:
                    item = callm(sel, "Item", [System.Int32(0)])
                    p = str(getp(item, "Path") or "").strip()
                    if p:
                        return p
            except Exception:
                continue
    except Exception:
        return None
    return None


def _get_selected_via_powershell(fg_hwnd: int, kind: str) -> str | None:
    """UTF-8 PowerShell 兜底：同时支持普通文件夹（Win11 多标签）与 Windows 桌面图标选中！"""
    if kind == "desktop":
        ps_script = r"""
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$shell = New-Object -ComObject Shell.Application
$wins = $shell.Windows()
try {
  $hwndOut = 0
  $desk = $wins.FindWindowSW(0, $null, 8, [ref]$hwndOut, 1)
  if ($desk -and $desk.Document) {
    $sel = $desk.Document.SelectedItems()
    if ($sel -and $sel.Count -eq 1) {
      Write-Output $sel.Item(0).Path
    }
  }
} catch {}
"""
    else:
        ps_script = f"""
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$target = [int64]{int(fg_hwnd)}
$shell = New-Object -ComObject Shell.Application
foreach ($w in $shell.Windows()) {{
  try {{
    if ([int64]$w.HWND -eq $target) {{
      $sel = $w.Document.SelectedItems()
      if ($sel -and $sel.Count -eq 1) {{
        Write-Output $sel.Item(0).Path
        break
      }}
    }}
  }} catch {{}}
}}
"""
    try:
        si = subprocess.STARTUPINFO()
        si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        si.wShowWindow = 0
        r = subprocess.run(
            ["powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command", ps_script],
            capture_output=True,
            encoding="utf-8",
            errors="replace",
            timeout=1.8,
            startupinfo=si,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        lines = [ln.strip() for ln in (r.stdout or "").splitlines() if ln.strip()]
        return lines[0] if lines else None
    except Exception:
        return None


def _get_explorer_selected_file(fg_hwnd: int, kind: str) -> str | None:
    raw = _get_folder_selected_via_clr(fg_hwnd) if kind == "folder" else None
    if not raw:
        raw = _get_selected_via_powershell(fg_hwnd, kind)
    if not raw:
        return None
    try:
        cand = Path(raw)
        if cand.exists() and cand.is_file() and cand.suffix.lower() in SUPPORTED_SPACE_EXTS:
            return str(cand.resolve())
    except Exception:
        pass
    return None


class SpacePreviewWatcher:
    """单线程 Win32 低级键盘钩子：文件夹/桌面选中 .md/.txt 按空格即用 DeskMD 极速小窗预览。"""

    def __init__(
        self,
        is_enabled_cb: Callable[[], bool],
        on_open_file: Callable[[str, int], None],
        is_deskmd_quick_fg_cb: Callable[[int], bool],
        on_dismiss_quick: Callable[[], None],
    ) -> None:
        self._is_enabled = is_enabled_cb
        self._on_open_file = on_open_file
        self._is_deskmd_quick_fg = is_deskmd_quick_fg_cb
        self._on_dismiss_quick = on_dismiss_quick
        self._thread: threading.Thread | None = None
        self._stop_evt = threading.Event()
        self._hook_id = None
        self._last_trigger = 0.0
        self._busy = False
        self._last_explorer_hwnd = 0

    def start(self) -> None:
        if os.name != "nt" or self._thread is not None:
            return
        _setup_win32_types()
        self._thread = threading.Thread(target=self._run_loop, name="DeskMD-SpaceHook", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop_evt.set()

    def restore_last_explorer(self) -> None:
        if os.name != "nt" or not self._last_explorer_hwnd:
            return
        try:
            user32 = ctypes.windll.user32
            if user32.IsWindow(self._last_explorer_hwnd):
                user32.SetForegroundWindow(self._last_explorer_hwnd)
        except Exception:
            pass

    def _dispatch_explorer_space(self, fg_hwnd: int, kind: str) -> None:
        try:
            fpath = _get_explorer_selected_file(fg_hwnd, kind)
            if fpath:
                self._last_explorer_hwnd = fg_hwnd
                self._on_open_file(fpath, fg_hwnd)
        finally:
            self._busy = False

    def _run_loop(self) -> None:
        user32 = ctypes.windll.user32

        HOOKPROC = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, ctypes.c_int, wt.WPARAM, wt.LPARAM)
        user32.SetWindowsHookExW.argtypes = [ctypes.c_int, HOOKPROC, ctypes.c_void_p, wt.DWORD]
        user32.SetWindowsHookExW.restype = ctypes.c_void_p
        user32.CallNextHookEx.argtypes = [ctypes.c_void_p, ctypes.c_int, wt.WPARAM, wt.LPARAM]
        user32.CallNextHookEx.restype = ctypes.c_ssize_t
        user32.UnhookWindowsHookEx.argtypes = [ctypes.c_void_p]
        user32.UnhookWindowsHookEx.restype = wt.BOOL

        def _proc(nCode: int, wParam: int, lParam: int) -> int:
            try:
                if nCode >= 0 and wParam in (WM_KEYDOWN, WM_SYSKEYDOWN) and self._is_enabled():
                    kb = ctypes.cast(lParam, ctypes.POINTER(KBDLLHOOKSTRUCT)).contents
                    vk = int(kb.vkCode)
                    if vk in (VK_SPACE, VK_ESCAPE):
                        if (
                            (user32.GetAsyncKeyState(VK_CONTROL) & 0x8000)
                            or (user32.GetAsyncKeyState(VK_MENU) & 0x8000)
                            or (user32.GetAsyncKeyState(VK_LWIN) & 0x8000)
                            or (user32.GetAsyncKeyState(VK_RWIN) & 0x8000)
                        ):
                            return user32.CallNextHookEx(self._hook_id, nCode, wParam, lParam)

                        fg = int(user32.GetForegroundWindow() or 0)
                        now = time.monotonic()

                        # 若 DeskMD 极速小窗正位于前台，按 Space 或 Esc 立即收起并还回焦点
                        if self._is_deskmd_quick_fg(fg):
                            if now - self._last_trigger > 0.22:
                                self._last_trigger = now
                                threading.Thread(target=self._on_dismiss_quick, daemon=True).start()
                                return 1

                        # 若前台是文件夹或桌面图标且按下 Space，检测是否选中了 .md/.txt
                        if vk == VK_SPACE and not self._busy and (now - self._last_trigger > 0.3):
                            kind = _explorer_kind(fg)
                            if kind:
                                self._last_trigger = now
                                self._busy = True
                                threading.Thread(
                                    target=self._dispatch_explorer_space,
                                    args=(fg, kind),
                                    daemon=True,
                                ).start()
            except Exception:
                pass
            return user32.CallNextHookEx(self._hook_id, nCode, wParam, lParam)

        cb = HOOKPROC(_proc)
        self._hook_id = user32.SetWindowsHookExW(WH_KEYBOARD_LL, cb, None, 0)
        if not self._hook_id:
            return

        msg = wt.MSG()
        while not self._stop_evt.is_set():
            res = user32.GetMessageW(ctypes.byref(msg), None, 0, 0)
            if res <= 0:
                break
            user32.TranslateMessage(ctypes.byref(msg))
            user32.DispatchMessageW(ctypes.byref(msg))

        user32.UnhookWindowsHookEx(self._hook_id)
        self._hook_id = None
