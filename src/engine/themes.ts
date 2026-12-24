export type ThemeTokenKey =
  | '--bg-canvas'
  | '--bg-surface'
  | '--bg-elevated'
  | '--bg-terminal'
  | '--bg-hover'
  | '--border-hairline'
  | '--text-primary'
  | '--text-secondary'
  | '--text-muted'
  | '--accent'
  | '--syn-instr'
  | '--syn-reg'
  | '--syn-num'
  | '--syn-label'
  | '--syn-dir'
  | '--syn-str'
  | '--syn-comment';

export type ThemeTokens = Record<ThemeTokenKey, string>;

export interface ThemeTokenMeta {
  key: ThemeTokenKey;
  label: string;
  group: 'syntax' | 'editor';
  sample?: string;
}

export interface ThemePreset {
  id: string;
  name: string;
  mode: 'dark' | 'light';
  tokens: ThemeTokens;
}

export interface CustomThemeState {
  presetId: string;
  /** Token overrides on top of the active base mode (dark/light) */
  tokens: Partial<ThemeTokens>;
  /** Whether custom tokens are actively applied */
  enabled: boolean;
}

export const CUSTOM_THEME_STORAGE_KEY = 'x64_playground_custom_theme_v1';

export const THEME_TOKEN_LIST: ThemeTokenMeta[] = [
  { key: '--syn-instr', label: 'Instructions', group: 'syntax', sample: 'mov' },
  { key: '--syn-reg', label: 'Registers', group: 'syntax', sample: 'rax' },
  { key: '--syn-num', label: 'Numbers & Hex', group: 'syntax', sample: '0x2a' },
  { key: '--syn-label', label: 'Labels', group: 'syntax', sample: '_start:' },
  { key: '--syn-dir', label: 'Directives', group: 'syntax', sample: 'section' },
  { key: '--syn-str', label: 'Strings', group: 'syntax', sample: '"Hello"' },
  { key: '--syn-comment', label: 'Comments', group: 'syntax', sample: '; note' },
  { key: '--bg-surface', label: 'Editor Surface', group: 'editor' },
  { key: '--bg-canvas', label: 'App Canvas', group: 'editor' },
  { key: '--bg-elevated', label: 'Toolbar & Gutter', group: 'editor' },
  { key: '--bg-terminal', label: 'Console Surface', group: 'editor' },
  { key: '--bg-hover', label: 'Hover Highlight', group: 'editor' },
  { key: '--border-hairline', label: 'Borders', group: 'editor' },
  { key: '--text-primary', label: 'Primary Text', group: 'editor' },
  { key: '--text-secondary', label: 'Secondary Text', group: 'editor' },
  { key: '--text-muted', label: 'Muted / Line #', group: 'editor' },
  { key: '--accent', label: 'Accent Color', group: 'editor' },
];

export const DEFAULT_DARK_TOKENS: ThemeTokens = {
  '--bg-canvas': '#181a1f',
  '--bg-surface': '#1f2228',
  '--bg-elevated': '#262930',
  '--bg-terminal': '#121417',
  '--bg-hover': '#30343e',
  '--border-hairline': '#343944',
  '--text-primary': '#dde1ea',
  '--text-secondary': '#a1a9b8',
  '--text-muted': '#707889',
  '--accent': '#4d88d6',
  '--syn-instr': '#7aa2d4',
  '--syn-reg': '#e0b977',
  '--syn-num': '#b493c9',
  '--syn-label': '#82b88a',
  '--syn-dir': '#cf7d85',
  '--syn-str': '#96c48a',
  '--syn-comment': '#6d7585',
};

export const DEFAULT_LIGHT_TOKENS: ThemeTokens = {
  '--bg-canvas': '#eef0f3',
  '--bg-surface': '#ffffff',
  '--bg-elevated': '#f5f6f8',
  '--bg-terminal': '#fafafa',
  '--bg-hover': '#e8ebf0',
  '--border-hairline': '#d4d8df',
  '--text-primary': '#111318',
  '--text-secondary': '#404652',
  '--text-muted': '#666e7d',
  '--accent': '#2563eb',
  '--syn-instr': '#0369a1',
  '--syn-reg': '#a16207',
  '--syn-num': '#6d28d9',
  '--syn-label': '#047857',
  '--syn-dir': '#be185d',
  '--syn-str': '#166534',
  '--syn-comment': '#6b7280',
};

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: 'default-dark',
    name: 'Default Dark',
    mode: 'dark',
    tokens: DEFAULT_DARK_TOKENS,
  },
  {
    id: 'default-light',
    name: 'Default Light',
    mode: 'light',
    tokens: DEFAULT_LIGHT_TOKENS,
  },
  {
    id: 'tokyo-night',
    name: 'Tokyo Night',
    mode: 'dark',
    tokens: {
      '--bg-canvas': '#16161e',
      '--bg-surface': '#1a1b26',
      '--bg-elevated': '#24283b',
      '--bg-terminal': '#12131a',
      '--bg-hover': '#2f3549',
      '--border-hairline': '#343b58',
      '--text-primary': '#c0caf5',
      '--text-secondary': '#9aa5ce',
      '--text-muted': '#565f89',
      '--accent': '#7aa2f7',
      '--syn-instr': '#7aa2f7',
      '--syn-reg': '#ff9e64',
      '--syn-num': '#bb9af7',
      '--syn-label': '#73daca',
      '--syn-dir': '#f7768e',
      '--syn-str': '#9ece6a',
      '--syn-comment': '#565f89',
    },
  },
  {
    id: 'monokai-pro',
    name: 'Monokai Pro',
    mode: 'dark',
    tokens: {
      '--bg-canvas': '#1e1f1c',
      '--bg-surface': '#272822',
      '--bg-elevated': '#2f312b',
      '--bg-terminal': '#191a17',
      '--bg-hover': '#3e3d32',
      '--border-hairline': '#49483e',
      '--text-primary': '#f8f8f2',
      '--text-secondary': '#cfcfc2',
      '--text-muted': '#75715e',
      '--accent': '#a6e22e',
      '--syn-instr': '#66d9ef',
      '--syn-reg': '#fd971f',
      '--syn-num': '#ae81ff',
      '--syn-label': '#a6e22e',
      '--syn-dir': '#f92672',
      '--syn-str': '#e6db74',
      '--syn-comment': '#75715e',
    },
  },
  {
    id: 'nord',
    name: 'Nord',
    mode: 'dark',
    tokens: {
      '--bg-canvas': '#242933',
      '--bg-surface': '#2e3440',
      '--bg-elevated': '#3b4252',
      '--bg-terminal': '#20242d',
      '--bg-hover': '#434c5e',
      '--border-hairline': '#4c566a',
      '--text-primary': '#eceff4',
      '--text-secondary': '#d8dee9',
      '--text-muted': '#7b88a1',
      '--accent': '#88c0d0',
      '--syn-instr': '#81a1c1',
      '--syn-reg': '#ebcb8b',
      '--syn-num': '#b48ead',
      '--syn-label': '#8fbcbb',
      '--syn-dir': '#bf616a',
      '--syn-str': '#a3be8c',
      '--syn-comment': '#6f7c91',
    },
  },
  {
    id: 'solarized-light',
    name: 'Solarized Light',
    mode: 'light',
    tokens: {
      '--bg-canvas': '#eee8d5',
      '--bg-surface': '#fdf6e3',
      '--bg-elevated': '#f5efdc',
      '--bg-terminal': '#f7f1de',
      '--bg-hover': '#e5dec9',
      '--border-hairline': '#d3cbb5',
      '--text-primary': '#073642',
      '--text-secondary': '#586e75',
      '--text-muted': '#93a1a1',
      '--accent': '#268bd2',
      '--syn-instr': '#268bd2',
      '--syn-reg': '#b58900',
      '--syn-num': '#6c71c4',
      '--syn-label': '#2aa198',
      '--syn-dir': '#d33682',
      '--syn-str': '#859900',
      '--syn-comment': '#93a1a1',
    },
  },
];

export const ALL_THEME_KEYS: ThemeTokenKey[] = THEME_TOKEN_LIST.map((t) => t.key);

export function isValidHexColor(value: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(value.trim());
}

function shiftHexLuminance(hex: string, delta: number): string {
  if (!isValidHexColor(hex)) return hex;
  const r = Math.min(255, Math.max(0, parseInt(hex.slice(1, 3), 16) + delta));
  const g = Math.min(255, Math.max(0, parseInt(hex.slice(3, 5), 16) + delta));
  const b = Math.min(255, Math.max(0, parseInt(hex.slice(5, 7), 16) + delta));
  const toHex = (n: number) => n.toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function getBaseTokensForMode(darkMode: boolean): ThemeTokens {
  return darkMode ? DEFAULT_DARK_TOKENS : DEFAULT_LIGHT_TOKENS;
}

export function applyThemeToDocument(
  root: HTMLElement,
  state: CustomThemeState,
  darkMode: boolean,
): void {
  if (!state.enabled) {
    for (const key of ALL_THEME_KEYS) {
      root.style.removeProperty(key);
    }
    root.style.removeProperty('--accent-hover');
    return;
  }

  for (const key of ALL_THEME_KEYS) {
    const val = state.tokens[key];
    if (val && isValidHexColor(val)) {
      root.style.setProperty(key, val);
    } else {
      root.style.removeProperty(key);
    }
  }

  const accent = state.tokens['--accent'];
  if (accent && isValidHexColor(accent)) {
    const hover = shiftHexLuminance(accent, darkMode ? 22 : -22);
    root.style.setProperty('--accent-hover', hover);
  } else {
    root.style.removeProperty('--accent-hover');
  }
}

export function loadSavedCustomTheme(): CustomThemeState {
  try {
    const raw = localStorage.getItem(CUSTOM_THEME_STORAGE_KEY);
    if (!raw) {
      return { presetId: 'default-dark', tokens: {}, enabled: false };
    }
    const parsed = JSON.parse(raw) as Partial<CustomThemeState>;
    const cleanTokens: Partial<ThemeTokens> = {};
    if (parsed.tokens && typeof parsed.tokens === 'object') {
      for (const key of ALL_THEME_KEYS) {
        const val = parsed.tokens[key];
        if (typeof val === 'string' && isValidHexColor(val)) {
          cleanTokens[key] = val.toLowerCase();
        }
      }
    }
    return {
      presetId: typeof parsed.presetId === 'string' ? parsed.presetId : 'custom',
      tokens: cleanTokens,
      enabled: Boolean(parsed.enabled) && Object.keys(cleanTokens).length > 0,
    };
  } catch {
    return { presetId: 'default-dark', tokens: {}, enabled: false };
  }
}

export function parseImportedThemeJson(json: string): {
  presetId: string;
  mode?: 'dark' | 'light';
  tokens: Partial<ThemeTokens>;
} | null {
  try {
    const parsed = JSON.parse(json) as {
      name?: string;
      presetId?: string;
      mode?: 'dark' | 'light';
      tokens?: Record<string, unknown>;
    };
    const source = parsed.tokens && typeof parsed.tokens === 'object' ? parsed.tokens : parsed;
    const cleanTokens: Partial<ThemeTokens> = {};
    for (const key of ALL_THEME_KEYS) {
      const val = (source as Record<string, unknown>)[key];
      if (typeof val === 'string' && isValidHexColor(val)) {
        cleanTokens[key] = val.toLowerCase();
      }
    }
    if (Object.keys(cleanTokens).length === 0) return null;
    return {
      presetId: parsed.presetId || 'custom',
      mode: parsed.mode === 'light' || parsed.mode === 'dark' ? parsed.mode : undefined,
      tokens: cleanTokens,
    };
  } catch {
    return null;
  }
}
