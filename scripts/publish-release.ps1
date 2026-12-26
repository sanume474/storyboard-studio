param(
  [string]$Message = ""
)

$ErrorActionPreference = 'Stop'
$env:Path = "C:\Program Files\Git\cmd;C:\Program Files\GitHub CLI;$env:Path"

$AppRoot = Split-Path $PSScriptRoot -Parent
Set-Location $AppRoot

$pkg = Get-Content (Join-Path $AppRoot 'package.json') -Raw | ConvertFrom-Json
$ver = $pkg.version
$tag = "v$ver"
if (-not $Message) { $Message = "Release $tag" }

Write-Host "=== 1. Building Storyboard Studio UI ($tag) ==="
& npm.cmd run build:ui
if ($LASTEXITCODE -ne 0) { throw "UI build failed" }

Write-Host "=== 2. Packaging StoryboardStudio-win-x64.zip (excluding Blender) ==="
$stage = Join-Path $env:TEMP "sbs_stage_studio_$ver"
$zipOut = Join-Path $env:TEMP "StoryboardStudio-win-x64.zip"
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
if (Test-Path $zipOut) { Remove-Item $zipOut -Force }
New-Item -ItemType Directory -Path $stage -Force | Out-Null

foreach ($item in 'dist','electron','blender','node_modules') {
  $src = Join-Path $AppRoot $item
  if (Test-Path $src) {
    robocopy $src (Join-Path $stage $item) /E /MT:8 /NFL /NDL /NJH /NJS | Out-Null
    if ($LASTEXITCODE -gt 7) { throw "robocopy failed for $item ($LASTEXITCODE)" }
  }
}
foreach ($file in 'package.json','index.html','editor.html','launcher.html') {
  $src = Join-Path $AppRoot $file
  if (Test-Path $src) {
    Copy-Item -Path $src -Destination (Join-Path $stage $file) -Force
  }
}
$binExe = Join-Path $AppRoot 'runtime\bin\storyboard-backend.exe'
if (Test-Path $binExe) {
  $dstBin = Join-Path $stage 'runtime\bin'
  New-Item -ItemType Directory -Path $dstBin -Force | Out-Null
  Copy-Item -Path $binExe -Destination (Join-Path $dstBin 'storyboard-backend.exe') -Force
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($stage, $zipOut, [System.IO.Compression.CompressionLevel]::Optimal, $false)

Write-Host "=== 3. Git commit & push ($tag) ==="
git add -A
if ($LASTEXITCODE -ne 0) { throw "git add failed" }
$status = git status --porcelain
if ($status) {
  git commit -m $Message
  if ($LASTEXITCODE -ne 0) { throw "git commit failed" }
}
git push -u origin main
if ($LASTEXITCODE -ne 0) { throw "git push failed" }

Write-Host "=== 4. Publishing GitHub Pre-release ($tag) ==="
$setupExe = Join-Path $AppRoot 'installer\StoryboardStudio-Setup.exe'
$setupPs1 = Join-Path $AppRoot 'installer\StoryboardStudio-Setup.ps1'
$setupCmd = Join-Path $AppRoot 'installer\StoryboardStudio-Setup.cmd'
$assets = @($zipOut, $setupPs1, $setupCmd)
if (Test-Path $setupExe) { $assets = @($zipOut, $setupExe) }
$exists = $false
try { gh release view $tag *> $null; if ($LASTEXITCODE -eq 0) { $exists = $true } } catch {}
if ($exists) {
  gh release upload $tag @assets --clobber
} else {
  gh release create $tag @assets --prerelease --title "Storyboard Studio $tag" --notes "Pre-release $tag"
}

Remove-Item $stage,$zipOut -Recurse -Force -ErrorAction SilentlyContinue
Write-Host "Done: https://github.com/sanume474/storyboard-studio/releases/tag/$tag"
