// Service worker di Backgammon Tutor: funziona anche offline.
// Il motore (file grandi, cambiano solo con una nuova versione) è servito dalla cache;
// il resto prima dalla rete, per ricevere gli aggiornamenti.
const CACHE = 'bg-tutor-v8'; // v8: rollout nel match riportati a equity
const MOTORE = ['motore/gnubg.js', 'motore/gnubg.wasm', 'motore/gnubg.data', 'motore/worker.js'];
const APP = ['./', 'index.html', 'registra.html', 'stile.css', 'manifest.json', 'icona-192.png', 'icona-512.png', 'js/regole.js', 'js/gnubg-parse.js', 'js/spiega.js', 'js/motore.js', 'js/registra.js', 'js/elo.js', 'js/app.js'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll([...APP, ...MOTORE].map(u => new Request(u, { cache: 'reload' }))))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('bg-tutor-') && k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (/\/motore\/gnubg\.(js|wasm|data)$/.test(url.pathname)) {
    e.respondWith(caches.match(e.request).then(r => r || fetch(e.request)));
    return;
  }
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { const copia = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copia)); return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});
