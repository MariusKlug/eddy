// offline cache. Pages (HTML) come from the network first, so a new version shows on the next open;
// the cache is only the fallback when offline. Icons and the manifest come from the cache first.
const C = 'eddy-0.6.47';
self.addEventListener('install', e => { e.waitUntil(caches.open(C).then(c => c.addAll(['./', 'index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png']))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== C).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url), same = url.origin === location.origin;
  const page = e.request.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('.html');
  const store = r => { if (r.ok && same) { const copy = r.clone(); caches.open(C).then(c => c.put(e.request, copy)); } return r; };
  if (page) {   // network first, skipping the browser's own 10-minute cache; offline: the stored copy
    e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(store).catch(() => caches.match(e.request)));
    return;
  }
  e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(store)));
});
