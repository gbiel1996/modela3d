// Modela3D como app instalável: guarda o programa no computador para abrir
// rápido e funcionar sem internet depois da primeira vez.
//  - arquivos do próprio Modela3D: tenta a internet primeiro (pega as
//    atualizações) e, sem conexão, usa a cópia guardada;
//  - bibliotecas e fontes do CDN (versões fixas): usa a cópia guardada.
const APP_CACHE = 'modela3d-app-v1';
const LIB_CACHE = 'modela3d-libs-v1';

const APP_FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/style.css',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png',
  'js/app.js', 'js/cad.js', 'js/dialogs.js', 'js/doc.js', 'js/dom.js', 'js/exporters.js', 'js/hole-panel.js',
  'js/holes.js', 'js/icons.js', 'js/importers.js', 'js/join-panel.js', 'js/join.js', 'js/kernel.js', 'js/main.js',
  'js/panels.js', 'js/shapes.js', 'js/sketch-commands.js', 'js/sketch-editor.js', 'js/sketch.js', 'js/store.js',
  'js/threads.js', 'js/ui.js', 'js/viewport.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(APP_CACHE)
      .then((c) => c.addAll(APP_FILES))
      .catch(() => { /* sem internet na instalação: guarda conforme for usando */ })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== APP_CACHE && k !== LIB_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    e.respondWith(networkFirst(req));
  } else if (url.hostname === 'cdn.jsdelivr.net') {
    e.respondWith(cacheFirst(req));
  }
});

async function networkFirst(req) {
  const cache = await caches.open(APP_CACHE);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    if (req.mode === 'navigate') {
      const home = await cache.match('index.html');
      if (home) return home;
    }
    throw err;
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(LIB_CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}
