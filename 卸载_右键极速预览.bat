@echo off
chcp 65001 >nul
reg delete "HKCU\Software\Classes\SystemFileAssociations\.md\shell\DeskMDPreview" /f >nul 2>&1
echo [完成] 已移除右键「用 DeskMD 极速预览」菜单。
pause
