# Builds LAIOWallpaper and installs it for the current user, over a running copy.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\install.ps1 [-Startup] [-NoBuild]
#
# - Builds a Release publish of src\LAIOWallpaper.Host (skip with -NoBuild to reinstall the last build).
# - Closes the installed program the normal way (as the tray's Exit does), so settings changed in the menu in the last
#   moment are saved and its crash watchdog ends instead of starting it again. Forces it only if it doesn't close.
# - Copies the build to %LOCALAPPDATA%\LAIOWallpaper\app, writes an empty config if there is none yet, starts it and
#   shows the new log lines.
# - -Startup also adds the "Start with Windows" entry (the same as the switch in Program settings).
#
# Run it in an ordinary terminal. Some sandboxed shells (the Claude desktop app's own, for one) see a private copy of
# %LOCALAPPDATA%, %APPDATA% and the registry: an install from there never reaches the real profile.
param([switch]$Startup, [switch]$NoBuild)
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
$stage = Join-Path $env:TEMP 'LAIOWallpaper-stage'
$app = Join-Path $env:LOCALAPPDATA 'LAIOWallpaper\app'
$exe = Join-Path $app 'LAIOWallpaper.exe'
$config = Join-Path $env:APPDATA 'LAIOWallpaper\config.json'
$log = Join-Path $env:LOCALAPPDATA 'LAIOWallpaper\logs\host.log'

if (-not $NoBuild) {
  'building...'
  if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
  & dotnet publish (Join-Path $repo 'src\LAIOWallpaper.Host') -c Release -o $stage -v q --nologo
  if ($LASTEXITCODE -ne 0) { "build failed (exit $LASTEXITCODE); nothing installed"; exit 1 }
}
if (-not (Test-Path (Join-Path $stage 'LAIOWallpaper.exe'))) { "no build in $stage; run without -NoBuild"; exit 1 }

# Every process of the installed program: the host, and its watchdog ("--watchdog" in its command line).
function Get-Installed { @(Get-CimInstance Win32_Process -Filter "Name='LAIOWallpaper.exe'" | Where-Object { $_.ExecutablePath -eq $exe }) }

Add-Type @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class LaioClose {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  // Posts WM_CLOSE to the host's hidden "LAIOWallpaper controller" window: a normal exit.
  public static int Close(uint pid) {
    int n = 0;
    EnumWindows((h, l) => {
      uint p; GetWindowThreadProcessId(h, out p);
      if (p != pid) return true;
      var sb = new StringBuilder(64); GetWindowText(h, sb, 64);
      if (sb.ToString() == "LAIOWallpaper controller") { PostMessage(h, 0x0010, IntPtr.Zero, IntPtr.Zero); n++; }
      return true;
    }, IntPtr.Zero);
    return n;
  }
}
'@

foreach ($h in Get-Installed | Where-Object { $_.CommandLine -notmatch '--watchdog' }) {
  $n = [LaioClose]::Close([uint32]$h.ProcessId)
  $p = Get-Process -Id $h.ProcessId -ErrorAction SilentlyContinue
  if ($p -and $n -gt 0 -and $p.WaitForExit(10000)) { "closed the running copy (pid $($h.ProcessId))" }
  elseif ($p) { "the running copy (pid $($h.ProcessId)) didn't close; stopping it" }
}
# The watchdog ends by itself a moment after a normal exit. Anything still running now would be restarted by it or
# would lock the files: stop it, watchdog first.
for ($i = 0; $i -lt 20 -and (Get-Installed).Count -gt 0; $i++) { Start-Sleep -Milliseconds 250 }
$left = Get-Installed | Sort-Object { $_.CommandLine -notmatch '--watchdog' }
foreach ($p in $left) { "stopping pid $($p.ProcessId)"; Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
if ($left) { Start-Sleep 1 }

New-Item -ItemType Directory -Force $app, (Split-Path $config) | Out-Null
robocopy $stage $app /E /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { "copy failed (robocopy exit $LASTEXITCODE)"; exit 1 }
"installed to $app"
if (-not (Test-Path $config)) {
  # No monitors yet: the program then shows the Windows wallpaper until one is picked in the tray menu.
  Set-Content -Path $config -Value "{`n  `"monitors`": []`n}" -Encoding UTF8
  "wrote an empty config: $config (pick wallpapers in the tray menu; config.example.json in $app explains every setting)"
}
if ($Startup) {
  Start-Process $exe -ArgumentList '--install-startup' -Wait
  'Start with Windows: on'
}

# The log lines written since $mark (the file is shared with the running program, so open it read-only, shared).
function Get-NewLog {
  if (-not (Test-Path $log)) { return '' }
  $fs = [IO.File]::Open($log, 'Open', 'Read', 'ReadWrite')
  try { $fs.Seek([Math]::Min($mark, $fs.Length), 'Begin') | Out-Null; (New-Object IO.StreamReader $fs).ReadToEnd() } finally { $fs.Close() }
}
$mark = if (Test-Path $log) { (Get-Item $log).Length } else { 0 }
Start-Process $exe
# Up to 20 s for the wallpapers to attach (or the program to give up), then a moment for the watchdog.
for ($i = 0; $i -lt 40 -and (Get-NewLog) -notmatch 'attached in|build failed|exiting'; $i++) { Start-Sleep -Milliseconds 500 }
Start-Sleep 1
Get-Installed | ForEach-Object { "running: pid $($_.ProcessId)$(if ($_.CommandLine -match '--watchdog') { ' (watchdog)' })" }
(Get-NewLog) -split "`n" | Where-Object { $_ -match 'start;|attached|showing|watchdog|error|fail|exception|warning|exiting' } | ForEach-Object { $_.Trim() }
