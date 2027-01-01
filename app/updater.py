"""DeskMD 零依赖自动检查更新与自动下载安装引擎（纯 Python 标准库，支持 Windows 热替换与 macOS .dmg 自动挂载）。"""
from __future__ import annotations

import json
import os
import re
import ssl
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import zipfile
from pathlib import Path
from typing import Any

APP_VERSION = "2.9.0"
GITHUB_REPO = "yannyn3/DeskMD"
LATEST_RELEASE_API = f"https://api.github.com/repos/{GITHUB_REPO}/releases/latest"
RELEASES_PAGE_URL = f"https://github.com/{GITHUB_REPO}/releases/latest"

_STATE_LOCK = threading.RLock()
_UPDATE_STATE: dict[str, Any] = {
    "state": "idle",  # idle | downloading | extracting | ready_to_restart | downloaded | error
    "percent": 0,
    "message": "",
    "file_path": "",
    "latest_version": "",
    "error": "",
}


def get_update_status() -> dict[str, Any]:
    with _STATE_LOCK:
        return dict(_UPDATE_STATE)


def _set_state(**kwargs: Any) -> None:
    with _STATE_LOCK:
        _UPDATE_STATE.update(kwargs)


def parse_version(v: str) -> tuple[int, ...]:
    nums = [int(x) for x in re.findall(r"\d+", str(v or ""))]
    return tuple(nums) if nums else (0,)


def is_newer_version(latest: str, current: str = APP_VERSION) -> bool:
    lv = list(parse_version(latest))
    cv = list(parse_version(current))
    n = max(len(lv), len(cv))
    lv += [0] * (n - len(lv))
    cv += [0] * (n - len(cv))
    return tuple(lv) > tuple(cv)


def _open_url(url: str, timeout: float = 12.0):
    headers = {
        "User-Agent": f"DeskMD/{APP_VERSION}",
        "Accept": "application/vnd.github+json",
    }
    req = urllib.request.Request(url, headers=headers)
    ctx = ssl.create_default_context()
    try:
        return urllib.request.urlopen(req, timeout=timeout, context=ctx)
    except Exception:
        # 某些代理或系统证书异常时尝试无代理直连兜底
        opener = urllib.request.build_opener(
            urllib.request.ProxyHandler({}),
            urllib.request.HTTPSHandler(context=ctx),
        )
        return opener.open(req, timeout=timeout)


def _pick_platform_asset(assets: list[dict[str, Any]]) -> dict[str, Any] | None:
    if sys.platform == "darwin":
        for a in assets:
            name = str(a.get("name", "")).lower()
            if name.endswith(".dmg"):
                return a
        for a in assets:
            name = str(a.get("name", "")).lower()
            if "mac" in name and name.endswith(".zip"):
                return a
    elif os.name == "nt":
        for a in assets:
            name = str(a.get("name", "")).lower()
            if "windows" in name and name.endswith(".zip"):
                return a
        for a in assets:
            name = str(a.get("name", "")).lower()
            if name.endswith(".zip"):
                return a
    return assets[0] if assets else None


def check_for_updates(current_version: str = APP_VERSION) -> dict[str, Any]:
    data = None
    last_err: Exception | None = None
    if sys.platform == "darwin":
        try:
            res = subprocess.run(
                ["/usr/bin/curl", "-fsSL", "--max-time", "12", "-H", f"User-Agent: DeskMD/{APP_VERSION}", "-H", "Accept: application/vnd.github+json", LATEST_RELEASE_API],
                capture_output=True,
                text=True,
                timeout=15,
            )
            if res.returncode == 0 and res.stdout.strip():
                data = json.loads(res.stdout)
        except Exception as exc:
            last_err = exc
    if data is None:
        try:
            with _open_url(LATEST_RELEASE_API, timeout=10.0) as resp:
                data = json.loads(resp.read().decode("utf-8", errors="replace"))
        except Exception as exc:
            last_err = exc
    if data is None:
        return {
            "ok": False,
            "current_version": current_version,
            "latest_version": current_version,
            "has_update": False,
            "release_url": RELEASES_PAGE_URL,
            "message": f"检查更新失败（请确认网络连接）：{last_err}",
        }

    tag = str(data.get("tag_name") or "").strip()
    latest_ver = tag.lstrip("vV") or current_version
    assets = data.get("assets") or []
    picked = _pick_platform_asset(assets)
    has_upd = is_newer_version(latest_ver, current_version)
    return {
        "ok": True,
        "current_version": current_version,
        "latest_version": latest_ver,
        "tag_name": tag,
        "has_update": has_upd,
        "release_url": str(data.get("html_url") or RELEASES_PAGE_URL),
        "release_notes": str(data.get("body") or "")[:1200],
        "published_at": str(data.get("published_at") or ""),
        "asset_name": str((picked or {}).get("name") or ""),
        "download_url": str((picked or {}).get("browser_download_url") or ""),
        "asset_size": int((picked or {}).get("size") or 0),
        "message": f"发现新版本 v{latest_ver}" if has_upd else f"当前已是最新版本 (v{current_version})",
    }


def _get_downloads_dir() -> Path:
    d = Path.home() / "Downloads"
    try:
        d.mkdir(parents=True, exist_ok=True)
        return d
    except Exception:
        return Path.home()


def _apply_windows_zip_update(zip_path: Path, data_dir: Path, app_root: Path) -> None:
    staging = data_dir / "update_staging"
    if staging.exists():
        import shutil
        shutil.rmtree(staging, ignore_errors=True)
    staging.mkdir(parents=True, exist_ok=True)

    _set_state(state="extracting", percent=92, message="正在解压新版安装包...")
    with zipfile.ZipFile(zip_path, "r") as zf:
        zf.extractall(staging)

    # 找到包含 DeskMD.exe 的根目录
    src_root = staging
    if not (src_root / "DeskMD.exe").exists():
        for sub in staging.iterdir():
            if sub.is_dir() and (sub / "DeskMD.exe").exists():
                src_root = sub
                break

    if not (src_root / "DeskMD.exe").exists():
        raise RuntimeError("安装包内未找到 DeskMD.exe，已取消覆盖")

    bat_path = data_dir / "apply_update.bat"
    pid = os.getpid()
    exe_path = app_root / "DeskMD.exe"
    # CRLF + GBK 兼容中文路径，/XD data 严格保护用户 config.json 与 WebView2 缓存不被覆盖！
    bat_content = (
        "@echo off\r\n"
        "timeout /t 2 /nobreak >nul\r\n"
        f"taskkill /PID {pid} /F >nul 2>&1\r\n"
        "timeout /t 1 /nobreak >nul\r\n"
        f'robocopy "{src_root}" "{app_root}" /E /XD data /R:3 /W:1 >nul\r\n'
        f'start "" "{exe_path}"\r\n'
        f'rmdir /S /Q "{staging}" >nul 2>&1\r\n'
        'del "%~f0" >nul 2>&1\r\n'
    )
    bat_path.write_bytes(bat_content.encode("gbk", errors="replace"))

    _set_state(
        state="ready_to_restart",
        percent=100,
        file_path=str(zip_path),
        message="新版已就绪，正在自动更新并重启 DeskMD（你的配置与笔记完好无损）...",
    )

    creationflags = 0x08000000 | 0x00000008  # CREATE_NO_WINDOW | DETACHED_PROCESS
    subprocess.Popen(["cmd.exe", "/c", str(bat_path)], creationflags=creationflags)

    def _exit_soon() -> None:
        time.sleep(0.55)
        os._exit(0)

    threading.Thread(target=_exit_soon, daemon=True).start()


def start_update_install(
    download_url: str,
    asset_name: str,
    latest_version: str,
    data_dir: Path,
    app_root: Path,
) -> dict[str, Any]:
    with _STATE_LOCK:
        if _UPDATE_STATE.get("state") in ("downloading", "extracting"):
            return {"ok": True, "status": dict(_UPDATE_STATE)}

    if not download_url:
        # 自动先查一次最新版补全下载链接
        chk = check_for_updates()
        if not chk.get("ok") or not chk.get("download_url"):
            return {"ok": False, "message": chk.get("message") or "未找到适配当前系统的安装包"}
        download_url = chk["download_url"]
        asset_name = chk["asset_name"] or f"DeskMD-v{chk['latest_version']}.zip"
        latest_version = chk["latest_version"]

    safe_name = Path(asset_name or f"DeskMD-v{latest_version}").name
    _set_state(
        state="downloading",
        percent=1,
        message=f"正在下载 DeskMD v{latest_version}...",
        file_path="",
        latest_version=latest_version,
        error="",
    )

    def _worker() -> None:
        try:
            dl_dir = _get_downloads_dir()
            dest = dl_dir / safe_name
            tmp_dest = dl_dir / f"{safe_name}.downloading"
            with _open_url(download_url, timeout=30.0) as resp:
                total = int(resp.headers.get("Content-Length") or 0)
                downloaded = 0
                with open(tmp_dest, "wb") as f:
                    while True:
                        chunk = resp.read(65536)
                        if not chunk:
                            break
                        f.write(chunk)
                        downloaded += len(chunk)
                        if total > 0:
                            pct = min(89, max(1, int(downloaded * 89 / total)))
                            _set_state(percent=pct, message=f"正在下载 v{latest_version} ({pct}%)...")
            if dest.exists():
                try:
                    dest.unlink()
                except OSError:
                    pass
            tmp_dest.replace(dest)

            if os.name == "nt" and getattr(sys, "frozen", False) and dest.suffix.lower() == ".zip":
                _apply_windows_zip_update(dest, data_dir, app_root)
                return

            if sys.platform == "darwin":
                try:
                    subprocess.run(["xattr", "-d", "com.apple.quarantine", str(dest)], stderr=subprocess.DEVNULL)
                except Exception:
                    pass
                try:
                    subprocess.Popen(["open", str(dest)])
                except Exception:
                    pass
                _set_state(
                    state="downloaded",
                    percent=100,
                    file_path=str(dest),
                    message=f"已下载并自动打开 {safe_name}，拖入「应用程序」即完成升级！",
                )
                return

            if os.name == "nt":
                try:
                    subprocess.Popen(["explorer", "/select,", str(dest)])
                except Exception:
                    pass
            _set_state(
                state="downloaded",
                percent=100,
                file_path=str(dest),
                message=f"新版已下载至：{dest}",
            )
        except Exception as exc:
            _set_state(
                state="error",
                percent=0,
                error=str(exc),
                message=f"自动更新下载失败：{exc}",
            )

    threading.Thread(target=_worker, name="DeskMD-Updater", daemon=True).start()
    return {"ok": True, "status": get_update_status()}
