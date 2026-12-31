@echo off
chcp 65001 >nul
if "%~1"=="" (
  start "" wscript.exe "%~dp0双击启动_DeskMD桌面版.vbs"
) else (
  start "" pythonw "%~dp0app\launcher.py" --quick "%~1"
)
