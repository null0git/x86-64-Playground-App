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

### Multi-Dialect Assembler, Real x86 Encoder & 16/32/64-bit Modes
- Supports **NASM**, **GAS (Intel)**, **GAS (AT&T)**, and **FASM** syntax across **64-bit x86-64**, **32-bit `i386`** (`int 0x80`), and **16-bit Real Mode** (`org 0x7c00`, `cli`/`sti`/`lodsb`, BIOS `int 0x10`/`int 0x16`).
- Strict assembler validation with live red squiggles/errors, typo suggestions (`mvo` → `mov`), operand legality checks, and dirty-source rebuild guards.
- Real **Prefix/VEX · REX · Opcode · ModR/M · SIB · Disp · Imm** machine-code encoder with interactive bitfield inspection in the **Encode** tab and an Agner-Fog-inspired cycle estimator.
- Full NASM-style preprocessor engine with `%include` across tabs, `%macro`/`%endmacro`, `%%local` labels, `%rep`/`%endrep`, `%define`, `%assign`, `%undef`, and conditional assembly.
- **13 built-in offline example programs** including a 16-bit bootloader (`0x7c00`), a GUI RGBA framebuffer demo (`0x500000`), VFS + AVX2, macros, recursion, and multi-dialect examples.

### Smart Editor, Autocomplete & Time-Travel Debugging
- **Autocomplete (`Ctrl+Space`)** for mnemonics, registers, directives, labels, `%macro` names, and symbols, plus inline **`syscall` / `int 0x80` / `int 0x10` / `int 0x16` signature hints** and live register previews.
- **Inline Ghost Execution Annotations** beside the active line (`; rax → 0x2a  ZF=1`).
- Go-to-Definition (`Ctrl+Click`), symbol rename (`F2`), execution minimap, coverage gutter, **Run to Cursor (`Ctrl+F10`)**, conditional breakpoints, and read/write **data watchpoints**.
- **Run (`F5`)**, **Step Into (`F11`)**, **Step Over (`F10`)**, **Step Back / Undo (`Shift+F11`)**, timeline scrubber, **Reset (`Shift+F5`)**, and built-in **GDB** console.

### Virtual GUI Display & VGA Text Console
- **Display** tab renders a live **160×100 RGBA pixel framebuffer (`0x500000`)** with PNG export and an **80×25 VGA text console (`0xB8000`)** — working identically on **Windows, macOS, Linux, and the web**.
- Framebuffer writes bypass heatmap/delta tracking so tight graphics loops execute rapidly with minimal RAM.

### Memory Protections, Benchmarks, Trace Diff & Calculator
- **Memory Protections & Fault Simulator** (Shield button): toggles for **NX**, **Read-Only `.text`**, **Stack Smashing Guard (shadow return check)**, **ASLR**, and **Unaligned Access Warnings**, reporting crisp `SIGSEGV` / `SIGABRT` / `SIGFPE` faults.
- **Encode**, **CFG**, **Memory** (live heatmap, snapshot diff, byte patching & undo, shellcode export as hex/C/Python), **Stack** (System V vs. Win64 ABI), **Bits** (clickable 8/16/32/64-bit & IEEE-754 calculator + ALU flag preview), **Bench** (Run A vs. Run B cycle/instruction/byte comparison + pinned **Trace Diff** & `.json`/`.csv` export), **Trace**, **VFS** (`open`/`read`/`write`/`lseek`/`close`/`brk`/`mmap`), **Tests** (inline regression runner), **Macros**, and **ELF64** tabs.

### Project Bundles, HTML Reports & Native Desktop Integration
- Save or restore an entire workspace (tabs, `%include` files, VFS files, watches, watchpoints, protections) as a single **`.x64proj` bundle**.
- Export self-contained **interactive HTML debug reports** or plain-text session dumps.
- Packaged with **Tauri v2** using **native OS Open/Save dialogs** (WinForms on Windows, `osascript` on macOS, `zenity`/`kdialog` on Linux) and **CLI / double-click file launch** for `.asm`, `.s`, `.nasm`, `.inc`, and `.x64proj` files.

### Complete Offline Syscall & ABI Reference
- **374 Linux x86-64 syscalls** and **215 Windows NT x64 (`ntdll.dll`) syscalls** with search, registers, and copyable stubs.
- Side-by-side **System V AMD64 vs. Windows x64 ABI** calling convention guide and **RFLAGS** reference.

### Desktop Workstation UX
- Keyboard-driven **Command Palette** (`Ctrl+K` / `Ctrl+Shift+P`), **Dark / Light** themes, resizable split panes, chunked Vite build for faster cold start, and offline PWA + `localStorage` persistence.

---

## Screenshots

> The real captured screenshots below show the core IDE layout and reference panels. To refresh them locally with the newest tabs (`Encode`, `Display`, `Bits`, `Bench`), run the app with `npm run dev` and capture screenshots in your browser or Playwright.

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
| `Ctrl+Space` | Trigger autocomplete popup |
| `Ctrl+B` | Assemble program |
| `F5` | Run / Continue |
| `Shift+F5` | Stop / Reset CPU |
| `F11` | Step Into instruction |
| `F10` | Step Over call |
| `Ctrl+F10` | Run to Cursor |
| `Shift+F11` | Step Back (Undo instruction) |
| `Ctrl+Shift+T` | Run inline test assertions |
| `F2` | Rename symbol across file |
| `Ctrl+Click` | Go to label / macro definition |
| `Ctrl+O` | Open `.asm`, `.s`, `.fasm`, `.inc`, `.x64proj`, or `ELF64` file |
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
| `b <line> [if <cond>]` / `del <line>` | Add (optionally conditional) or remove a breakpoint |
| `si` / `ni` / `sb` / `sf` | Step in, over, back, or forward |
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
│   ├── components/              # Editor, Registers, Memory/Heatmap, Encode, Display, Bits, Bench, CFG, VFS, Tests, Console, Modals
│   ├── engine/
│   │   ├── preprocessor.ts      # NASM %macro, %rep, %include, %define, %ifdef, %%local labels
│   │   ├── encoder.ts           # Real x86-64/32/16 REX/ModR/M/SIB/VEX encoder & cycle estimator
│   │   ├── assembler.ts         # Multi-dialect x86-64/32/16 assembler with strict validation
│   │   ├── autocomplete.ts      # Symbol/mnemonic/register completion & syscall/BIOS hints
│   │   ├── bundle.ts            # .x64proj bundle serializer, CSV trace, & HTML report builder
│   │   ├── emulator.ts          # Low-RAM VM, protections, VFS, framebuffer/VGA, trace recorder
│   │   ├── elf.ts               # ELF64 parser & static executable builder
│   │   ├── syscallsLinux.ts     # 374 Linux x86-64 syscalls
│   │   ├── syscallsWindows.ts   # 215 Windows NT x64 syscalls
│   │   └── examples.ts          # 13 built-in offline example programs
│   ├── hooks/                   # Tauri native dialogs/CLI bridge & PWA offline hooks
│   └── App.tsx                  # Main IDE workspace shell
├── src-tauri/                   # Tauri v2 native wrapper, OS dialogs, CLI launch & offline CSP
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
