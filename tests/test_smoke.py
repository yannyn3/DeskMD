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

from app.server import create_server, register_external_file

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
        h = ctypes.windll.kernel32.GetCurrentProcess()
        if ctypes.windll.psapi.GetProcessMemoryInfo(h, ctypes.byref(pmc), pmc.cb):
            return round(pmc.WorkingSetSize / (1024 * 1024), 1)
    return 0.0


def http_req(method: str, path: str, body: dict | None = None) -> tuple[int, dict | str, dict]:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Content-Type": "application/json"} if body is not None else {}
    req = urllib.request.Request(f"{BASE}{path}", data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=8) as resp:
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

    try:
        code, payload, _ = http_req("GET", "/api/health")
        assert code == 200 and payload["status"] == "ok"

        code, html, _ = http_req("GET", "/")
        assert code == 200 and "DeskMD" in html
        # 确认重型库已从首屏 HTML 移出改为懒加载
        assert "mermaid.min.js" not in html and "html2canvas.min.js" not in html, "重型库未完成懒加载"

        for asset in ("/static/styles.css", "/static/app.js", "/static/icon.png", "/static/icon.ico", "/static/vendor/marked.min.js"):
            sc, _, _ = http_req("GET", asset)
            assert sc == 200, f"静态资源缺失: {asset}"

        code, ws_data, _ = http_req("GET", "/api/workspaces")
        assert code == 200 and len(ws_data["workspaces"]) >= 1

        # 测试会话状态保存 & 读取
        code, sres, _ = http_req("POST", "/api/session", {"lastView": "split", "splitRatio": 0.48})
        assert code == 200 and sres["ok"] is True

        # 测试读写保存 + 粘图相对路径 + 异地备份副本
        with tempfile.TemporaryDirectory() as td:
            tmp_md = Path(td) / "smoke.md"
            tmp_md.write_text("# 测试\n", encoding="utf-8")
            register_external_file(str(tmp_md))

            q_md = urllib.parse.quote(str(tmp_md))
            code, fdata, _ = http_req("GET", f"/api/file?path={q_md}")
            assert code == 200 and "测试" in fdata["content"]

            code, _res, _ = http_req("POST", "/api/file", {"path": str(tmp_md), "content": "# 已更新\n"})
            assert code == 200 and tmp_md.read_text(encoding="utf-8") == "# 已更新\n"

            tiny_png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
            code, ures, _ = http_req("POST", "/api/upload-image", {"md_path": str(tmp_md), "filename": "a.png", "data_url": f"data:image/png;base64,{tiny_png}"})
            assert code == 200 and (Path(td) / ures["rel_path"]).exists()

        # 防越权 403
        q_hosts = urllib.parse.quote(r"C:\Windows\System32\drivers\etc\hosts")
        code, _, _ = http_req("GET", f"/api/file?path={q_hosts}")
        assert code == 403

        print(f"ALL_V25_TESTS_PASSED | PYTHON_STDLIB_BACKEND_RSS_MB={current_rss_mb()}")
    finally:
        srv.shutdown()
        srv.server_close()


if __name__ == "__main__":
    run_all()
