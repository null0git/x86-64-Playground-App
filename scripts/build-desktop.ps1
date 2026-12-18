$ErrorActionPreference = "Stop"

Write-Host "Building offline x86-64 Playground for Windows (.exe / .msi)..."
npm install
npm run build
npm run tauri:build:win

Write-Host "Installers generated under src-tauri\target\release\bundle\"
