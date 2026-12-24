#!/usr/bin/env bash
set -euo pipefail

echo "Building offline x86-64 Playground desktop bundle..."
rm -rf dist
export VITE_TAURI_BUILD=1
export VITE_BUILD_TIME="${VITE_BUILD_TIME:-$(date -u +'%Y-%m-%dT%H:%M:%SZ')}"
if command -v git >/dev/null 2>&1; then
  SHA="$(git rev-parse HEAD 2>/dev/null || true)"
  [ -n "${SHA}" ] && export VITE_BUILD_SHA="${SHA}"
  TAG="$(git describe --tags --exact-match 2>/dev/null || true)"
  [ -n "${TAG}" ] && export VITE_BUILD_TAG="${TAG}"
fi

if [ -f package-lock.json ]; then
  npm ci
elif [ -f bun.lock ] || [ -f bun.lockb ]; then
  bun install --frozen-lockfile
else
  npm install
fi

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
