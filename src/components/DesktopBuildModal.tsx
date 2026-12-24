import React, { useState } from 'react';
import { X, Copy, Check, Download, Monitor, Laptop, Terminal, RefreshCw } from 'lucide-react';
import { BUILD_INFO, CURRENT_APP_VERSION, UpdateCheckState } from '../hooks/useDesktopBridge';

interface DesktopBuildModalProps {
  open: boolean;
  onClose: () => void;
  canInstallPWA: boolean;
  onInstallPWA: () => void;
  isTauri?: boolean;
  rustBuildInfo?: { version: string; fingerprint: string } | null;
  updateState?: UpdateCheckState;
  onCheckUpdates?: (repoSlug?: string) => void;
}

type OsTab = 'windows' | 'macos' | 'linux';

const BUILD_COMMANDS: Record<OsTab, { title: string; outputs: string; prerequisites: string; command: string }> = {
  windows: {
    title: 'Windows Executable & Installer (.exe / .msi)',
    outputs: `x86-64 Playground_${CURRENT_APP_VERSION}_x64-setup.exe (NSIS) · .msi (WiX) · Portable .exe`,
    prerequisites: 'Node.js 20+, Rust (rustup), Visual Studio C++ Build Tools (WebView2 is preinstalled on Windows 10/11).',
    command: 'npm install && npm run tauri:build:win',
  },
  macos: {
    title: 'macOS App & Disk Image (.dmg / .app)',
    outputs: `x86-64 Playground_${CURRENT_APP_VERSION}_universal.dmg · .app bundle (Apple Silicon & Intel)`,
    prerequisites: 'Node.js 20+, Rust (rustup), Xcode Command Line Tools (xcode-select --install).',
    command: 'npm install && npm run tauri:build:mac',
  },
  linux: {
    title: 'Linux Packages (.AppImage / .deb / .rpm)',
    outputs: `x86-64-playground_${CURRENT_APP_VERSION}_amd64.AppImage · .deb · .rpm`,
    prerequisites: 'Node.js 20+, Rust (rustup), libwebkit2gtk-4.1-dev, build-essential, librsvg2-dev.',
    command: 'npm install && npm run tauri:build:linux',
  },
};

export const DesktopBuildModal: React.FC<DesktopBuildModalProps> = ({
  open,
  onClose,
  canInstallPWA,
  onInstallPWA,
  isTauri,
  rustBuildInfo,
  updateState,
  onCheckUpdates,
}) => {
  const [osTab, setOsTab] = useState<OsTab>('windows');
  const [copied, setCopied] = useState(false);
  const [repoSlug, setRepoSlug] = useState('');

  if (!open) return null;

  const current = BUILD_COMMANDS[osTab];

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="desktop-build-title"
    >
      <div className="w-full max-w-2xl overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-5 py-3.5">
          <div>
            <h2 id="desktop-build-title" className="text-base font-semibold text-[var(--text-primary)]">
              Offline Desktop Installers (Windows, macOS, Linux)
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Powered by Tauri v2 using native OS WebViews — zero bundled Chromium, ~4–8 MB installer, minimal RAM.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-4 p-5 text-sm">
          {/* Option 1: Instant install via PWA */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3.5">
            <div>
              <div className="text-xs font-semibold text-[var(--text-primary)]">
                Instant Offline Install (Standalone App Window)
              </div>
              <div className="mt-0.5 text-xs text-[var(--text-muted)]">
                Install right now on Windows, macOS, or Linux via Chrome / Edge — works 100% offline with cached assets and fonts.
              </div>
            </div>
            {canInstallPWA ? (
              <button
                type="button"
                onClick={onInstallPWA}
                className="inline-flex items-center gap-1.5 rounded bg-[var(--accent)] px-3.5 py-2 text-xs font-medium text-white hover:bg-[var(--accent-hover)] whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Install Now
              </button>
            ) : (
              <span className="text-xs text-[var(--text-muted)]">
                Use browser menu → Install app
              </span>
            )}
          </div>

          {/* Option 2: Native Tauri v2 installers */}
          <div>
            <div className="mb-2.5 flex items-center gap-1 border-b border-[var(--border-hairline)]">
              {[
                { id: 'windows' as OsTab, label: 'Windows', icon: Monitor },
                { id: 'macos' as OsTab, label: 'macOS', icon: Laptop },
                { id: 'linux' as OsTab, label: 'Linux', icon: Terminal },
              ].map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setOsTab(id)}
                  className={`inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                    osTab === id
                      ? 'border-[var(--accent)] text-[var(--text-primary)]'
                      : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </button>
              ))}
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <div className="font-semibold text-[var(--text-primary)]">{current.title}</div>
                <div className="mt-1 font-mono text-[var(--syn-label)]">{current.outputs}</div>
              </div>
              <div className="text-[var(--text-secondary)]">
                <span className="font-medium text-[var(--text-primary)]">Requirements: </span>
                {current.prerequisites}
              </div>
              <div className="flex items-center justify-between gap-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-xs text-[var(--text-primary)]">
                <code className="overflow-x-auto">{current.command}</code>
                <button
                  type="button"
                  onClick={() => handleCopy(current.command)}
                  className="inline-flex shrink-0 items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">
                Cross-platform build configs are included in <code className="font-mono">src-tauri/</code>, helper scripts in <code className="font-mono">scripts/</code>, and an automated Windows/macOS/Linux release workflow in <code className="font-mono">.github/workflows/release-desktop.yml</code>.
              </div>
            </div>
          </div>

          {/* File associations + optional manual update check */}
          <div className="space-y-2.5 border-t border-[var(--border-hairline)] pt-3 text-xs">
            <div className="text-[11px] text-[var(--text-muted)]">
              Native installers register OS file associations for <code className="font-mono">.asm</code>, <code className="font-mono">.nasm</code>, <code className="font-mono">.s</code>, <code className="font-mono">.fasm</code>, and <code className="font-mono">.elf</code> files{isTauri ? ' (running in Tauri desktop shell).' : '.'}
            </div>
            {onCheckUpdates && (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={repoSlug}
                  onChange={(e) => setRepoSlug(e.target.value)}
                  placeholder="owner/repo (optional GitHub Releases check)"
                  className="h-7 min-w-[210px] flex-1 border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 font-mono text-[11px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
                />
                <button
                  type="button"
                  onClick={() => onCheckUpdates(repoSlug)}
                  disabled={updateState?.status === 'checking'}
                  className="inline-flex h-7 items-center gap-1.5 border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw className={`h-3 w-3 ${updateState?.status === 'checking' ? 'animate-spin' : ''}`} />
                  Check Updates (v{CURRENT_APP_VERSION})
                </button>
              </div>
            )}
            <div className="grid grid-cols-3 gap-3 pt-1">
              <div>
                <div className="text-[var(--text-muted)]">Installer Size</div>
                <div className="mt-0.5 font-mono font-semibold text-[var(--text-primary)] tabular-nums">
                  ~4 – 8 MB
                </div>
              </div>
              <div>
                <div className="text-[var(--text-muted)]">Idle RAM (Tauri)</div>
                <div className="mt-0.5 font-mono font-semibold text-[var(--text-primary)] tabular-nums">
                  ~25 – 45 MB
                </div>
              </div>
              <div>
                <div className="text-[var(--text-muted)]">Network Required</div>
                <div className="mt-0.5 font-mono font-semibold text-[var(--state-ok)]">
                  None (100% Offline)
                </div>
              </div>
            </div>
            <div className="border-t border-[var(--border-hairline)] pt-2.5 text-[11px] text-[var(--text-muted)] font-mono flex flex-wrap items-center gap-x-3 gap-y-1">
              <span title={`Full commit: ${BUILD_INFO.sha}`}>
                Build: <strong className="text-[var(--text-primary)]">v{BUILD_INFO.version}</strong> ({BUILD_INFO.tag} · {BUILD_INFO.shortSha})
              </span>
              <span>Target: {BUILD_INFO.target}</span>
              {rustBuildInfo && (
                <span title={`Full frontend fingerprint: ${rustBuildInfo.fingerprint}`}>
                  Shell: v{rustBuildInfo.version} ({rustBuildInfo.fingerprint.slice(0, 8)})
                </span>
              )}
              {BUILD_INFO.builtAt && <span>Built: {BUILD_INFO.builtAt}</span>}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
