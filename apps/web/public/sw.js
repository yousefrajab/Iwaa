/* إيواء service worker: makes the site installable, keeps it opening when the network drops, and shows
   push notifications (new families, imports, chat messages) even when the site is closed. */
const CACHE = 'iwaa-v2';
const SHELL = ['/', '/favicon.svg', '/icon-192.png', '/icon-512.png', '/badge-96.png', '/manifest.webmanifest'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  // Data and live streams always go to the network.
  if (url.pathname.startsWith('/api/')) return;
  // Pages: network first, the cached app shell when offline.
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put('/', copy)); return res; }).catch(() => caches.match('/')));
    return;
  }
  // Built app files have hashed names and never change: keep them so the app opens offline.
  if (url.pathname.startsWith('/assets/')) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); } return res; })));
    return;
  }
  // Icons and the manifest: cache first.
  if (SHELL.includes(url.pathname)) e.respondWith(caches.match(req).then((hit) => hit || fetch(req)));
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'إيواء', body: e.data ? e.data.text() : '' }; }
  e.waitUntil((async () => {
    // If the site is open and in front, it already shows the popup itself.
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (open.some((c) => c.visibilityState === 'visible' && c.focused)) return;
    await self.registration.showNotification(d.title || 'إيواء', {
      body: d.body || '', icon: '/icon-192.png', badge: '/badge-96.png', dir: 'rtl', lang: 'ar',
      tag: d.tag || undefined, renotify: !!d.tag, data: { link: d.link || '/' }, vibrate: [80, 40, 80],
    });
  })());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const link = (e.notification.data && e.notification.data.link) || '/';
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (new URL(w.url).origin === location.origin) { await w.focus(); w.postMessage({ type: 'navigate', link }); return; }
    }
    await self.clients.openWindow(link);
  })());
});
