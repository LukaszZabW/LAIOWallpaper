# LAIOWallpaper setup: installs (or updates) the program for this Windows user, or removes it.
#
#   Double-click Setup.cmd (Uninstall.cmd removes it), or in a terminal in this folder:
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\Setup.ps1 [-Startup] [-Uninstall [-RemoveSettings]]
#   (Windows won't run a downloaded .ps1 directly, as .\Setup.ps1: "not digitally signed". The .cmd files and the line
#   above run it once without changing that.)
#
# - Needs the .NET 9 Desktop Runtime (it says where to get it if it's missing) and Wallpaper Engine for its wallpapers.
# - Copies the program to %LOCALAPPDATA%\LAIOWallpaper\app (over a running copy, which it closes first), adds it to
#   the Start menu, and starts it. The first start opens the Wallpapers menu.
# - -Startup also starts it with Windows (the same as the switch in Program settings).
# - -Uninstall closes and removes the program, its Start menu entry and its "Start with Windows" entry. Settings and
#   logs stay unless -RemoveSettings is given too.
param([switch]$Startup, [switch]$Uninstall, [switch]$RemoveSettings)
$ErrorActionPreference = 'Stop'
$from = Join-Path $PSScriptRoot 'app'
$app = Join-Path $env:LOCALAPPDATA 'LAIOWallpaper\app'
$exe = Join-Path $app 'LAIOWallpaper.exe'
$link = Join-Path ([Environment]::GetFolderPath('Programs')) 'LAIOWallpaper.lnk'

# Every process of the installed program: the host, and its crash watchdog ("--watchdog" in its command line).
function Get-Installed { @(Get-CimInstance Win32_Process -Filter "Name='LAIOWallpaper.exe'" | Where-Object { $_.ExecutablePath -eq $exe }) }

function Stop-Installed {
  Add-Type @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class LaioSetupClose {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  // WM_CLOSE to the program's hidden "LAIOWallpaper controller" window: the same as Exit in its tray menu.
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
    $n = [LaioSetupClose]::Close([uint32]$h.ProcessId)
    $p = Get-Process -Id $h.ProcessId -ErrorAction SilentlyContinue
    if ($p -and $n -gt 0 -and $p.WaitForExit(10000)) { "Closed the running copy." }
  }
  for ($i = 0; $i -lt 20 -and (Get-Installed).Count -gt 0; $i++) { Start-Sleep -Milliseconds 250 }
  $left = Get-Installed | Sort-Object { $_.CommandLine -notmatch '--watchdog' }
  foreach ($p in $left) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
  if ($left) { Start-Sleep 1 }
}

if ($Uninstall) {
  if (Test-Path $exe) { Start-Process $exe -ArgumentList '--uninstall-startup' -Wait }
  Stop-Installed
  Remove-Item $app -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item $link -Force -ErrorAction SilentlyContinue
  if ($RemoveSettings) {
    Remove-Item (Join-Path $env:APPDATA 'LAIOWallpaper') -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item (Join-Path $env:LOCALAPPDATA 'LAIOWallpaper') -Recurse -Force -ErrorAction SilentlyContinue
    "LAIOWallpaper and its settings are removed."
  } else { "LAIOWallpaper is removed. Its settings stay in $(Join-Path $env:APPDATA 'LAIOWallpaper') (-RemoveSettings deletes them)." }
  "Windows shows its own wallpaper again. The Spotify extension, if you added it, comes out with: extension\install-extension.cmd -Remove"
  exit 0
}

if (-not (Test-Path (Join-Path $from 'LAIOWallpaper.exe'))) { "Run this from the unzipped LAIOWallpaper folder (it has an 'app' folder next to it)."; exit 1 }

# The .NET 9 Desktop Runtime (x64).
$runtimes = @()
foreach ($root in @("$env:ProgramFiles\dotnet", "$env:LOCALAPPDATA\Microsoft\dotnet")) {
  $d = Join-Path $root 'shared\Microsoft.WindowsDesktop.App'
  if (Test-Path $d) { $runtimes += Get-ChildItem $d -Directory | Where-Object { $_.Name -like '9.*' } }
}
if (-not $runtimes) {
  "LAIOWallpaper needs the .NET 9 Desktop Runtime (x64), which isn't installed."
  "Get it from https://dotnet.microsoft.com/download/dotnet/9.0 ('.NET Desktop Runtime', Windows x64), then run Setup again."
  exit 1
}

Stop-Installed
New-Item -ItemType Directory -Force $app | Out-Null
robocopy $from $app /E /PURGE /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { "Copying failed (robocopy exit $LASTEXITCODE)."; exit 1 }
# Files from a downloaded zip carry Windows' "came from the internet" mark, which can block the program when it starts:
# this copy is the one being installed, so clear it.
Get-ChildItem $app -Recurse -File | Unblock-File
"Installed to $app"

$sh = New-Object -ComObject WScript.Shell
$s = $sh.CreateShortcut($link); $s.TargetPath = $exe; $s.Arguments = '--menu'; $s.WorkingDirectory = $app; $s.Description = 'LAIOWallpaper: pick wallpapers'; $s.Save()
"Added to the Start menu (it opens the Wallpapers menu)."

if ($Startup) { Start-Process $exe -ArgumentList '--install-startup' -Wait; "Starts with Windows: on." }
Start-Process $exe
"LAIOWallpaper is running: its icon is in the taskbar's corner (double-click it for the Wallpapers menu)."
"For lyrics from Spotify, also run extension\install-extension.cmd (it needs Spicetify)."
