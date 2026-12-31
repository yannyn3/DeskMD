#!/usr/bin/env bash
# macOS 双击启动 DeskMD 独立桌面窗口（兼容 Apple Silicon M1+ 与 Intel）
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
cd "$(dirname "$0")/.." || exit 1
if command -v python3 >/dev/null 2>&1; then
  nohup python3 app/launcher.py >/dev/null 2>&1 &
else
  osascript -e 'display alert "未检测到 Python 3" message "请先在 Mac 安装 Python 3（推荐 brew install python）后再双击启动。"'
fi
