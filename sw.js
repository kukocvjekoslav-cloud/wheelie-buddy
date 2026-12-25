// Works with no signal. Change V with each release.
const V = 'loft-3', FILES = ['./', 'style.css', 'engine.js', 'sim.js', 'app.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(FILES)).then(() => skipWaiting())));
addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => /^(loft|stunt-buddy)-/.test(x) && x !== V).map(x => caches.delete(x)))).then(() => clients.claim())));
addEventListener('fetch', e => { if (e.request.method === 'GET') e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request).then(res => {
  if (/fonts\.(googleapis|gstatic)\.com/.test(e.request.url)) { const copy = res.clone(); caches.open(V).then(c => c.put(e.request, copy)); } return res; }))); });
