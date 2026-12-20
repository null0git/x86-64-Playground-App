$ErrorActionPreference = "Stop"

Write-Host "Building offline x86-64 Playground for Windows (.exe / .msi)..."
if (Test-Path "dist") {
  Remove-Item -Recurse -Force "dist"
}
$env:VITE_TAURI_BUILD = "1"
if (-not $env:VITE_BUILD_TIME) {
  $env:VITE_BUILD_TIME = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
}
if (Get-Command git -ErrorAction SilentlyContinue) {
  $sha = (git rev-parse HEAD 2>$null)
  if ($sha) { $env:VITE_BUILD_SHA = $sha.Trim() }
  $tag = (git describe --tags --exact-match 2>$null)
  if ($tag) { $env:VITE_BUILD_TAG = $tag.Trim() }
}

if (Test-Path "package-lock.json") {
  npm ci
} elseif (Test-Path "bun.lock") {
  bun install --frozen-lockfile
} else {
  npm install
}
npm run build
npm run tauri:build:win

Write-Host "Installers generated under src-tauri\target\release\bundle\"
