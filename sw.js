// Offline support: cache the app so it opens without signal.
const CACHE = 'workmate-v7';
const SHELL = [
  './', 'index.html', 'css/app.css', 'manifest.webmanifest',
  'js/app.js', 'js/calc.js', 'js/util.js', 'js/exporters.js', 'js/pay.js', 'js/icons.js', 'js/store.js', 'js/drive.js', 'js/config.js', 'fonts/bricolage.woff2',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

// Network first, so new versions show up straight away; fall back to the cache when offline.
// On a weak signal a request can hang for a long time instead of failing, which would leave the app
// stuck on a blank screen mid-shift. So if the network hasn't answered in a few seconds, open from
// the cache and let the network copy update the cache in the background.
// After one slow answer, the rest of the app's files come straight from the cache for a while,
// so a bad signal costs one short wait rather than one per file.
const NETWORK_WAIT = 3000;
const SLOW_FOR = 30000;
let slowUntil = 0;

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = async () => (await cache.match(e.request, { ignoreSearch: true })) || (await cache.match('index.html'));
      const network = fetch(e.request, { cache: 'no-cache' }).then((res) => {
        if (res.ok) cache.put(e.request, res.clone());
        return res;
      });
      e.waitUntil(network.catch(() => {}));
      try {
        let timer;
        const wait = Date.now() < slowUntil ? 0 : NETWORK_WAIT;
        const slow = new Promise((resolve) => (timer = setTimeout(resolve, wait, null)));
        const first = await Promise.race([network, slow]);
        clearTimeout(timer);
        if (first) return first;
        slowUntil = Date.now() + SLOW_FOR;
        return (await cached()) || (await network);
      } catch {
        return (await cached()) || Response.error();
      }
    })
  );
});
