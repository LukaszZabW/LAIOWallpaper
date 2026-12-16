# Builds the release zip: dist\LAIOWallpaper-<version>.zip, with
#   app\                  the program (needs the .NET 9 Desktop Runtime, x64)
#   extension\            the Spotify extension and its installer (Spicetify)
#   Setup.cmd, Uninstall.cmd  double-click: run Setup.ps1, which installs, updates or removes it for the current user
#   README.md, LICENSE    (LICENSE only once the repository has one)
# and dist\latest.json, which installed copies read to find updates (see src\LAIOWallpaper.Host\Updates.cs):
#   { "version", "url" (this zip on the GitHub release v<version>), "sha256", "size", "notes" }
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\release.ps1 [-Notes "what's new"] [-Publish]
#
# -Notes     shown in the program before people update (and used as the GitHub release's text).
# -Publish   also creates the GitHub release v<version> with the zip and latest.json (needs gh, signed in). Without it,
#            the command is printed to run yourself. Every installed copy offers the update as soon as it's published.
# -Version   tests only: build as another version than the project's <Version>.
param([string]$Notes = '', [switch]$Publish, [string]$Version = '')
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
$proj = Join-Path $repo 'src\LAIOWallpaper.Host\LAIOWallpaper.Host.csproj'
$github = 'LukaszZabW/LAIOWallpaper'
$version = if ($Version) { $Version } else { ([xml](Get-Content $proj)).Project.PropertyGroup.Version | Where-Object { $_ } | Select-Object -First 1 }
if (-not $version) { 'no <Version> in the project'; exit 1 }
$name = "LAIOWallpaper-$version"
$dist = Join-Path $repo 'dist'
$out = Join-Path $dist $name
if (Test-Path $out) { Remove-Item $out -Recurse -Force }
New-Item -ItemType Directory -Force $out | Out-Null

"building $name..."
& dotnet publish (Split-Path $proj) -c Release -r win-x64 --self-contained false -o (Join-Path $out 'app') -v q --nologo "-p:Version=$version"
if ($LASTEXITCODE -ne 0) { "build failed (exit $LASTEXITCODE)"; exit 1 }
Get-ChildItem (Join-Path $out 'app') -File | Where-Object { $_.Extension -in '.pdb', '.xml' } | Remove-Item # symbols, API docs

New-Item -ItemType Directory -Force (Join-Path $out 'extension') | Out-Null
Copy-Item (Join-Path $repo 'extension\laiowallpaper.js'), (Join-Path $repo 'extension\install-extension.ps1'), (Join-Path $repo 'extension\install-extension.cmd') (Join-Path $out 'extension')
Copy-Item (Join-Path $repo 'tools\release\Setup.ps1'), (Join-Path $repo 'tools\release\Setup.cmd'), (Join-Path $repo 'tools\release\Uninstall.cmd') $out
Copy-Item (Join-Path $repo 'README.md') $out
if (Test-Path (Join-Path $repo 'LICENSE')) { Copy-Item (Join-Path $repo 'LICENSE') $out } else { 'note: no LICENSE in the repository yet; the zip goes out without one' }

$zip = Join-Path $dist "$name.zip"
if (Test-Path $zip) { Remove-Item $zip -Force }
# Entries named with "/" (Compress-Archive in Windows PowerShell writes "\", which some unzip tools mishandle).
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::Open($zip, [IO.Compression.ZipArchiveMode]::Create)
try {
  foreach ($f in Get-ChildItem $out -Recurse -File) {
    $entry = "$name/" + $f.FullName.Substring($out.Length + 1).Replace('\', '/')
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $f.FullName, $entry, [IO.Compression.CompressionLevel]::Optimal) | Out-Null
  }
} finally { $archive.Dispose() }
$mb = [Math]::Round((Get-Item $zip).Length / 1MB, 1)
"made $zip ($mb MB)"

$tag = "v$version"
$manifest = [ordered]@{
  version = $version
  url = "https://github.com/$github/releases/download/$tag/$name.zip"
  sha256 = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLowerInvariant()
  size = (Get-Item $zip).Length
  notes = $Notes
}
$latest = Join-Path $dist 'latest.json'
# UTF-8 without a BOM (Windows PowerShell's Out-File would add one).
[IO.File]::WriteAllText($latest, ($manifest | ConvertTo-Json), (New-Object Text.UTF8Encoding $false))
"made $latest"

$title = "LAIOWallpaper $version"
$text = if ($Notes) { $Notes } else { $title }
if ($Publish) {
  & gh release create $tag $zip $latest --repo $github --title $title --notes $text
  if ($LASTEXITCODE -ne 0) { "publishing failed (gh exit $LASTEXITCODE)"; exit 1 }
  "published ${tag}: installed copies offer it at their next daily check (or Program settings, Check now)"
} else {
  ''
  'To publish it (installed copies then offer the update):'
  "  gh release create $tag `"$zip`" `"$latest`" --repo $github --title `"$title`" --notes `"$text`""
}
