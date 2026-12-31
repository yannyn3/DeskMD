"""DeskMD 零第三方依赖 Windows 原生系统托盘模块（纯 ctypes Shell_NotifyIconW，内存占用 < 0.2 MB）。"""
from __future__ import annotations

import ctypes
import ctypes.wintypes as wt
import os
import threading
from pathlib import Path
from typing import Callable

WM_DESTROY = 0x0002
WM_COMMAND = 0x0111
WM_USER = 0x0400
WM_TRAYICON = WM_USER + 20
WM_LBUTTONUP = 0x0202
WM_LBUTTONDBLCLK = 0x0203
WM_RBUTTONUP = 0x0205

NIM_ADD = 0x00000000
NIM_MODIFY = 0x00000001
NIM_DELETE = 0x00000002

NIF_MESSAGE = 0x00000001
NIF_ICON = 0x00000002
NIF_TIP = 0x00000004

IMAGE_ICON = 1
LR_LOADFROMFILE = 0x00000010
LR_DEFAULTSIZE = 0x00000040

MF_STRING = 0x00000000
MF_SEPARATOR = 0x00000800
TPM_LEFTALIGN = 0x0000
TPM_BOTTOMALIGN = 0x0020
TPM_RIGHTBUTTON = 0x0002

ID_TRAY_OPEN = 1001
ID_TRAY_QUIT = 1002

WNDPROCTYPE = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM)


class WNDCLASSW(ctypes.Structure):
    _fields_ = [
        ("style", wt.UINT),
        ("lpfnWndProc", WNDPROCTYPE),
        ("cbClsExtra", ctypes.c_int),
        ("cbWndExtra", ctypes.c_int),
        ("hInstance", wt.HINSTANCE),
        ("hIcon", wt.HICON),
        ("hCursor", wt.HANDLE),
        ("hbrBackground", wt.HBRUSH),
        ("lpszMenuName", wt.LPCWSTR),
        ("lpszClassName", wt.LPCWSTR),
    ]


class NOTIFYICONDATAW(ctypes.Structure):
    _fields_ = [
        ("cbSize", wt.DWORD),
        ("hWnd", wt.HWND),
        ("uID", wt.UINT),
        ("uFlags", wt.UINT),
        ("uCallbackMessage", wt.UINT),
        ("hIcon", wt.HICON),
        ("szTip", wt.WCHAR * 128),
        ("dwState", wt.DWORD),
        ("dwStateMask", wt.DWORD),
        ("szInfo", wt.WCHAR * 256),
        ("uTimeoutOrVersion", wt.UINT),
        ("szInfoTitle", wt.WCHAR * 64),
        ("dwInfoFlags", wt.DWORD),
    ]


class WinTrayIcon:
    """轻量原生系统托盘：点击/双击唤醒 DeskMD，右键菜单支持「打开工作台 / 退出 DeskMD」。"""

    def __init__(self, icon_path: Path | None, on_open: Callable[[], None], on_quit: Callable[[], None]) -> None:
        self._icon_path = icon_path
        self._on_open = on_open
        self._on_quit = on_quit
        self._thread: threading.Thread | None = None
        self._hwnd: int = 0
        self._nid: NOTIFYICONDATAW | None = None

    def start(self) -> None:
        if os.name != "nt" or self._thread is not None:
            return
        self._thread = threading.Thread(target=self._run, name="DeskMD-Tray", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        if os.name != "nt" or not self._hwnd:
            return
        try:
            if self._nid is not None:
                ctypes.windll.shell32.Shell_NotifyIconW(NIM_DELETE, ctypes.byref(self._nid))
            ctypes.windll.user32.PostMessageW(self._hwnd, WM_DESTROY, 0, 0)
        except Exception:
            pass

    def _run(self) -> None:
        u = ctypes.windll.user32
        k = ctypes.windll.kernel32
        s = ctypes.windll.shell32

        k.GetModuleHandleW.argtypes = [wt.LPCWSTR]
        k.GetModuleHandleW.restype = wt.HMODULE
        u.DefWindowProcW.argtypes = [wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM]
        u.DefWindowProcW.restype = ctypes.c_ssize_t
        u.RegisterClassW.argtypes = [ctypes.POINTER(WNDCLASSW)]
        u.RegisterClassW.restype = wt.ATOM
        u.CreateWindowExW.argtypes = [
            wt.DWORD, wt.LPCWSTR, wt.LPCWSTR, wt.DWORD,
            ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
            wt.HWND, wt.HMENU, wt.HINSTANCE, wt.LPVOID,
        ]
        u.CreateWindowExW.restype = wt.HWND
        u.LoadImageW.argtypes = [wt.HINSTANCE, wt.LPCWSTR, wt.UINT, ctypes.c_int, ctypes.c_int, wt.UINT]
        u.LoadImageW.restype = wt.HANDLE
        u.LoadIconW.argtypes = [wt.HINSTANCE, ctypes.c_void_p]
        u.LoadIconW.restype = wt.HICON
        u.CreatePopupMenu.restype = wt.HMENU
        u.AppendMenuW.argtypes = [wt.HMENU, wt.UINT, ctypes.c_size_t, wt.LPCWSTR]
        u.TrackPopupMenu.argtypes = [wt.HMENU, wt.UINT, ctypes.c_int, ctypes.c_int, ctypes.c_int, wt.HWND, ctypes.c_void_p]
        u.DestroyMenu.argtypes = [wt.HMENU]
        u.SetForegroundWindow.argtypes = [wt.HWND]
        u.GetCursorPos.argtypes = [ctypes.POINTER(wt.POINT)]
        s.Shell_NotifyIconW.argtypes = [wt.DWORD, ctypes.POINTER(NOTIFYICONDATAW)]
        s.Shell_NotifyIconW.restype = wt.BOOL

        def _show_menu(hwnd: int) -> None:
            menu = u.CreatePopupMenu()
            if not menu:
                return
            try:
                u.AppendMenuW(menu, MF_STRING, ID_TRAY_OPEN, "打开 DeskMD 工作台")
                u.AppendMenuW(menu, MF_SEPARATOR, 0, None)
                u.AppendMenuW(menu, MF_STRING, ID_TRAY_QUIT, "退出 DeskMD")
                pt = wt.POINT()
                u.GetCursorPos(ctypes.byref(pt))
                u.SetForegroundWindow(hwnd)
                u.TrackPopupMenu(menu, TPM_LEFTALIGN | TPM_BOTTOMALIGN | TPM_RIGHTBUTTON, pt.x, pt.y, 0, hwnd, None)
            finally:
                u.DestroyMenu(menu)

        def _wnd_proc(hwnd: int, msg: int, wparam: int, lparam: int) -> int:
            if msg == WM_TRAYICON:
                ev = int(lparam) & 0xFFFF
                if ev in (WM_LBUTTONUP, WM_LBUTTONDBLCLK):
                    threading.Thread(target=self._on_open, daemon=True).start()
                elif ev == WM_RBUTTONUP:
                    _show_menu(hwnd)
                return 0
            if msg == WM_COMMAND:
                cmd = int(wparam) & 0xFFFF
                if cmd == ID_TRAY_OPEN:
                    threading.Thread(target=self._on_open, daemon=True).start()
                elif cmd == ID_TRAY_QUIT:
                    self.stop()
                    threading.Thread(target=self._on_quit, daemon=True).start()
                return 0
            if msg == WM_DESTROY:
                if self._nid is not None:
                    try:
                        s.Shell_NotifyIconW(NIM_DELETE, ctypes.byref(self._nid))
                    except Exception:
                        pass
                u.PostQuitMessage(0)
                return 0
            return u.DefWindowProcW(hwnd, msg, wparam, lparam)

        cb = WNDPROCTYPE(_wnd_proc)
        hinst = k.GetModuleHandleW(None)
        cls_name = f"DeskMDTrayClass_{os.getpid()}"
        wc = WNDCLASSW()
        wc.lpfnWndProc = cb
        wc.hInstance = hinst
        wc.lpszClassName = cls_name
        u.RegisterClassW(ctypes.byref(wc))

        hwnd = u.CreateWindowExW(0, cls_name, "DeskMDTray", 0, 0, 0, 0, 0, None, None, hinst, None)
        if not hwnd:
            return
        self._hwnd = int(hwnd)

        hicon = None
        if self._icon_path and self._icon_path.exists():
            hicon = u.LoadImageW(None, str(self._icon_path), IMAGE_ICON, 16, 16, LR_LOADFROMFILE | LR_DEFAULTSIZE)
        if not hicon:
            hicon = u.LoadIconW(None, ctypes.c_void_p(32512))  # IDI_APPLICATION

        nid = NOTIFYICONDATAW()
        nid.cbSize = ctypes.sizeof(NOTIFYICONDATAW)
        nid.hWnd = hwnd
        nid.uID = 1
        nid.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP
        nid.uCallbackMessage = WM_TRAYICON
        nid.hIcon = hicon
        nid.szTip = "DeskMD · 点击打开工作台（右键退出）"
        self._nid = nid
        s.Shell_NotifyIconW(NIM_ADD, ctypes.byref(nid))

        msg = wt.MSG()
        while u.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
            u.TranslateMessage(ctypes.byref(msg))
            u.DispatchMessageW(ctypes.byref(msg))
