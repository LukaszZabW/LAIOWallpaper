@echo off
rem Removes LAIOWallpaper (settings stay): runs Setup.ps1 -Uninstall.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Setup.ps1" -Uninstall %*
echo.
pause
