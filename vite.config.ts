import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import {execSync} from 'child_process';
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));

const KILLSWITCH_SW = `// X64_TAURI_SW_KILLSWITCH
// Replaces any previously cached Workbox Service Worker in native Tauri WebViews.
// Clears old CacheStorage entries and unregisters itself without touching localStorage.
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    } catch {
      // ignore CacheStorage cleanup errors
    }
    try {
      await self.registration.unregister();
    } catch {
      // ignore unregister errors
    }
    try {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clients) {
        await client.navigate(client.url);
      }
    } catch {
      // ignore navigation errors
    }
  })());
});
`;

function tryGit(cmd: string): string {
  try {
    return execSync(cmd, {stdio: ['ignore', 'pipe', 'ignore']}).toString().trim();
  } catch {
    return '';
  }
}

function resolveBuildInfo(isTauriBuild: boolean) {
  const pkgPath = path.resolve(ROOT_DIR, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {version?: string};
  const version = process.env.VITE_BUILD_VERSION?.trim() || pkg.version || '0.0.0';
  const sha = process.env.VITE_BUILD_SHA?.trim() || tryGit('git rev-parse HEAD') || 'local';
  const shortSha = sha === 'local' ? 'local' : sha.slice(0, 7);
  const tag =
    process.env.VITE_BUILD_TAG?.trim() ||
    tryGit('git describe --tags --exact-match') ||
    'dev';
  const builtAt = process.env.VITE_BUILD_TIME?.trim() || new Date().toISOString();
  const target: 'tauri' | 'web' = isTauriBuild ? 'tauri' : 'web';
  return {version, sha, shortSha, tag, builtAt, target};
}

export default defineConfig(() => {
  const isTauriBuild = Boolean(
    process.env.TAURI_ENV_PLATFORM || process.env.VITE_TAURI_BUILD === '1',
  );
  const buildInfo = resolveBuildInfo(isTauriBuild);

  return {
    define: {
      __BUILD_INFO__: JSON.stringify(buildInfo),
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        disable: isTauriBuild,
        registerType: 'autoUpdate',
        injectRegister: null,
        includeAssets: [
          'icon.svg',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
        ],
        manifest: {
          id: '/',
          name: 'x86-64 Playground',
          short_name: 'x64IDE',
          description:
            'Offline-capable x86-64 Assembly IDE, ELF64 inspector, and step-by-step Linux syscall debugger.',
          theme_color: '#0f1117',
          background_color: '#0f1117',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          categories: ['developer tools', 'education', 'utilities'],
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          cleanupOutdatedCaches: true,
          skipWaiting: true,
          clientsClaim: true,
        },
        devOptions: {
          enabled: false,
        },
      }),
      {
        name: 'emit-build-identity-and-tauri-sw-killswitch',
        apply: 'build',
        transformIndexHtml(html: string): string {
          const metaTags = [
            `<meta name="x64-build-version" content="${buildInfo.version}" />`,
            `<meta name="x64-build-tag" content="${buildInfo.tag}" />`,
            `<meta name="x64-build-sha" content="${buildInfo.sha}" />`,
            `<meta name="x64-build-time" content="${buildInfo.builtAt}" />`,
            `<meta name="x64-build-target" content="${buildInfo.target}" />`,
          ].join('\n    ');
          return html.replace('</head>', `    ${metaTags}\n  </head>`);
        },
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(ROOT_DIR, 'dist');
          if (!fs.existsSync(distDir)) {
            return;
          }
          fs.writeFileSync(
            path.join(distDir, 'build-info.json'),
            JSON.stringify(buildInfo, null, 2) + '\n',
          );
          if (isTauriBuild) {
            fs.writeFileSync(path.join(distDir, 'sw.js'), KILLSWITCH_SW);
          }
        },
      },
      // Copies src/assets into dist/ so root-relative URLs still resolve in production builds.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(ROOT_DIR, 'dist');
          const srcAssets = path.resolve(ROOT_DIR, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      target: 'es2022',
      minify: 'esbuild',
      cssMinify: true,
      sourcemap: false,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/react')) return 'vendor-react';
            if (id.includes('lucide-react')) return 'vendor-icons';
            if (id.includes('/src/engine/opcodes') || id.includes('/src/engine/syscalls')) return 'engine-ref';
            return undefined;
          },
        },
      },
    },
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(ROOT_DIR, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
