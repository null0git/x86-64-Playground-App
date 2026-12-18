<div align="center">

<img src="public/icon.svg" alt="x86-64 Playground icon" width="76" height="76" />

# x86-64 Playground

**An offline-first, low-RAM x86-64 Assembly IDE, emulator, and debugger for Windows, macOS, Linux, and the web.**

Write, assemble, expand macros, execute, step forward/backward, and inspect CPU registers, live memory heatmaps, call stacks, and ELF64 binaries — with zero internet connection required.

<p>
  <img alt="Platforms" src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Web-2563eb?style=flat-square" />
  <img alt="Offline First" src="https://img.shields.io/badge/offline-100%25%20self--contained-15803d?style=flat-square" />
  <img alt="Tauri v2" src="https://img.shields.io/badge/desktop-Tauri%20v2-1f2228?style=flat-square" />
  <img alt="TypeScript" src="https://img.shields.io/badge/stack-React%2019%20%C2%B7%20TypeScript%20%C2%B7%20Vite-343944?style=flat-square" />
  <img alt="License" src="https://img.shields.io/badge/license-Apache--2.0-4d88d6?style=flat-square" />
</p>

[Features](#features) · [Screenshots](#screenshots) · [Install & Download](#install--download) · [Development](#development) · [Keyboard Shortcuts](#keyboard-shortcuts) · [CI/CD Releases](#automated-releases-github-actions)

<br />

<img src="docs/screenshots/01-ide-running.png" alt="x86-64 Playground running a NASM Hello World program with live registers, disassembly, and terminal output" width="100%" />

</div>

---

## Why x86-64 Playground?

Most assembly playgrounds require a remote server, an internet connection, or a heavy Chromium/Electron bundle. **x86-64 Playground** runs the assembler, macro preprocessor, x86-64 emulator, ELF64 builder/parser, and syscall references completely locally with bundled fonts (`Plus Jakarta Sans`, `JetBrains Mono`) and strict offline CSP headers.

Packaged with **Tauri v2**, it reuses your operating system's native WebView instead of bundling Chromium:

| Metric | Typical Desktop Build |
| :--- | :--- |
| **Installer Size** | ~4–8 MB |
| **Idle RAM Usage** | ~25–45 MB |
| **VM Memory Arena (Low-RAM Mode)** | 320 KB (256 KB arena + 64 KB stack) |
| **Undo / Step-Back Buffer** | 128 compact byte-delta frames |
| **Network Requests at Runtime** | **0** (100% offline) |

---

## Features

### Multi-Dialect Assembler & Macro Preprocessor
- Supports **NASM**, **GAS (Intel)**, **GAS (AT&T)**, and **FASM** syntax.
- Full NASM-style preprocessor engine:
  - `%macro` / `%endmacro` with positional args (`%1`–`%N`), `%0`, nesting, and `{braced}` arguments.
  - Unique macro-local labels (`%%label` → `..@m<id>_label`) to prevent label collisions across expansions.
  - `%rep` / `%endrep` loop expansion with safe recursive-descent arithmetic expressions and `%exitrep`.
  - `%define`, `%assign`, `%undef`, `%ifdef`, `%ifndef`, `%else`, and `%endif`.
- Dedicated **Macros** tab showing expanded preprocessor output alongside macro and `%rep` expansion counts.
- **9 built-in offline example programs** covering syscalls, loops, recursion, string reversal, macros, and dialects.

### Interactive Debugger & Time-Travel Execution
- **Run (`F5`)**, **Step Into (`F11`)**, **Step Over (`F10`)**, **Step Back / Undo (`Shift+F11`)**, **Reset (`Shift+F5`)**, and clickable line breakpoints.
- Live **Registers** panel with 2-column compact GDB layout, changed-register highlighting, **Hex/Dec** toggle, double-click inline register patching, and clickable pointer jump-to-memory.
- Inline **RFLAGS** bit strip (`CF`, `PF`, `AF`, `ZF`, `SF`, `OF`, `DF`).
- Interactive **Terminal** supporting `stdout` and live `stdin` (`sys_read`), plus a built-in **GDB** command console (`info reg`, `x/16bx`, `x/4gx`, `set $rax = ...`, `b`, `del`, `si`, `ni`, `sb`, `c`, `r`, `reset`).

### Live Memory Heatmap & Data Inspector
- **Real-time byte-level heatmap** overlaid directly on the hex dump:
  - **Blue** — Read access
  - **Amber** — Write access
  - **Crimson** — Combined Read + Write access
  - Intensity scales with access frequency with a recency boost and hover tooltip (`address · hex · decimal · ASCII · R/W counts · last step`).
- Docked **Data Conversion Inspector** (x64dbg / HxD style) decoding the selected byte as `u8`, `i8`, `u16`, `i32`, `u32`, `f32`, `u64`, and `chr`.
- Jump to `.text`, `.data`, `.bss`, `RSP`, symbols, or raw hex addresses, and dump 256-byte slices to `.bin`.

### Call Stack & Hot Instruction Profiler
- **Trace** tab tracks live `call`/`ret` frames (symbol name, return address, caller source line) with exact undo support when stepping backward.
- Real-time **Hot Instructions** histogram showing opcode frequency and percentage of executed instructions.

### ELF64 Inspector & Exporter
- Drag and drop any static Linux **ELF64** binary to inspect headers, entry point, program headers, and sections offline.
- Export your assembled program directly as a static Linux **ELF64** executable.

### Complete Offline Syscall & ABI Reference
- **374 Linux x86-64 syscalls** with decimal/hex numbers, argument registers, categories, search, and one-click copyable assembly stubs.
- **215 Windows NT x64 (`ntdll.dll`) syscalls** (`Nt*`/`Zw*`) with reference SSNs, parameters, and groups.
- Side-by-side **System V AMD64 vs. Windows x64 ABI** calling convention guide and **RFLAGS** reference.

### Desktop Workstation UX
- Keyboard-driven **Command Palette** (`Ctrl+K` / `Ctrl+Shift+P`) for instant access to every debugger action, inspector view, and toggle.
- Crisp graphite **Dark Mode** and clean **Light Mode** themes, resizable split panes, and automatic offline workspace persistence in `localStorage`.
- Installable as a **Progressive Web App (PWA)** or native **Windows / macOS / Linux** desktop app.

---

## Screenshots

| Live Memory Heatmap & Data Inspector | Macro Preprocessor Output (`%macro` / `%rep`) |
| :---: | :---: |
| ![Memory Heatmap and Data Inspector](docs/screenshots/02-memory-heatmap.png) | ![NASM Macro Expansion Output](docs/screenshots/03-macros-expanded.png) |
| **Call Stack & Hot Instruction Profiler** | **Command Palette (`Ctrl+K`)** |
| ![Call Stack and Hot Instructions Trace](docs/screenshots/04-trace-profiler.png) | ![Command Palette](docs/screenshots/06-command-palette.png) |
| **Linux x86-64 Syscall Reference (374)** | **Windows NT x64 Syscall Reference (215)** |
| ![Linux Syscall Reference](docs/screenshots/05-syscall-reference.png) | ![Windows NT Syscall Reference](docs/screenshots/05b-windows-syscalls.png) |
| **ELF64 Binary Inspector & Exporter** | **Light Theme** |
| ![ELF64 Inspector](docs/screenshots/07-elf64-inspector.png) | ![Light Theme](docs/screenshots/08-light-theme.png) |

---

## Install & Download

### Pre-Built Desktop Installers
Download the latest installer for your OS from the repository's **Releases** page:
- **Windows (x64):** `.exe` (NSIS installer) and `.msi`
- **macOS (Universal — Intel + Apple Silicon):** `.dmg` and `.app.tar.gz`
- **Linux (x64):** `.AppImage`, `.deb`, and `.rpm`

Verify downloaded files using the attached `SHA256SUMS.txt`:
```bash
# Linux / macOS
sha256sum -c SHA256SUMS.txt
```
```powershell
# Windows PowerShell
Get-FileHash .\<installer-file> -Algorithm SHA256
```

### Build Desktop Installers Locally
Requirements: **Node.js 20+**, **Rust (`rustup`)**, and OS build tools (see [`DESKTOP_BUILD.md`](DESKTOP_BUILD.md) for full details).

```powershell
# Windows (.exe NSIS + .msi)
powershell -ExecutionPolicy Bypass -File scripts/build-desktop.ps1
```

```bash
# macOS (Universal .dmg + .app) or Linux (.AppImage, .deb, .rpm)
chmod +x scripts/build-desktop.sh && ./scripts/build-desktop.sh
```

---

## Development

```bash
# Install dependencies (supports npm or bun)
bun install       # or: npm install

# Start web development server on http://localhost:3000
npm run dev

# Type-check with TypeScript
npm run lint

# Build offline production bundle (dist/)
npm run build

# Launch native desktop app in development mode (requires Rust)
npm run tauri:dev
```

---

## Automated Releases (GitHub Actions)

Two workflows are included under `.github/workflows/`:

1. **[`ci.yml`](.github/workflows/ci.yml)** — Runs on every push and pull request to `main`/`master`. Type-checks TypeScript, builds the offline bundle, and validates `cargo check` and `cargo clippy` in `src-tauri/`.
2. **[`release-desktop.yml`](.github/workflows/release-desktop.yml)** — Builds Windows, macOS Universal, and Linux installers in parallel across native runners, verifies semver tags, syncs `tauri.conf.json` & `Cargo.toml` versions, generates `SHA256SUMS.txt`, and publishes a single atomic GitHub Release.

To cut a release for all operating systems:
```bash
git tag v1.0.0
git push origin v1.0.0
```
Or open **Actions → Release Desktop Installers → Run workflow** to build specific platforms manually without pushing a tag.

> **Note:** Enable **Read and write permissions** under **Settings → Actions → General → Workflow permissions** so the release job can create GitHub Releases. Optional Apple/Tauri signing secrets are documented in [`DESKTOP_BUILD.md`](DESKTOP_BUILD.md).

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl+K` / `Ctrl+Shift+P` | Open Command Palette |
| `Ctrl+B` | Assemble program |
| `F5` | Run / Continue |
| `Shift+F5` | Stop / Reset CPU |
| `F11` | Step Into instruction |
| `F10` | Step Over call |
| `Shift+F11` | Step Back (Undo instruction) |
| `Ctrl+O` | Open `.asm`, `.s`, `.fasm`, or static `ELF64` file |
| `Ctrl+S` | Save current assembly source |

---

## GDB Console Commands

Switch the bottom panel to the **GDB** tab to drive the debugger via text commands:

| Command | Description |
| :--- | :--- |
| `help` | Show available commands |
| `info reg` / `regs` | Print all general-purpose registers and `RFLAGS` |
| `x/16bx <addr\|$reg\|sym>` | Examine bytes in hex + ASCII |
| `x/4gx <addr\|$reg\|sym>` | Examine 64-bit qwords |
| `set $rax = 0x42` | Patch a register live |
| `b <line>` / `del <line>` | Add or remove a breakpoint |
| `si` / `ni` / `sb` | Step in, step over, or step back |
| `c` / `r` / `reset` | Continue, run, or reset CPU |
| `clear` | Clear console history |

---

## Project Structure

```text
├── .github/workflows/
│   ├── ci.yml                   # Typecheck, offline web build, Rust & Clippy CI
│   └── release-desktop.yml      # Multi-OS Tauri v2 build & atomic GitHub Release
├── docs/screenshots/            # Real screenshots of the running application
├── public/                      # Offline app icons & SVG mark
├── scripts/                     # Local Windows/macOS/Linux build scripts
├── src/
│   ├── components/              # Editor, Registers, Memory/Heatmap, Console, Palette, Modals
│   ├── engine/
│   │   ├── preprocessor.ts      # NASM %macro, %rep, %define, %ifdef, %%local labels
│   │   ├── assembler.ts         # Multi-dialect x86-64 assembler
│   │   ├── emulator.ts          # Low-RAM VM, time-travel undo, heatmap, call stack profiler
│   │   ├── elf.ts               # ELF64 parser & static executable builder
│   │   ├── syscallsLinux.ts     # 374 Linux x86-64 syscalls
│   │   ├── syscallsWindows.ts   # 215 Windows NT x64 syscalls
│   │   └── examples.ts          # 9 built-in offline example programs
│   ├── hooks/                   # PWA install & offline status hooks
│   └── App.tsx                  # Main IDE workspace shell
├── src-tauri/                   # Tauri v2 native desktop wrapper & offline CSP config
└── DESKTOP_BUILD.md             # Local packaging & signing guide
```

---

## Contributing

Contributions, bug reports, and pull requests are welcome. Before opening a PR, please run:
```bash
npm run lint && npm run build
```

## License

Licensed under the **Apache-2.0** license.
