import { useCallback, useEffect, useState } from 'react';
import { AssemblerDialect } from '../engine/types';

interface TauriInternals {
  invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

interface TauriWindow extends Window {
  __TAURI_INTERNALS__?: TauriInternals;
}

export interface NativeFilePayload {
  name: string;
  path: string;
  content: string;
}

export interface UpdateCheckState {
  status: 'idle' | 'checking' | 'up_to_date' | 'available' | 'error';
  latestVersion?: string;
  url?: string;
  message?: string;
}

export interface RecentFile {
  name: string;
  dialect: AssemblerDialect;
  code: string;
  openedAt: number;
}

export const CURRENT_APP_VERSION = '1.1.0';
const RECENT_FILES_KEY = 'x64_playground_recent_v1';
const MAX_RECENT_FILES = 8;

function getTauriInvoke(): TauriInternals['invoke'] | null {
  if (typeof window === 'undefined') return null;
  const internals = (window as TauriWindow).__TAURI_INTERNALS__;
  return internals && typeof internals.invoke === 'function' ? internals.invoke.bind(internals) : null;
}

function loadRecentFiles(): RecentFile[] {
  try {
    const raw = localStorage.getItem(RECENT_FILES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as RecentFile[];
    if (Array.isArray(parsed)) {
      return parsed
        .filter((r) => r && typeof r.name === 'string' && typeof r.code === 'string')
        .slice(0, MAX_RECENT_FILES);
    }
  } catch {
    // ignore storage errors
  }
  return [];
}

export function useDesktopBridge() {
  const [isTauri, setIsTauri] = useState(false);
  const [updateState, setUpdateState] = useState<UpdateCheckState>({ status: 'idle' });
  const [recentFiles, setRecentFiles] = useState<RecentFile[]>(loadRecentFiles);
  const [launchFiles, setLaunchFiles] = useState<NativeFilePayload[]>([]);

  useEffect(() => {
    const invoke = getTauriInvoke();
    setIsTauri(Boolean(invoke));
    if (!invoke) return;
    invoke<string[][]>('get_launch_files')
      .then((items) => {
        if (!Array.isArray(items) || items.length === 0) return;
        const parsed: NativeFilePayload[] = items
          .filter((row) => Array.isArray(row) && row.length >= 3)
          .map(([name, path, content]) => ({ name, path, content }));
        if (parsed.length > 0) setLaunchFiles(parsed);
      })
      .catch(() => {
        // ignore if command unavailable in dev preview
      });
  }, []);

  const clearLaunchFiles = useCallback(() => setLaunchFiles([]), []);

  const openNativeFile = useCallback(async (): Promise<NativeFilePayload | null> => {
    const invoke = getTauriInvoke();
    if (!invoke) return null;
    try {
      const triplet = await invoke<string[] | null>('open_native_file_dialog');
      if (!triplet || triplet.length < 3) return null;
      return { name: triplet[0], path: triplet[1], content: triplet[2] };
    } catch {
      return null;
    }
  }, []);

  const saveNativeFile = useCallback(
    async (defaultName: string, content: string): Promise<string | null> => {
      const invoke = getTauriInvoke();
      if (!invoke) return null;
      try {
        return await invoke<string | null>('save_native_file_dialog', {
          defaultName,
          content,
        });
      } catch {
        return null;
      }
    },
    [],
  );

  const gdbRemoteSend = useCallback(
    async (host: string, port: number, payload: string): Promise<string> => {
      const invoke = getTauriInvoke();
      if (!invoke) throw new Error('Direct TCP GDB requires the native desktop app (or use a WebSocket bridge like websockify).');
      return invoke<string>('gdb_remote_send', { host, port, payload });
    },
    [],
  );

  const recordRecentFile = useCallback((name: string, dialect: AssemblerDialect, code: string) => {
    setRecentFiles((prev) => {
      const next: RecentFile[] = [
        { name, dialect, code, openedAt: Date.now() },
        ...prev.filter((item) => item.name !== name),
      ].slice(0, MAX_RECENT_FILES);
      try {
        localStorage.setItem(RECENT_FILES_KEY, JSON.stringify(next));
      } catch {
        // ignore quota errors
      }
      return next;
    });
  }, []);

  const clearRecentFiles = useCallback(() => {
    setRecentFiles([]);
    try {
      localStorage.removeItem(RECENT_FILES_KEY);
    } catch {
      // ignore
    }
  }, []);

  /**
   * Optional manual update check against GitHub Releases (never called automatically offline).
   */
  const checkForUpdates = useCallback(async (repoSlug?: string) => {
    if (!navigator.onLine) {
      setUpdateState({
        status: 'error',
        message: 'You are currently offline. Reconnect to check for newer desktop installers.',
      });
      return;
    }
    const repo = repoSlug?.trim();
    if (!repo) {
      setUpdateState({
        status: 'up_to_date',
        latestVersion: CURRENT_APP_VERSION,
        message: `Running v${CURRENT_APP_VERSION}. Configure your GitHub repo slug in DesktopBuildModal or Releases to enable online update checks.`,
      });
      return;
    }
    setUpdateState({ status: 'checking' });
    try {
      const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { tag_name?: string; html_url?: string };
      const latest = (data.tag_name ?? '').replace(/^v/i, '');
      if (latest && latest !== CURRENT_APP_VERSION) {
        setUpdateState({
          status: 'available',
          latestVersion: latest,
          url: data.html_url,
          message: `Version ${latest} is available on GitHub Releases.`,
        });
      } else {
        setUpdateState({
          status: 'up_to_date',
          latestVersion: CURRENT_APP_VERSION,
          message: `You are on the latest version (v${CURRENT_APP_VERSION}).`,
        });
      }
    } catch (err) {
      setUpdateState({
        status: 'error',
        message: err instanceof Error ? err.message : 'Update check failed.',
      });
    }
  }, []);

  return {
    isTauri,
    launchFiles,
    clearLaunchFiles,
    openNativeFile,
    saveNativeFile,
    gdbRemoteSend,
    updateState,
    checkForUpdates,
    dismissUpdateState: () => setUpdateState({ status: 'idle' }),
    recentFiles,
    recordRecentFile,
    clearRecentFiles,
  };
}
