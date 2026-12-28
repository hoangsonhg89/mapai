import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {ErrorBoundary} from './components/ErrorBoundary.tsx';
import './index.css';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  if (import.meta.env.PROD) {
    void import('virtual:pwa-register')
      .then(({registerSW}) => {
        registerSW({immediate: true});
      })
      .catch(() => {
        // ignore SW registration failure
      });
  } else {
    // Unregister any stale dev Service Worker so Vite dev mode never serves outdated/broken modules
    navigator.serviceWorker
      .getRegistrations()
      .then((registrations) => {
        registrations.forEach((registration) => {
          void registration.unregister();
        });
      })
      .catch(() => {
        // ignore
      });
  }
}

const renderFatalBootError = (message: string) => {
  const rootEl = document.getElementById('root');
  if (!rootEl || rootEl.childElementCount > 0) return;
  const safeMsg = String(message || 'Lỗi khởi chạy ứng dụng.').slice(0, 400);
  const wrapper = document.createElement('div');
  wrapper.style.cssText =
    'min-height:100dvh;display:flex;align-items:center;justify-content:center;background:#0c0f14;color:#f5efe6;padding:16px;font-family:system-ui,-apple-system,sans-serif;';
  const card = document.createElement('div');
  card.style.cssText =
    'max-width:440px;width:100%;background:#121722;border:1px solid rgba(251,191,36,0.35);border-radius:16px;padding:24px;box-shadow:0 20px 50px rgba(0,0,0,0.6);';
  const title = document.createElement('h1');
  title.textContent = 'Đồng Văn Guide — Sự cố khởi chạy';
  title.style.cssText = 'margin:0 0 8px;font-size:17px;font-weight:700;color:#fde68a;';
  const pre = document.createElement('p');
  pre.textContent = safeMsg;
  pre.style.cssText =
    'margin:0 0 16px;padding:10px 12px;border-radius:10px;background:rgba(127,29,29,0.45);border:1px solid rgba(248,113,113,0.35);font-family:monospace;font-size:12px;color:#fecaca;word-break:break-word;';
  const btn = document.createElement('button');
  btn.textContent = 'Tải lại trang';
  btn.type = 'button';
  btn.style.cssText =
    'width:100%;padding:10px 14px;border:none;border-radius:12px;background:#f59e0b;color:#0c0f14;font-weight:700;font-size:14px;cursor:pointer;';
  btn.onclick = () => window.location.reload();
  card.append(title, pre, btn);
  wrapper.append(card);
  rootEl.append(wrapper);
};

if (typeof window !== 'undefined') {
  window.addEventListener('error', (event) => {
    renderFatalBootError(event.error?.message || event.message || 'Uncaught script error');
  });
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msg = reason instanceof Error ? reason.message : String(reason || '');
    if (msg) renderFatalBootError(msg);
  });
}

const rootEl = document.getElementById('root');
if (rootEl) {
  try {
    createRoot(rootEl).render(
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    );
  } catch (err) {
    renderFatalBootError(err instanceof Error ? err.message : String(err));
  }
}
