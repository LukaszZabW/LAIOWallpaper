@echo off
rem Adds the LAIOWallpaper extension to Spotify through Spicetify: runs install-extension.ps1 next to this file.
rem Pass -Remove to take it out again.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-extension.ps1" %*
echo.
pause
