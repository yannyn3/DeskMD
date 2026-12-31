"""自动生成 DeskMD V2.5 脱敏公开宣传截图（浅色 / 夜间模式 / 4标签设置 / 快捷键），零隐私泄露。"""
from __future__ import annotations

import subprocess
import sys
import threading
import time
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.server import create_server, load_config, save_config

PORT = 18429
BASE = f"http://127.0.0.1:{PORT}"
EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
DEMO_MD = str((ROOT / "examples" / "01_欢迎与功能演示.md").resolve())
OUT_DIR = Path(sys.argv[1]) if len(sys.argv) > 1 else (ROOT / "docs" / "images")
OUT_DIR.mkdir(parents=True, exist_ok=True)


def main() -> None:
    # 临时切换为脱敏示例工作区截公开宣传图，截完立刻无损还原老板本地配置！
    orig_cfg = load_config()
    demo_cfg = dict(orig_cfg)
    demo_cfg["use_public_defaults"] = True
    demo_cfg["custom_workspaces"] = []
    demo_cfg["recent_files"] = [DEMO_MD]
    demo_cfg["session_state"] = {
        **orig_cfg.get("session_state", {}),
        "lastWorkspacePath": str((ROOT / "examples").resolve()),
        "lastFilePath": DEMO_MD,
        "lastView": "split",
        "sidebarCollapsed": False,
        "tocCollapsed": False,
        "zenMode": False,
    }
    save_config(demo_cfg)

    srv = create_server("127.0.0.1", PORT)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    time.sleep(0.15)

    try:
        shots = [
            (f"{BASE}/?{urllib.parse.urlencode({'file': DEMO_MD, 'frameless': '1', 'theme': 'light', 'demo_spotlight': '1', 'demo_toolbox': '1', 'qa': '1'})}", OUT_DIR / "hero-light.png", "1440,900"),
            (f"{BASE}/?{urllib.parse.urlencode({'file': DEMO_MD, 'frameless': '1', 'theme': 'dark', 'demo_spotlight': '1', 'qa': '1'})}", OUT_DIR / "hero-dark.png", "1440,900"),
            (f"{BASE}/?{urllib.parse.urlencode({'file': DEMO_MD, 'frameless': '1', 'theme': 'sepia', 'demo_spotlight': '1', 'qa': '1'})}", OUT_DIR / "theme-sepia.png", "1440,900"),
            (f"{BASE}/?{urllib.parse.urlencode({'file': DEMO_MD, 'frameless': '1', 'theme': 'dracula', 'demo_spotlight': '1', 'qa': '1'})}", OUT_DIR / "theme-dracula.png", "1440,900"),
            (f"{BASE}/?{urllib.parse.urlencode({'file': DEMO_MD, 'frameless': '1', 'theme': 'mint', 'open_settings': '1', 'stab': 'appearance', 'qa': '1'})}", OUT_DIR / "settings-appearance.png", "1280,840"),
        ]
        import tempfile
        with tempfile.TemporaryDirectory() as edge_prof:
            for url, out_path, size in shots:
                cmd = [
                    EDGE,
                    "--headless=new",
                    "--disable-gpu",
                    "--no-sandbox",
                    "--no-proxy-server",
                    f"--user-data-dir={edge_prof}",
                    f"--window-size={size}",
                    "--virtual-time-budget=2500",
                    f"--screenshot={out_path}",
                    url,
                ]
                subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=25)
                assert out_path.exists() and out_path.stat().st_size > 15000
                print(f"CAPTURED: {out_path} ({out_path.stat().st_size} bytes)")
    finally:
        srv.shutdown()
        srv.server_close()
        save_config(orig_cfg)


if __name__ == "__main__":
    main()
