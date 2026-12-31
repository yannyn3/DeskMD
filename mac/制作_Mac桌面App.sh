#!/usr/bin/env bash
# 在 macOS（原生支持 Apple Silicon M1/M2/M3/M4 arm64 与 Intel x64）一键生成原生 DeskMD.app
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_BUNDLE="$HOME/Applications/DeskMD.app"
mkdir -p "$APP_BUNDLE/Contents/MacOS" "$APP_BUNDLE/Contents/Resources"

ARCH="$(uname -m)"
echo "[DeskMD] 检测到 Mac 架构：$ARCH"

cat > "$APP_BUNDLE/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>DeskMD</string>
  <key>CFBundleDisplayName</key><string>DeskMD</string>
  <key>CFBundleIdentifier</key><string>com.yannyn3.deskmd</string>
  <key>CFBundleShortVersionString</key><string>2.7.0</string>
  <key>CFBundleVersion</key><string>2.7.0</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>CFBundleExecutable</key><string>DeskMD</string>
  <key>CFBundleIconFile</key><string>DeskMD.icns</string>
  <key>CFBundleDocumentTypes</key>
  <array>
    <dict>
      <key>CFBundleTypeExtensions</key>
      <array><string>md</string><string>markdown</string><string>txt</string></array>
      <key>CFBundleTypeName</key><string>Markdown Document</string>
      <key>CFBundleTypeRole</key><string>Editor</string>
    </dict>
  </array>
</dict>
</plist>
EOF

cat > "$APP_BUNDLE/Contents/MacOS/DeskMD" <<EOF
#!/usr/bin/env bash
# 兼容 Apple Silicon (M1+) Homebrew /opt/homebrew/bin 与 Intel /usr/local/bin
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:\$PATH"
cd "$PROJECT_DIR"
PY_BIN="\$(command -v python3 || true)"
if [[ -z "\$PY_BIN" ]]; then
  osascript -e 'display alert "未检测到 Python 3" message "请先安装 Python 3（推荐 brew install python）后再打开 DeskMD。"'
  exit 1
fi
if [[ "\$#" -gt 0 ]]; then
  exec "\$PY_BIN" "$PROJECT_DIR/app/launcher.py" --quick "\$1"
else
  exec "\$PY_BIN" "$PROJECT_DIR/app/launcher.py"
fi
EOF
chmod +x "$APP_BUNDLE/Contents/MacOS/DeskMD"

# 用 macOS 原生 sips + iconutil 把 web/icon.png 转成原生 .icns 图标
if command -v sips >/dev/null 2>&1 && command -v iconutil >/dev/null 2>&1 && [[ -f "$PROJECT_DIR/web/icon.png" ]]; then
  ICONSET="$(mktemp -d)/DeskMD.iconset"
  mkdir -p "$ICONSET"
  for sz in 16 32 128 256 512; do
    sips -z "$sz" "$sz" "$PROJECT_DIR/web/icon.png" --out "$ICONSET/icon_${sz}x${sz}.png" >/dev/null
    sz2=$((sz * 2))
    if [[ "$sz2" -le 512 ]]; then
      sips -z "$sz2" "$sz2" "$PROJECT_DIR/web/icon.png" --out "$ICONSET/icon_${sz}x${sz}@2x.png" >/dev/null
    fi
  done
  iconutil -c icns "$ICONSET" -o "$APP_BUNDLE/Contents/Resources/DeskMD.icns" || true
fi

echo "[完成] 已生成 Mac 原生应用（$ARCH）：$APP_BUNDLE"
echo "你现在可以在 Spotlight 搜 DeskMD、拖进程序坞，或在访达中设为 .md / .txt 默认打开应用！"
