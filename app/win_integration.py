"""Windows / macOS 系统集成模块：右键菜单、默认打开指向(.md/.txt)、资源管理器预览、桌面与开始菜单图标。"""
from __future__ import annotations

import ctypes
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

if getattr(sys, "frozen", False):
    BUNDLE_ROOT = Path(getattr(sys, "_MEIPASS", Path(sys.executable).parent))
    APP_ROOT = Path(sys.executable).resolve().parent
else:
    APP_ROOT = Path(__file__).resolve().parent.parent
    BUNDLE_ROOT = APP_ROOT

ICON_ICO = BUNDLE_ROOT / "web" / "icon.ico"
LAUNCHER_PY = APP_ROOT / "app" / "launcher.py"
VBS_LAUNCHER = APP_ROOT / "双击启动_DeskMD桌面版.vbs"


def _find_deskmd_exe() -> Path | None:
    """优先使用已打包的原生 DeskMD.exe（自带专属图标，右键/任务栏不再出现 Python 图标，启动更快）。"""
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve()
    candidates = [
        APP_ROOT / "dist" / "DeskMD" / "DeskMD.exe",
        APP_ROOT / "DeskMD.exe",
    ]
    for c in candidates:
        if c.exists():
            return c
    return None
QUICKLOOK_CANDIDATES = [
    Path(r"D:\软件\工具\QuickLook\QuickLook.exe"),
    Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "QuickLook" / "QuickLook.exe",
    Path(r"C:\Program Files\QuickLook\QuickLook.exe"),
]


def _find_quicklook() -> Path | None:
    for p in QUICKLOOK_CANDIDATES:
        if p.exists():
            return p
    return None


def _pythonw_path() -> str:
    py = Path(sys.executable)
    pw = py.with_name("pythonw.exe")
    return str(pw if pw.exists() else py)


def _notify_shell() -> None:
    if os.name == "nt":
        try:
            ctypes.windll.shell32.SHChangeNotify(0x08000000, 0x0000, None, None)
        except Exception:
            pass


def _reg_exists(subkey: str) -> bool:
    if os.name != "nt":
        return False
    import winreg
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, subkey):
            return True
    except OSError:
        return False


def _reg_get(subkey: str, name: str = "") -> str | None:
    if os.name != "nt":
        return None
    import winreg
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, subkey) as k:
            val, _ = winreg.QueryValueEx(k, name)
            return str(val)
    except OSError:
        return None


def _reg_set(subkey: str, name: str, value: str) -> None:
    import winreg
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, subkey) as k:
        winreg.SetValueEx(k, name, 0, winreg.REG_SZ, value)


def _reg_delete_tree(subkey: str) -> None:
    import winreg
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, subkey, 0, winreg.KEY_ALL_ACCESS) as k:
            while True:
                try:
                    child = winreg.EnumKey(k, 0)
                    _reg_delete_tree(f"{subkey}\\{child}")
                except OSError:
                    break
        winreg.DeleteKey(winreg.HKEY_CURRENT_USER, subkey)
    except OSError:
        pass


def get_desktop_dir() -> Path:
    if os.name == "nt":
        try:
            import winreg
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders") as k:
                raw, _ = winreg.QueryValueEx(k, "Desktop")
                expanded = os.path.expandvars(str(raw))
                if Path(expanded).exists():
                    return Path(expanded)
        except OSError:
            pass
    return Path.home() / "Desktop"


def get_start_menu_programs_dir() -> Path:
    appdata = os.environ.get("APPDATA", "")
    if appdata:
        p = Path(appdata) / "Microsoft" / "Windows" / "Start Menu" / "Programs"
        if p.exists():
            return p
    return Path.home()


def get_autostart_status() -> bool:
    if os.name == "nt":
        val = _reg_get(r"Software\Microsoft\Windows\CurrentVersion\Run", "DeskMD")
        return bool(val and val.strip())
    if sys.platform == "darwin":
        plist = Path.home() / "Library" / "LaunchAgents" / "com.yannyn3.deskmd.plist"
        return plist.exists()
    return False


def set_autostart(enable: bool) -> dict[str, Any]:
    """设置开机静默自启（--minimized 直接进后台托盘，不弹窗打扰，随时毫秒级预览）。"""
    if os.name == "nt":
        import winreg
        run_key = r"Software\Microsoft\Windows\CurrentVersion\Run"
        if enable:
            exe = _find_deskmd_exe()
            if exe:
                cmd = f'"{exe}" --minimized'
            else:
                cmd = f'"{_pythonw_path()}" "{LAUNCHER_PY}" --minimized'
            _reg_set(run_key, "DeskMD", cmd)
            return {"ok": True, "enabled": True, "message": "已开启开机静默自启（开机直接驻留托盘，不弹窗打扰）", "status": get_integration_status()}
        else:
            try:
                with winreg.OpenKey(winreg.HKEY_CURRENT_USER, run_key, 0, winreg.KEY_ALL_ACCESS) as k:
                    winreg.DeleteValue(k, "DeskMD")
            except OSError:
                pass
            return {"ok": True, "enabled": False, "message": "已关闭开机自动启动", "status": get_integration_status()}

    if sys.platform == "darwin":
        plist = Path.home() / "Library" / "LaunchAgents" / "com.yannyn3.deskmd.plist"
        if enable:
            plist.parent.mkdir(parents=True, exist_ok=True)
            app_bin = "/Applications/DeskMD.app/Contents/MacOS/DeskMD"
            prog_args = (
                f"<string>{app_bin}</string><string>--minimized</string>"
                if Path(app_bin).exists()
                else f"<string>{sys.executable}</string><string>{LAUNCHER_PY}</string><string>--minimized</string>"
            )
            plist.write_text(
                f"""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.yannyn3.deskmd</string>
  <key>ProgramArguments</key><array>{prog_args}</array>
  <key>RunAtLoad</key><true/>
</dict>
</plist>
""",
                encoding="utf-8",
            )
            return {"ok": True, "enabled": True, "message": "已开启 macOS 登录自启", "status": get_integration_status()}
        else:
            if plist.exists():
                plist.unlink()
            return {"ok": True, "enabled": False, "message": "已关闭 macOS 登录自启", "status": get_integration_status()}

    return {"ok": False, "enabled": False, "message": "当前系统暂不支持自动配置开机自启"}


def get_mcp_config_info() -> dict[str, Any]:
    """生成当前机器开箱即用的 DeskMD MCP 配置 JSON（支持 Antigravity / Claude / Cursor / Codex）。"""
    exe = _find_deskmd_exe()
    if os.name == "nt" and exe:
        cmd = str(exe)
        args = ["--mcp"]
    elif sys.platform == "darwin" and Path("/Applications/DeskMD.app/Contents/MacOS/DeskMD").exists():
        cmd = "/Applications/DeskMD.app/Contents/MacOS/DeskMD"
        args = ["--mcp"]
    else:
        cmd = sys.executable
        args = [str((APP_ROOT / "app" / "mcp_server.py").resolve())]
    snippet = {
        "mcpServers": {
            "deskmd": {
                "command": cmd,
                "args": args,
            }
        }
    }
    snippet_json = json.dumps(snippet, ensure_ascii=False, indent=2)
    agent_install_prompt = (
        "请帮我安装并配置本地 DeskMD MCP Server（零依赖 stdio 协议），让我可以直接通过你读写和检索本地 Markdown 笔记，并在 DeskMD 窗口中唤起预览。\n\n"
        "【执行步骤】\n"
        "1. 自动识别你当前所处的客户端/环境（Antigravity、Claude Code、Claude Desktop、Cursor、Codex、Windsurf 或 Alma 等），找到对应的 MCP 配置文件。\n"
        "2. 将下面的 `deskmd` 配置安全合并进 `mcpServers`（保留我原有的其他 MCP 配置，不要覆盖删除）。\n"
        "3. 如果支持命令行或重载检测，帮我验证 `deskmd` 是否能正常启动并响应 `list_workspaces`；完成后简明汇报配置文件路径与状态。\n\n"
        "【DeskMD MCP 配置（可直接合并）】\n"
        "```json\n"
        f"{snippet_json}\n"
        "```\n\n"
        "【可用工具与安全边界】\n"
        "- 7 个内置工具：list_workspaces、list_files、search_notes、read_note、create_note、write_note、open_in_deskmd\n"
        "- 安全说明：仅允许读写 DeskMD 已挂载授权的工作区目录，禁止访问系统其他敏感路径。"
    )
    return {
        "command": cmd,
        "args": args,
        "config_json": snippet,
        "agent_install_prompt": agent_install_prompt,
        "security_note": "安全边界：仅允许访问 DeskMD 已挂载的工作区目录",
        "tools": [
            "list_workspaces",
            "list_files",
            "search_notes",
            "read_note",
            "create_note",
            "write_note",
            "open_in_deskmd",
        ],
    }


def get_integration_status() -> dict[str, Any]:
    if os.name != "nt":
        return {
            "platform": sys.platform,
            "is_windows": False,
            "autostart_enabled": get_autostart_status(),
            "context_menu_md": False,
            "context_menu_txt": False,
            "explorer_preview_md": False,
            "default_md_progid": False,
            "default_txt_progid": False,
            "desktop_shortcut": False,
            "start_menu_shortcut": False,
            "quicklook_installed": False,
        }

    desktop_lnk = get_desktop_dir() / "DeskMD.lnk"
    start_lnk = get_start_menu_programs_dir() / "DeskMD.lnk"
    return {
        "platform": "windows",
        "is_windows": True,
        "autostart_enabled": get_autostart_status(),
        "context_menu_md": _reg_exists(r"Software\Classes\SystemFileAssociations\.md\shell\DeskMDPreview"),
        "context_menu_txt": _reg_exists(r"Software\Classes\SystemFileAssociations\.txt\shell\DeskMDPreview"),
        "explorer_preview_md": (_reg_get(r"Software\Classes\.md", "PerceivedType") or "").lower() == "text",
        "default_md_progid": (_reg_get(r"Software\Classes\.md", "") or "") == "DeskMD.Document",
        "default_txt_progid": (_reg_get(r"Software\Classes\.txt", "") or "") == "DeskMD.Document",
        "desktop_shortcut": desktop_lnk.exists(),
        "start_menu_shortcut": start_lnk.exists(),
        "desktop_shortcut_path": str(desktop_lnk),
        "start_menu_shortcut_path": str(start_lnk),
        "quicklook_installed": _find_quicklook() is not None,
        "quicklook_path": str(_find_quicklook() or ""),
    }


def _ensure_progid() -> tuple[str, str]:
    """注册 DeskMD.Document ProgID，优先指向原生 DeskMD.exe 以展示专属图标并加速启动。"""
    exe = _find_deskmd_exe()
    if exe:
        cmd_quick = f'"{exe}" --quick "%1"'
        icon_val = f'"{exe}",0'
    else:
        pw = _pythonw_path()
        cmd_quick = f'"{pw}" "{LAUNCHER_PY}" --quick "%1"'
        icon_val = f'"{ICON_ICO}",0' if ICON_ICO.exists() else ""

    _reg_set(r"Software\Classes\DeskMD.Document", "", "DeskMD Markdown 文档")
    _reg_set(r"Software\Classes\DeskMD.Document", "FriendlyTypeName", "DeskMD Markdown 文档")
    if icon_val:
        _reg_set(r"Software\Classes\DeskMD.Document\DefaultIcon", "", icon_val)
    _reg_set(r"Software\Classes\DeskMD.Document\shell\open", "", "用 DeskMD 打开")
    _reg_set(r"Software\Classes\DeskMD.Document\shell\open\command", "", cmd_quick)
    return cmd_quick, icon_val


def register_context_menu(include_txt: bool = True) -> dict[str, Any]:
    if os.name != "nt":
        return {"ok": False, "message": "仅 Windows 支持右键注册，Mac 请使用 mac/ 目录脚本。"}
    cmd_quick, icon_val = _ensure_progid()

    exts = [".md", ".markdown", ".txt"] if include_txt else [".md", ".markdown"]
    for ext in exts:
        base = rf"Software\Classes\SystemFileAssociations\{ext}\shell\DeskMDPreview"
        _reg_set(base, "", "用 DeskMD 极速预览")
        if icon_val:
            _reg_set(base, "Icon", icon_val)
        _reg_set(rf"{base}\command", "", cmd_quick)
        _reg_set(rf"Software\Classes\{ext}\OpenWithProgids", "DeskMD.Document", "")

    _notify_shell()
    return {"ok": True, "message": "已注册右键「用 DeskMD 极速预览」（原生 DeskMD 图标，支持 .md / .txt）", "status": get_integration_status()}


def unregister_context_menu() -> dict[str, Any]:
    if os.name != "nt":
        return {"ok": False, "message": "仅 Windows 支持"}
    for ext in (".md", ".markdown", ".txt"):
        _reg_delete_tree(rf"Software\Classes\SystemFileAssociations\{ext}\shell\DeskMDPreview")
    _notify_shell()
    return {"ok": True, "message": "已移除右键「用 DeskMD 极速预览」", "status": get_integration_status()}


def enable_explorer_md_preview(enable: bool = True) -> dict[str, Any]:
    """开启/关闭 Windows 资源管理器右侧预览窗格对 .md 的直接文本预览（解决「没有预览。」）。"""
    if os.name != "nt":
        return {"ok": False, "message": "仅 Windows 支持"}
    import winreg
    if enable:
        _reg_set(r"Software\Classes\.md", "PerceivedType", "text")
        _reg_set(r"Software\Classes\.md", "Content Type", "text/plain")
        _reg_set(r"Software\Classes\.markdown", "PerceivedType", "text")
        _reg_set(r"Software\Classes\.markdown", "Content Type", "text/plain")
        msg = "已开启 Windows 文件夹右侧预览窗格对 .md 的直览支持（切换文件夹或按 F5 即可生效）"
    else:
        for ext in (".md", ".markdown"):
            try:
                with winreg.OpenKey(winreg.HKEY_CURRENT_USER, rf"Software\Classes\{ext}", 0, winreg.KEY_ALL_ACCESS) as k:
                    for val_name in ("PerceivedType", "Content Type"):
                        try:
                            winreg.DeleteValue(k, val_name)
                        except OSError:
                            pass
            except OSError:
                pass
        msg = "已关闭 .md 的资源管理器文本预览覆盖"
    _notify_shell()
    return {"ok": True, "message": msg, "status": get_integration_status()}


def set_default_file_association(ext: str, reset_to_system: bool = False) -> dict[str, Any]:
    """修改当前用户对 .md 或 .txt 的默认打开指向（DeskMD <-> 系统默认）。"""
    if os.name != "nt":
        return {"ok": False, "message": "仅 Windows 支持；Mac 请在访达中右键文件 -> 显示简介 -> 打开方式 -> 全部更改。"}
    ext = ext.lower().strip()
    if ext not in {".md", ".txt"}:
        return {"ok": False, "message": "仅支持 .md 或 .txt"}

    import winreg
    if reset_to_system:
        default_prog = "txtfile" if ext == ".txt" else ""
        if default_prog:
            _reg_set(rf"Software\Classes\{ext}", "", default_prog)
        else:
            try:
                with winreg.OpenKey(winreg.HKEY_CURRENT_USER, rf"Software\Classes\{ext}", 0, winreg.KEY_ALL_ACCESS) as k:
                    winreg.DeleteValue(k, "")
            except OSError:
                pass
        _notify_shell()
        return {"ok": True, "message": f"已恢复 {ext} 的默认打开指向", "status": get_integration_status()}

    _ensure_progid()
    _reg_set(rf"Software\Classes\{ext}", "", "DeskMD.Document")
    _reg_set(rf"Software\Classes\{ext}\OpenWithProgids", "DeskMD.Document", "")
    # 尝试清理旧的 UserChoice（若系统未加写保护则立即生效；若 Win10/11 锁定 UserChoice 则引导一步确认）
    uc_key = rf"Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\{ext}\UserChoice"
    userchoice_locked = False
    if _reg_exists(uc_key):
        try:
            _reg_delete_tree(uc_key)
        except OSError:
            pass
        if _reg_exists(uc_key):
            userchoice_locked = True
    _notify_shell()
    msg = (
        f"已注册 DeskMD 为 {ext} 默认程序。"
        + (f"（若 Windows 11 锁定了旧默认应用，点击下方「打开系统默认应用」选 DeskMD 确认一次即可）" if userchoice_locked else "（已立即生效！）")
    )
    return {
        "ok": True,
        "userchoice_locked": userchoice_locked,
        "message": msg,
        "status": get_integration_status(),
    }


def open_windows_default_apps() -> dict[str, Any]:
    if os.name == "nt":
        os.startfile("ms-settings:defaultapps")
        return {"ok": True}
    return {"ok": False}


def create_shortcuts() -> dict[str, Any]:
    """在桌面和开始菜单创建带专属图标的 DeskMD 快捷方式（优先直连原生 DeskMD.exe）。"""
    if os.name != "nt":
        return {"ok": False, "message": "仅 Windows 支持 .lnk；Mac 请运行 mac/制作_Mac桌面App.sh"}

    desktop_lnk = get_desktop_dir() / "DeskMD.lnk"
    start_lnk = get_start_menu_programs_dir() / "DeskMD.lnk"
    exe = _find_deskmd_exe()
    if exe:
        target_path = str(exe)
        args_str = ""
        work_dir = str(exe.parent)
        icon_arg = f"{exe},0"
    else:
        target_path = "wscript.exe"
        args_str = f'"{VBS_LAUNCHER}"'
        work_dir = str(APP_ROOT)
        icon_arg = f"{ICON_ICO},0" if ICON_ICO.exists() else ""

    ps = f"""
$ws = New-Object -ComObject WScript.Shell
foreach ($p in @("{desktop_lnk}", "{start_lnk}")) {{
  $s = $ws.CreateShortcut($p)
  $s.TargetPath = "{target_path}"
  $s.Arguments = '{args_str}'
  $s.WorkingDirectory = "{work_dir}"
  $s.Description = "DeskMD 小桌 Markdown 独立桌面工作台"
  if ("{icon_arg}" -ne "") {{ $s.IconLocation = "{icon_arg}" }}
  $s.Save()
}}
"""
    subprocess.run(["powershell", "-NoProfile", "-Command", ps], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    _notify_shell()
    return {
        "ok": True,
        "message": f"已创建原生图标快捷方式（{desktop_lnk} 与开始菜单）",
        "status": get_integration_status(),
    }


def launch_quicklook_if_installed() -> dict[str, Any]:
    ql = _find_quicklook()
    if os.name == "nt" and ql is not None:
        subprocess.Popen([str(ql)], cwd=str(ql.parent))
        return {"ok": True, "message": "已启动 QuickLook（在文件夹选中任意 .md/.txt 按空格键即可直览）"}
    return {"ok": False, "message": "未检测到 QuickLook"}
