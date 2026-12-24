import React, { useRef, useState } from 'react';
import { Palette, X, RotateCcw, Download, Upload, Sun, Moon } from 'lucide-react';
import {
  CustomThemeState,
  THEME_PRESETS,
  THEME_TOKEN_LIST,
  ThemePreset,
  ThemeTokenKey,
  getBaseTokensForMode,
  isValidHexColor,
  parseImportedThemeJson,
} from '../engine/themes';
import { BUILD_INFO } from '../hooks/useDesktopBridge';

interface ThemeSettingsModalProps {
  open: boolean;
  onClose: () => void;
  darkMode: boolean;
  onToggleDarkMode: (dark: boolean) => void;
  customTheme: CustomThemeState;
  onChangeTheme: (next: CustomThemeState) => void;
}

export const ThemeSettingsModal: React.FC<ThemeSettingsModalProps> = ({
  open,
  onClose,
  darkMode,
  onToggleDarkMode,
  customTheme,
  onChangeTheme,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [hexDrafts, setHexDrafts] = useState<Partial<Record<ThemeTokenKey, string>>>({});

  if (!open) return null;

  const baseTokens = getBaseTokensForMode(darkMode);
  const effectiveValue = (key: ThemeTokenKey): string =>
    (customTheme.enabled && customTheme.tokens[key]) || baseTokens[key];

  const handleSelectPreset = (preset: ThemePreset) => {
    setImportError(null);
    setHexDrafts({});
    onToggleDarkMode(preset.mode === 'dark');
    if (preset.id === 'default-dark' || preset.id === 'default-light') {
      onChangeTheme({ presetId: preset.id, tokens: {}, enabled: false });
    } else {
      onChangeTheme({
        presetId: preset.id,
        tokens: { ...preset.tokens },
        enabled: true,
      });
    }
  };

  const handleTokenColor = (key: ThemeTokenKey, hex: string) => {
    const normalized = hex.trim().toLowerCase();
    setHexDrafts((prev) => ({ ...prev, [key]: normalized }));
    if (!isValidHexColor(normalized)) return;
    setImportError(null);
    onChangeTheme({
      presetId: 'custom',
      enabled: true,
      tokens: {
        ...(customTheme.enabled ? customTheme.tokens : {}),
        [key]: normalized,
      },
    });
  };

  const handleResetToken = (key: ThemeTokenKey) => {
    setHexDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    const nextTokens = { ...customTheme.tokens };
    delete nextTokens[key];
    const hasAny = Object.keys(nextTokens).length > 0;
    onChangeTheme({
      presetId: hasAny ? 'custom' : darkMode ? 'default-dark' : 'default-light',
      tokens: nextTokens,
      enabled: hasAny,
    });
  };

  const handleResetAll = () => {
    setHexDrafts({});
    setImportError(null);
    onChangeTheme({
      presetId: darkMode ? 'default-dark' : 'default-light',
      tokens: {},
      enabled: false,
    });
  };

  const handleExport = () => {
    const resolved: Record<string, string> = {};
    for (const item of THEME_TOKEN_LIST) {
      resolved[item.key] = effectiveValue(item.key);
    }
    const payload = {
      name: `x86-64 Playground Theme (${customTheme.presetId})`,
      presetId: customTheme.presetId,
      mode: darkMode ? 'dark' : 'light',
      tokens: resolved,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2) + '\n'], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `x64-theme-${customTheme.presetId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseImportedThemeJson(text);
      if (!parsed) {
        setImportError('Invalid theme JSON. Expected #rrggbb color values for theme tokens.');
        return;
      }
      setImportError(null);
      setHexDrafts({});
      if (parsed.mode) onToggleDarkMode(parsed.mode === 'dark');
      onChangeTheme({
        presetId: parsed.presetId,
        tokens: parsed.tokens,
        enabled: true,
      });
    } catch {
      setImportError('Could not read the selected theme file.');
    }
  };

  const syntaxTokens = THEME_TOKEN_LIST.filter((t) => t.group === 'syntax');
  const editorTokens = THEME_TOKEN_LIST.filter((t) => t.group === 'editor');

  const renderTokenRow = (item: (typeof THEME_TOKEN_LIST)[number]) => {
    const current = effectiveValue(item.key);
    const draft = hexDrafts[item.key];
    const displayVal = draft ?? current;
    const isInvalid = draft !== undefined && !isValidHexColor(draft);
    const isOverridden = customTheme.enabled && Boolean(customTheme.tokens[item.key]);

    return (
      <div
        key={item.key}
        className="flex items-center justify-between gap-2 py-1.5"
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-xs text-[var(--text-primary)]">
            <span className="truncate">{item.label}</span>
            {item.sample && (
              <span
                className="font-mono text-[10.5px] opacity-90"
                style={{ color: current }}
              >
                {item.sample}
              </span>
            )}
          </div>
          <div className="font-mono text-[10px] text-[var(--text-muted)]">{item.key}</div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <input
            type="color"
            aria-label={`${item.label} color`}
            value={isValidHexColor(current) ? current : '#4d88d6'}
            onChange={(e) => handleTokenColor(item.key, e.target.value)}
            className="h-6 w-7 cursor-pointer border border-[var(--border-hairline)] bg-transparent p-0"
          />
          <input
            type="text"
            aria-label={`${item.label} hex`}
            value={displayVal}
            onChange={(e) => handleTokenColor(item.key, e.target.value)}
            onBlur={() =>
              setHexDrafts((prev) => {
                const next = { ...prev };
                delete next[item.key];
                return next;
              })
            }
            maxLength={7}
            className={`h-6 w-[74px] border bg-[var(--bg-terminal)] px-1.5 font-mono text-[11px] text-[var(--text-primary)] outline-none ${
              isInvalid
                ? 'border-[var(--state-err)]'
                : 'border-[var(--border-hairline)] focus:border-[var(--accent)]'
            }`}
          />
          <button
            type="button"
            disabled={!isOverridden}
            onClick={() => handleResetToken(item.key)}
            title="Reset token to default"
            className="inline-flex h-6 w-6 items-center justify-center text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-25"
          >
            <RotateCcw className="h-3 w-3" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="theme-settings-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-xl">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-4 py-2.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <Palette className="h-4 w-4 text-[var(--accent)]" />
            <span id="theme-settings-title">Theme &amp; Syntax Color Editor</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close theme settings"
            className="p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto p-4 space-y-4">
          {/* Base Mode + Presets */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Base Mode &amp; Presets
              </div>
              <div className="inline-flex border border-[var(--border-hairline)] bg-[var(--bg-elevated)]">
                <button
                  type="button"
                  onClick={() => onToggleDarkMode(true)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] ${
                    darkMode
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <Moon className="h-3 w-3" />
                  Dark
                </button>
                <button
                  type="button"
                  onClick={() => onToggleDarkMode(false)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] ${
                    !darkMode
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <Sun className="h-3 w-3" />
                  Light
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
              {THEME_PRESETS.map((preset) => {
                const active = customTheme.presetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleSelectPreset(preset)}
                    className={`flex items-center justify-between gap-2 border px-2.5 py-1.5 text-left text-xs transition-colors ${
                      active
                        ? 'border-[var(--accent)] bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)]/50 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <span className="truncate">{preset.name}</span>
                    <span className="flex shrink-0 items-center gap-0.5">
                      {[
                        preset.tokens['--bg-surface'],
                        preset.tokens['--syn-instr'],
                        preset.tokens['--syn-reg'],
                        preset.tokens['--syn-label'],
                      ].map((hex, idx) => (
                        <span
                          key={idx}
                          className="h-2.5 w-2.5 border border-black/20"
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Live Syntax Preview */}
          <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-1 text-[10.5px] font-mono text-[var(--text-muted)]">
              <span>Live Preview — main.asm</span>
              <span>{customTheme.enabled ? `Preset: ${customTheme.presetId}` : 'Default'}</span>
            </div>
            <pre className="overflow-x-auto p-3 font-mono text-[12px] leading-[19px]">
              <span style={{ color: 'var(--syn-comment)' }}>; Quick preview of your active palette</span>
              {'\n'}
              <span style={{ color: 'var(--syn-dir)' }}>section .data</span>
              {'\n  '}
              <span style={{ color: 'var(--syn-label)' }}>msg</span>{' '}
              <span style={{ color: 'var(--syn-dir)' }}>db</span>{' '}
              <span style={{ color: 'var(--syn-str)' }}>&quot;Hello, x86-64!&quot;</span>,{' '}
              <span style={{ color: 'var(--syn-num)' }}>0x0a</span>
              {'\n'}
              <span style={{ color: 'var(--syn-dir)' }}>section .text</span>
              {'\n'}
              <span style={{ color: 'var(--syn-label)', fontWeight: 600 }}>_start:</span>
              {'\n  '}
              <span style={{ color: 'var(--syn-instr)', fontWeight: 500 }}>mov</span>{' '}
              <span style={{ color: 'var(--syn-reg)' }}>rax</span>,{' '}
              <span style={{ color: 'var(--syn-num)' }}>1</span>
              {'          '}
              <span style={{ color: 'var(--syn-comment)' }}>; sys_write</span>
              {'\n  '}
              <span style={{ color: 'var(--syn-instr)', fontWeight: 500 }}>lea</span>{' '}
              <span style={{ color: 'var(--syn-reg)' }}>rsi</span>, [
              <span style={{ color: 'var(--syn-label)' }}>msg</span>]
              {'\n  '}
              <span style={{ color: 'var(--syn-instr)', fontWeight: 500 }}>syscall</span>
            </pre>
          </div>

          {importError && (
            <div className="border border-[var(--state-err)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--state-err)]">
              {importError}
            </div>
          )}

          {/* Color Token Controls */}
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <div>
              <div className="mb-1 border-b border-[var(--border-hairline)] pb-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Syntax Highlighting
              </div>
              <div className="divide-y divide-[var(--border-hairline)]/60">
                {syntaxTokens.map(renderTokenRow)}
              </div>
            </div>
            <div>
              <div className="mb-1 border-b border-[var(--border-hairline)] pb-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Editor &amp; UI Palette
              </div>
              <div className="divide-y divide-[var(--border-hairline)]/60">
                {editorTokens.map(renderTokenRow)}
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleResetAll}
              className="inline-flex h-7 items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <RotateCcw className="h-3 w-3" />
              Reset All
            </button>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex h-7 items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Upload className="h-3 w-3" />
              Import JSON
            </button>
            <button
              type="button"
              onClick={handleExport}
              className="inline-flex h-7 items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Download className="h-3 w-3" />
              Export JSON
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              onChange={handleImportFile}
              className="hidden"
            />
          </div>
          <div className="flex items-center gap-3">
            <span
              className="hidden sm:inline font-mono text-[10.5px] text-[var(--text-muted)]"
              title={`Commit ${BUILD_INFO.sha}`}
            >
              v{BUILD_INFO.version} · {BUILD_INFO.shortSha}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="h-7 bg-[var(--accent)] px-3.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
