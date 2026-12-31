#!/usr/bin/env bash
# 若 macOS 提示"未验证开发者/已损坏"，双击此脚本自动拷贝到应用程序、解除隔离属性并打开 DeskMD
set -e
APP_DIR="$(cd "$(dirname "$0")" && pwd)"
TARGET="/Applications/DeskMD.app"

if [ -d "$APP_DIR/DeskMD.app" ] && [ ! -d "$TARGET" ]; then
  echo "[DeskMD] 正在复制到 /Applications/DeskMD.app ..."
  cp -R "$APP_DIR/DeskMD.app" "$TARGET"
fi

if [ -d "$TARGET" ]; then
  echo "[DeskMD] 正在解除 macOS 隔离属性并启动 DeskMD ..."
  xattr -cr "$TARGET" || true
  open "$TARGET"
else
  echo "[DeskMD] 请先将 DeskMD.app 拖入右侧 Applications 文件夹后再双击运行本修复工具。"
fi
