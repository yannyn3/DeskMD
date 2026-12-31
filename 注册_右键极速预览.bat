@echo off
chcp 65001 >nul
echo 正在为当前用户注册 Windows 右键「用 DeskMD 极速预览」菜单（无需管理员权限）...
set "SCRIPT_DIR=%~dp0"
set "LAUNCHER=%SCRIPT_DIR%app\launcher.py"
reg add "HKCU\Software\Classes\SystemFileAssociations\.md\shell\DeskMDPreview" /ve /d "用 DeskMD 极速预览" /f >nul
reg add "HKCU\Software\Classes\SystemFileAssociations\.md\shell\DeskMDPreview\command" /ve /d "pythonw \"%LAUNCHER%\" --quick \"%%1\"" /f >nul
echo.
echo [完成] 现在在电脑任意文件夹右键 .md 文件，点击「用 DeskMD 极速预览」即可秒开纯净阅读窗！
echo 如需卸载，双击同目录的「卸载_右键极速预览.bat」即可。
echo.
pause
