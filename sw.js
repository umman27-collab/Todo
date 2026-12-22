'use strict';

// 인터넷이 되면 항상 최신 파일을 쓰고, 안 되면 저장해 둔 파일로 연다.
const CACHE = 'todo-v1';
const FILES = ['./', 'style.css', 'holidays.js', 'app.js', 'sync.js', 'vendor/firebase.js', 'manifest.webmanifest', 'icons/icon-192.png', 'vendor/gowun-batang/400.css'];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)));
});

self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const { request } = e;
  const url = new URL(request.url);
  // /__/ 는 Firebase 로그인 창이 쓰는 주소라 건드리지 않는다.
  if (request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/__/')) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const response = await fetch(request, { cache: 'no-cache' }); // 고친 내용이 바로 보이도록 매번 새 파일인지 확인한다
      if (response.ok) e.waitUntil(cache.put(request, response.clone()));
      return response;
    } catch (error) {
      const saved = await cache.match(request, { ignoreSearch: true });
      if (saved) return saved;
      throw error;
    }
  })());
});
