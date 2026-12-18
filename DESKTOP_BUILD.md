# Building Offline Desktop Installers (Windows, macOS, Linux)

x86-64 Playground uses **Tauri v2** so the desktop binary reuses your operating system's native WebView instead of bundling Chromium. All fonts (`Plus Jakarta Sans`, `JetBrains Mono`), syntax highlighting, assembler logic, ELF64 parser, and emulator code are bundled locally inside the executable — **zero internet connection is required**.

## Typical Footprint
- **Installer size:** ~4–8 MB
- **Idle RAM:** ~25–45 MB (Low-RAM VM mode allocates 320 KB virtual memory)
- **Offline:** 100% self-contained (strict offline CSP in `src-tauri/tauri.conf.json`)

## Windows (`.exe` NSIS installer & `.msi`)
Requirements: Node.js 20+, Rust (`rustup`), Visual Studio C++ Build Tools.

```powershell
powershell -ExecutionPolicy Bypass -File scripts/build-desktop.ps1
```
Output: `src-tauri/target/release/bundle/nsis/` and `msi/`.

## macOS (`.dmg` & `.app`, Universal Intel + Apple Silicon)
Requirements: Node.js 20+, Rust (`rustup`), Xcode Command Line Tools.

```bash
chmod +x scripts/build-desktop.sh && ./scripts/build-desktop.sh
```
Output: `src-tauri/target/universal-apple-darwin/release/bundle/dmg/`.

## Linux (`.AppImage`, `.deb`, `.rpm`)
Requirements: Node.js 20+, Rust (`rustup`), `libwebkit2gtk-4.1-dev`, `build-essential`, `librsvg2-dev`.

```bash
chmod +x scripts/build-desktop.sh && ./scripts/build-desktop.sh
```
Output: `src-tauri/target/release/bundle/`.

## Automated Builds & Releases (GitHub Actions)
Push this repository to GitHub — no local Rust toolchain is required:

1. **Continuous Integration (`.github/workflows/ci.yml`)** runs automatically on every push and pull request to `main`/`master`. It type-checks TypeScript, builds the offline web bundle, and verifies `cargo check` and `cargo clippy` for `src-tauri`.
2. **Release Installers (`.github/workflows/release-desktop.yml`)** builds Windows (`.exe`, `.msi`), macOS Universal (`.dmg`, `.app.tar.gz`), and Linux (`.AppImage`, `.deb`, `.rpm`) bundles in parallel, generates `SHA256SUMS.txt`, and publishes a single atomic GitHub Release.
   - **Tag release:** `git tag v1.0.0 && git push origin v1.0.0`
   - **Manual run:** Open the **Actions** tab → **Release Desktop Installers** → **Run workflow** (choose target OS and whether to publish a release or only download artifacts).
   - **Optional signing secrets:** Configure `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`, and/or `TAURI_SIGNING_PRIVATE_KEY` in repository **Settings → Secrets and variables → Actions**; signing is skipped automatically when unset.

