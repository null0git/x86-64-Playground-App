#!/usr/bin/env bash
set -euo pipefail

echo "Building offline x86-64 Playground desktop bundle..."
npm install
npm run build

OS="$(uname -s)"
case "$OS" in
  Darwin)
    rustup target add aarch64-apple-darwin x86_64-apple-darwin || true
    npm run tauri:build:mac
    ;;
  Linux)
    npm run tauri:build:linux
    ;;
  *)
    echo "Use scripts/build-desktop.ps1 on Windows."
    exit 1
    ;;
esac

echo "Installers generated under src-tauri/target/release/bundle/"
