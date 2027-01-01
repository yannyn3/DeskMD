# -*- mode: python ; coding: utf-8 -*-
import sys
from pathlib import Path

ROOT = Path(SPECPATH).resolve()

datas = [
    (str(ROOT / "web"), "web"),
    (str(ROOT / "examples"), "examples"),
]

excludes = [
    "fastapi", "uvicorn", "starlette", "pydantic",
    "numpy", "pandas", "scipy", "matplotlib", "torch", "cv2",
    "pytest", "IPython", "jupyter", "notebook",
]

hiddenimports = ["app.server", "app.win_integration", "app.win_space_preview", "app.win_tray", "app.mcp_server", "app.updater"]
if sys.platform == "darwin":
    hiddenimports += [
        "webview.platforms.cocoa",
        "objc",
        "Foundation",
        "AppKit",
        "WebKit",
        "Security",
        "PyObjCTools",
        "PyObjCTools.AppHelper",
        "proxy_tools",
    ]

a = Analysis(
    [str(ROOT / "app" / "launcher.py")],
    pathex=[str(ROOT)],
    binaries=[],
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=excludes,
    noarchive=False,
)

pyz = PYZ(a.pure)

icon_file = str(ROOT / "web" / "icon.ico") if sys.platform == "win32" else (
    str(ROOT / "web" / "icon.icns") if (ROOT / "web" / "icon.icns").exists() else None
)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="DeskMD",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=False,
    target_arch="arm64" if sys.platform == "darwin" else None,
    icon=icon_file,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    name="DeskMD",
)

if sys.platform == "darwin":
    app = BUNDLE(
        coll,
        name="DeskMD.app",
        icon=icon_file,
        bundle_identifier="com.yannyn3.deskmd",
        info_plist={
            "CFBundleName": "DeskMD",
            "CFBundleDisplayName": "DeskMD",
            "CFBundleShortVersionString": "2.8.1",
            "CFBundleVersion": "2.8.1",
            "LSMinimumSystemVersion": "12.0",
            "NSHighResolutionCapable": True,
            "NSAppTransportSecurity": {
                "NSAllowsLocalNetworking": True,
            },
            "CFBundleDocumentTypes": [
                {
                    "CFBundleTypeName": "Markdown Document",
                    "CFBundleTypeExtensions": ["md", "markdown", "txt"],
                    "CFBundleTypeRole": "Editor",
                }
            ],
        },
    )
