param([Parameter(Mandatory)][string]$Baker, [int]$Jobs = 12)
# Builds wpe-render.exe (OWE offline renderer) from a checkout of isshiki-works/wallpaper-engine-baker
# (spike 3 used commit f4d5146, release 2.1.2). Follows SOURCE.md, plus four fixes the documented
# order needs on a fresh machine (see README.md). Everything lands in the checkout's .tools/, .deps/, build/;
# nothing is installed machine-wide. Needs Python 3 and Git for Windows (its bash runs FFmpeg's configure).
$ErrorActionPreference = 'Stop'
$Baker = (Resolve-Path $Baker).Path
Set-Location $Baker
if (-not (Test-Path 'C:\Program Files\Git\bin\bash.exe')) { throw 'Git bash missing (needed by the FFmpeg build)' }
function Invoke-Step([string[]]$s) {
  $t = Get-Date
  Write-Output "=== $($s -join ' ')  [$($t.ToString('HH:mm:ss'))]"
  $log = Join-Path $Baker ("step-" + [IO.Path]::GetFileNameWithoutExtension($s[0]) + ".log")
  $ErrorActionPreference = 'Continue'   # PS 5.1 turns native stderr into terminating errors under 'Stop'
  & python @s *> $log
  $code = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  Get-Content $log -Tail 15
  if ($code -ne 0) { Write-Output "FAILED ($code) after $([int]((Get-Date)-$t).TotalSeconds) s"; exit 1 }
  Write-Output "ok in $([int]((Get-Date)-$t).TotalSeconds) s"
}
Invoke-Step @('scripts/bootstrap-native.py')
Invoke-Step @('scripts/fetch-native-extras.py')
Invoke-Step @('scripts/fetch-ffmpeg-lgpl21-inputs.py')
Invoke-Step @('scripts/fetch-pkgconf.py')                                   # fix 1: not in SOURCE.md; FFmpeg needs pkgconf
New-Item -ItemType Directory -Force (Join-Path $Baker '.tools\tmp') | Out-Null # fix 2: FFmpeg build sets TMP here but never creates it
Invoke-Step @("$PSScriptRoot\thirdparty.py", $Baker, "$Jobs")               # fix 3: FFmpeg wants glslang.exe from the renderer's third-party stage
Invoke-Step @('scripts/build-ffmpeg-lgpl21.py', '--stage', 'all', '--jobs', "$Jobs")
Invoke-Step @('scripts/apply-dependency-patches.py')
Invoke-Step @("$PSScriptRoot\nvheaders.py", $Baker)                         # fix 4: renderer includes nv-codec-headers from the encoder inputs
Invoke-Step @('scripts/build-native-cmake.py', '--target', 'wpe-render', '--jobs', "$Jobs")
Get-ChildItem -Recurse -Filter wpe-render.exe (Join-Path $Baker 'build') | Select-Object FullName, Length
