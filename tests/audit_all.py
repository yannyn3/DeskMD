"""全量静态 + 运行时健康审计脚本：检查所有 DOM ID、按钮绑定、JS 语法与 pywebview 配置。"""
from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"


def main() -> None:
    html = (WEB / "index.html").read_text(encoding="utf-8")
    js = (WEB / "app.js").read_text(encoding="utf-8")
    css = (WEB / "styles.css").read_text(encoding="utf-8")

    html_ids = set(re.findall(r'id="([^"]+)"', html))
    js_ids = set(re.findall(r'\$\("([^"]+)"\)', js))
    missing_in_html = sorted(js_ids - html_ids)

    btn_ids = set(re.findall(r'<button[^>]*id="([^"]+)"', html))
    unwired_btns = sorted(b for b in btn_ids if b not in js)

    input_ids = set(re.findall(r'<input[^>]*id="([^"]+)"', html))
    unwired_inputs = sorted(i for i in input_ids if i not in js)

    print(f"HTML IDs: {len(html_ids)} | JS $() refs: {len(js_ids)}")
    print("MISSING_IN_HTML:", missing_in_html)
    print("UNWIRED_BUTTONS:", unwired_btns)
    print("UNWIRED_INPUTS:", unwired_inputs)

    # 检查 JS 语法
    r = subprocess.run(["node", "--check", str(WEB / "app.js")], capture_output=True, text=True)
    print("NODE_JS_CHECK:", "OK" if r.returncode == 0 else r.stderr)

    # 检查 pywebview 拖拽区是否错误包裹了按钮
    has_header_drag = 'class="topbar pywebview-drag-region"' in html
    print("BUG_HEADER_DRAG_SWALLOWS_CLICKS:", has_header_drag)

    # 检查相对链接与外部链接是否被安全拦截
    handles_preview_links = "open-external-url" in js
    print("HANDLES_PREVIEW_LINKS_SAFELY:", handles_preview_links)

    # 检查原生导出（避免 pywebview 阻止 blob 下载）
    has_native_export = "/api/export/" in js
    print("HAS_NATIVE_WEBVIEW_EXPORT:", has_native_export)


if __name__ == "__main__":
    main()
