'use strict';

// 저장해 둔 파일로 바로 열고, 새 버전은 뒤에서 받아 다음에 열 때 쓴다.
const CACHE = 'todo-v2';
const FILES = [
  './', 'style.css', 'holidays.js', 'app.js', 'sync.js', 'vendor/firebase.js',
  'manifest.webmanifest', 'icons/icon-192.png', 'vendor/gowun-batang/400.css',
];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: 'no-cache' })))));
});

self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
  await self.clients.claim();
})()));

self.addEventListener('fetch', (e) => {
  const { request } = e;
  const url = new URL(request.url);
  // /__/ 는 Firebase 로그인 창이 쓰는 주소라 건드리지 않는다.
  if (request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/__/')) return;
  const page = request.mode === 'navigate';
  e.respondWith(respond(request, page));
  if (page) e.waitUntil(refresh().catch(() => { /* 인터넷이 없으면 다음에 확인한다 */ }));
});

async function respond(request, page) {
  const cache = await caches.open(CACHE);
  const saved = await cache.match(page ? './' : request, { ignoreSearch: true });
  if (saved) return saved;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

// 새 버전과 옛 버전 파일이 섞이지 않도록, 전부 받은 뒤 한꺼번에 바꾼다.
async function refresh() {
  const cache = await caches.open(CACHE);
  const fresh = await Promise.all(FILES.map((f) => fetch(f, { cache: 'no-cache' })));
  if (!fresh.every((r) => r.ok)) return;
  let changed = false;
  for (let i = 0; i < FILES.length && !changed; i++) {
    const saved = await cache.match(FILES[i]);
    changed = !saved || (await saved.text()) !== (await fresh[i].clone().text());
  }
  if (!changed) return;
  await Promise.all(FILES.map((f, i) => cache.put(f, fresh[i])));
  for (const client of await self.clients.matchAll()) client.postMessage('updated');
}
