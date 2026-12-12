import './compat';
import './styles.css';
import { mount } from './app';
import { isMobile } from './mobile';
import { playSplash } from './splash';

// 启动失败时把原因显示在页面上：白屏没法排查
window.addEventListener('error', (e) => showBootError(e.message || String(e.error)));
window.addEventListener('unhandledrejection', (e) => showBootError(String(e.reason)));

function showBootError(message: string): void {
  const box = document.createElement('pre');
  box.style.cssText = 'margin:16px;padding:12px;border-radius:10px;background:#fdecea;color:#c0392b;font:13px/1.6 ui-monospace,monospace;white-space:pre-wrap';
  box.textContent = '启动失败：' + message;
  document.body.appendChild(box);
}

const root = document.getElementById('app');
if (!root) throw new Error('缺少 #app 容器');

const video = document.getElementById('splash-video');
if (video instanceof HTMLVideoElement) playSplash(video);

mount(root);

// 壳里资源本来就在本地，Service Worker 只会拿旧缓存来添乱：
// 旧版本缓存的 HTML 指向已经不存在的旧脚本，会让整个应用白屏
const inShell = '__TAURI_INTERNALS__' in window || isMobile();
if (inShell) {
  navigator.serviceWorker?.getRegistrations().then((list) => list.forEach((r) => r.unregister()));
  caches?.keys().then((keys) => keys.forEach((k) => caches.delete(k)));
} else if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
