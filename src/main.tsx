import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import './index.css';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';

declare global {
  interface Window {
    __edgeJournalWaitingSw?: ServiceWorker;
  }
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    let hadController = Boolean(navigator.serviceWorker.controller);
    let reloadingForSw = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) {
        hadController = true;
        return;
      }
      if (!reloadingForSw) {
        reloadingForSw = true;
        window.dispatchEvent(new CustomEvent('edgejournal:before-sw-reload'));
        window.location.reload();
      }
    });

    const announceUpdate = (worker: ServiceWorker | null) => {
      if (!worker) return;
      window.__edgeJournalWaitingSw = worker;
      window.dispatchEvent(
        new CustomEvent('edgejournal:sw-update', { detail: worker }),
      );
    };

    void navigator.serviceWorker
      .register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        // Activate a previously waiting update immediately on fresh page load/refresh
        if (reg.waiting && navigator.serviceWorker.controller) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
        const watchedWorkers = new WeakSet<ServiceWorker>();
        const watchInstalling = (installing: ServiceWorker | null) => {
          if (!installing || watchedWorkers.has(installing)) return;
          watchedWorkers.add(installing);
          if (
            installing.state === 'installed' &&
            navigator.serviceWorker.controller
          ) {
            announceUpdate(installing);
            return;
          }
          installing.addEventListener('statechange', () => {
            if (
              installing.state === 'installed' &&
              navigator.serviceWorker.controller
            ) {
              announceUpdate(installing);
            }
          });
        };
        watchInstalling(reg.installing);
        reg.addEventListener('updatefound', () => {
          watchInstalling(reg.installing);
        });
      })
      .catch(() => undefined);
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary fallbackTitle="EdgeJournal encountered an unexpected error">
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
