"""DeskMD V2.5 自动化红队验收测试 + 内存占用实测（零外部测试依赖）。"""
from __future__ import annotations

import ctypes
import json
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.server import create_server, load_config, register_external_file, save_config

PORT = 18429
BASE = f"http://127.0.0.1:{PORT}"


def current_rss_mb() -> float:
    if sys.platform == "win32":
        class PROCESS_MEMORY_COUNTERS(ctypes.Structure):
            _fields_ = [
                ("cb", ctypes.c_ulong),
                ("PageFaultCount", ctypes.c_ulong),
                ("PeakWorkingSetSize", ctypes.c_size_t),
                ("WorkingSetSize", ctypes.c_size_t),
                ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                ("PagefileUsage", ctypes.c_size_t),
                ("PeakPagefileUsage", ctypes.c_size_t),
            ]
        pmc = PROCESS_MEMORY_COUNTERS()
        pmc.cb = ctypes.sizeof(pmc)
        kernel32 = ctypes.windll.kernel32
        psapi = ctypes.windll.psapi
        kernel32.GetCurrentProcess.restype = ctypes.c_void_p
        psapi.GetProcessMemoryInfo.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_ulong]
        h = kernel32.GetCurrentProcess()
        if psapi.GetProcessMemoryInfo(h, ctypes.byref(pmc), pmc.cb):
            return round(pmc.WorkingSetSize / (1024 * 1024), 1)
    return 0.0


_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def http_req(method: str, path: str, body: dict | None = None) -> tuple[int, dict | str, dict]:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Content-Type": "application/json"} if body is not None else {}
    req = urllib.request.Request(f"{BASE}{path}", data=data, headers=headers, method=method)
    try:
        with _OPENER.open(req, timeout=8) as resp:
            raw = resp.read()
            ctype = resp.headers.get("Content-Type", "")
            if "application/json" in ctype:
                return resp.status, json.loads(raw.decode("utf-8")), dict(resp.headers)
            return resp.status, raw.decode("utf-8", errors="replace"), dict(resp.headers)
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", errors="replace"), dict(e.headers)


def run_all() -> None:
    srv = create_server("127.0.0.1", PORT)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    time.sleep(0.1)

    orig_cfg = load_config()
    try:
        code, payload, _ = http_req("GET", "/api/health")
        assert code == 200 and payload["status"] == "ok" and payload["version"] == "2.9.0"

        code, upd_st, _ = http_req("GET", "/api/update/status")
        assert code == 200 and upd_st.get("state") == "idle"

        code, mcp_info, _ = http_req("GET", "/api/mcp-info")
        assert code == 200 and "mcpServers" in str(mcp_info.get("config_json", "")) and len(mcp_info.get("tools", [])) >= 7
        assert "DeskMD MCP" in mcp_info.get("agent_install_prompt", "") and "--mcp" in mcp_info.get("agent_install_prompt", "")

        code, html, _ = http_req("GET", "/")
        assert code == 200 and "DeskMD" in html
        # 确认重型库已从首屏 HTML 移出改为懒加载
        assert "mermaid.min.js" not in html and "html2canvas.min.js" not in html, "重型库未完成懒加载"

        for asset in ("/static/styles.css", "/static/app.js", "/static/icon.png", "/static/icon.ico", "/static/vendor/marked.min.js"):
            sc, _, _ = http_req("GET", asset)
            assert sc == 200, f"静态资源缺失: {asset}"

        code, ws_data, _ = http_req("GET", "/api/workspaces")
        assert code == 200 and len(ws_data["workspaces"]) >= 1

        # 测试会话状态保存 & 读取（含工具抽屉展开状态）
        code, sres, _ = http_req("POST", "/api/session", {"lastView": "split", "splitRatio": 0.48, "toolboxExpanded": True})
        assert code == 200 and sres["ok"] is True

        # 测试 v2.8 新字体、沉浸写作、关闭进托盘与自定义切笔记快捷键持久化
        code, ures, _ = http_req("POST", "/api/settings", {
            "fontFamily": "kai",
            "applyFontToEditor": True,
            "enableSlashMenu": True,
            "enableSmartList": True,
            "quickOpenAsMini": True,
            "closeAction": "tray",
            "shortcuts": {"nextTab": "Ctrl+Tab", "prevTab": "Ctrl+Shift+Tab"},
        })
        assert code == 200 and ures["ui_settings"]["fontFamily"] == "kai" and ures["ui_settings"]["closeAction"] == "tray"
        assert ures["ui_settings"]["shortcuts"]["nextTab"] == "Ctrl+Tab"

        # 测试读写保存 + 粘图相对路径 + 侧栏添加/移除工作区与最近打开（不删磁盘原文件）
        with tempfile.TemporaryDirectory() as td:
            tmp_dir = Path(td)
            tmp_md = tmp_dir / "smoke.md"
            tmp_md.write_text("# 测试\n", encoding="utf-8")
            register_external_file(str(tmp_md))

            # 添加临时工作区 + 测试创建多层子文件夹（空文件夹也要在文件树中可见）+ 在子文件夹内新建文档 + 防越权逃逸
            code, wadd, _ = http_req("POST", "/api/workspaces", {"path": str(tmp_dir), "name": "临时测试区"})
            assert code == 200 and any(w["path"] == str(tmp_dir.resolve()) for w in wadd["workspaces"])

            code, fcr, _ = http_req("POST", "/api/folder/create", {"workspace_path": str(tmp_dir), "rel_path": "周报/2027"})
            assert code == 200 and fcr["ok"] is True and (tmp_dir / "周报" / "2027").is_dir()

            q_ws = urllib.parse.quote(str(tmp_dir))
            code, tdata, _ = http_req("GET", f"/api/tree?workspace_path={q_ws}")
            assert code == 200 and any(n["type"] == "dir" and n["name"] == "周报" for n in tdata["tree"]), "新建空子文件夹必须在文件树可见"

            # 防逃逸 403
            code, _, _ = http_req("POST", "/api/folder/create", {"workspace_path": str(tmp_dir), "rel_path": "../escape_dir"})
            assert code == 403

            # 在子文件夹内新建文档
            code, ncr, _ = http_req("POST", "/api/file/create", {"parent_dir": str(tmp_dir / "周报" / "2027"), "rel_path": "第一周"})
            assert code == 200 and (tmp_dir / "周报" / "2027" / "第一周.md").exists()

            code, wrm, _ = http_req("POST", "/api/workspaces/remove", {"path": str(tmp_dir)})
            assert code == 200 and not any(w["path"] == str(tmp_dir.resolve()) for w in wrm["workspaces"])
            assert tmp_dir.exists() and tmp_md.exists(), "移除侧栏工作区不应删除磁盘文件"

            # 读写与粘图
            register_external_file(str(tmp_md))
            q_md = urllib.parse.quote(str(tmp_md))
            code, fdata, _ = http_req("GET", f"/api/file?path={q_md}")
            assert code == 200 and "测试" in fdata["content"]

            code, _res, _ = http_req("POST", "/api/file", {"path": str(tmp_md), "content": "# 已更新\n"})
            assert code == 200 and tmp_md.read_text(encoding="utf-8") == "# 已更新\n"

            tiny_png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
            code, ures, _ = http_req("POST", "/api/upload-image", {"md_path": str(tmp_md), "filename": "a.png", "data_url": f"data:image/png;base64,{tiny_png}"})
            assert code == 200 and (Path(td) / ures["rel_path"]).exists()

            # 从最近打开移除，验证磁盘原文件仍完好
            code, rrm, _ = http_req("POST", "/api/recent/remove", {"path": str(tmp_md)})
            assert code == 200 and not any(r["path"] == str(tmp_md.resolve()) for r in rrm["recent_files"])
            assert tmp_md.exists(), "移除最近列表不应删除磁盘文件"

        # 防越权 403
        q_hosts = urllib.parse.quote(r"C:\Windows\System32\drivers\etc\hosts")
        code, _, _ = http_req("GET", f"/api/file?path={q_hosts}")
        assert code == 403

        print(f"ALL_V28_TESTS_PASSED | PYTHON_STDLIB_BACKEND_RSS_MB={current_rss_mb()}")
    finally:
        srv.shutdown()
        srv.server_close()
        save_config(orig_cfg)


if __name__ == "__main__":
    run_all()
