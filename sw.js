const PREFIX = 'hibi-shell:' + self.registration.scope + ':';
const CACHE = PREFIX + 'v2';
const ASSETS = [
  './index.html', './styles.css', './js/scheduler.js', './js/storage.js', './js/app.js',
  './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png',
  './icons/maskable-512.png', './icons/apple-touch-icon.png'
];
const scope = new URL(self.registration.scope);
const assetUrls = new Set(ASSETS.map(path => new URL(path, scope).href));
const shell = new URL('./index.html', scope).href;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(ASSETS.map(path => new Request(new URL(path, scope), { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(PREFIX) && key !== CACHE).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (request.mode === 'navigate' && url.origin === scope.origin &&
      (url.pathname === scope.pathname || url.pathname === new URL(shell).pathname)) {
    event.respondWith(caches.open(CACHE).then(async cache => (await cache.match(shell)) || fetch(request)));
  } else if (assetUrls.has(url.href)) {
    event.respondWith(caches.open(CACHE).then(async cache => (await cache.match(request)) || fetch(request)));
  }
});
