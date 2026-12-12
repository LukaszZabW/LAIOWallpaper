# Installs "LAIOWallpaper for Spotify" (laiowallpaper.js) into Spicetify, so LAIOWallpaper can show what Spotify plays
# and its lyrics. Needs Spicetify (https://spicetify.app) set up for your Spotify. -Remove takes it out again.
param([switch]$Remove)
$ErrorActionPreference = 'Stop'

$spicetify = Get-Command spicetify -ErrorAction SilentlyContinue
if (-not $spicetify) {
  Write-Host "Spicetify isn't installed (or isn't on PATH). Install it first: https://spicetify.app/docs/getting-started"
  exit 1
}
$dir = (& spicetify path userdata 2>$null | Select-Object -Last 1)
if (-not $dir -or -not (Test-Path $dir)) { $dir = Join-Path $env:APPDATA 'spicetify' }
$ext = Join-Path $dir 'Extensions'
New-Item -ItemType Directory -Force $ext | Out-Null

if ($Remove) {
  & spicetify config extensions laiowallpaper.js- | Out-Null
  Remove-Item (Join-Path $ext 'laiowallpaper.js') -ErrorAction SilentlyContinue
  & spicetify apply
  Write-Host "LAIOWallpaper for Spotify removed."
  exit 0
}

Copy-Item (Join-Path $PSScriptRoot 'laiowallpaper.js') $ext -Force
& spicetify config extensions laiowallpaper.js | Out-Null
& spicetify apply
Write-Host "LAIOWallpaper for Spotify installed. Spotify restarts; play a song and add a lyrics text area to a scene."
