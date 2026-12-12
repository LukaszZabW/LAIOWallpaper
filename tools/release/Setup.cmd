@echo off
rem Installs or updates LAIOWallpaper: runs Setup.ps1 next to this file. Windows blocks downloaded PowerShell scripts
rem by default; this runs it once without changing that. Pass -Startup, or -Uninstall [-RemoveSettings], as for Setup.ps1.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Setup.ps1" %*
echo.
pause
