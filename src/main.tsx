import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

function isTauriRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    '__TAURI_INTERNALS__' in window ||
    window.location.protocol === 'tauri:' ||
    window.location.hostname === 'tauri.localhost'
  );
}

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  if (isTauriRuntime()) {
    // Native Tauri builds bundle all frontend assets locally inside the binary.
    // Remove any previously registered Service Worker or CacheStorage entries so
    // upgrading the desktop installer never serves stale cached frontend code.
    void (async () => {
      try {
        const regs = await navigator.serviceWorker.getRegistrations();
        const hadSw = regs.length > 0;
        await Promise.all(regs.map((r) => r.unregister()));
        let hadCaches = false;
        if ('caches' in window) {
          const keys = await caches.keys();
          hadCaches = keys.length > 0;
          await Promise.all(keys.map((k) => caches.delete(k)));
        }
        if ((hadSw || hadCaches) && !sessionStorage.getItem('x64_sw_purged')) {
          sessionStorage.setItem('x64_sw_purged', '1');
          window.location.reload();
        }
      } catch {
        // ignore cleanup errors in restricted WebViews
      }
    })();
  } else if (import.meta.env.PROD) {
    import('virtual:pwa-register')
      .then(({registerSW}) => {
        registerSW({immediate: true});
      })
      .catch(() => {
        // ignore SW registration failure
      });
  }
}

createRoot(document.getElementById('root')!).render(<App />);
