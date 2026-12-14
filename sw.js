/* Lifter Bot service worker.
   The game's own files are fetched network-first, so an online visit always gets the latest version
   (and refreshes the cache); offline, the cached copy is used. Google Fonts are cache-first. */
const CACHE = 'lifterbot-v1';
const CORE = ['./', 'index.html', 'levels/levels.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE.map(u => new Request(u, {cache: 'reload'})))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    e.respondWith(fetch(req, {cache: 'no-cache'}).then(res => {
      if (res.ok) {
        const copy = res.clone();
        /* levels.js?v=<hash>: keep one copy, under the plain name, so offline finds it whatever the hash */
        const key = url.pathname.endsWith('/levels/levels.js') ? new Request(new URL('levels/levels.js', self.registration.scope)) : req;
        caches.open(CACHE).then(c => c.put(key, copy));
      }
      return res;
    }).catch(() => caches.match(req, {ignoreSearch: true}).then(r => r ||
      (req.mode === 'navigate' ? caches.match('./') : Response.error()))));
  } else if (/fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) {
    e.respondWith(caches.match(req).then(r => r || fetch(req).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(req, copy));
      return res;
    })));
  }
});
