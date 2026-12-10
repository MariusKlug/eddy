// offline cache for the Lab, registered by lab/ as ../sw.js, so its scope is the whole site.
// Everything comes from the network first (a new Lab or a changed site page shows on the next open); the cache is only the
// fallback when offline. Only the icons come from the cache first. Videos bypass the worker: their range requests (206) can't be cached.
const C = 'eddy-0.6.47';
self.addEventListener('install', e => { e.waitUntil(caches.open(C).then(c => c.addAll(['icon-192.png', 'icon-512.png']))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== C).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url), same = url.origin === location.origin;
  if (e.request.method !== 'GET' || url.pathname.endsWith('.mp4')) return;
  const store = r => { if (r.status === 200 && same) { const copy = r.clone(); caches.open(C).then(c => c.put(e.request, copy)); } return r; };
  if (/\/icon-\d+\.png$/.test(url.pathname)) { e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(store))); return; }
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(store).catch(() => caches.match(e.request)));
});
