/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface AppBuildInfo {
  version: string;
  sha: string;
  shortSha: string;
  tag: string;
  builtAt: string;
  target: 'tauri' | 'web';
}

declare const __BUILD_INFO__: AppBuildInfo;
