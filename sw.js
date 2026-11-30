// Service worker: guarda los archivos de la app para que abra rápido y sin conexión.
// Las llamadas al servidor (Apps Script) nunca se guardan.
const VERSION = 'v5';
const CACHE = 'cuaderno-dual-' + VERSION;
const ASSETS = ['./', 'index.html', 'styles.css', 'app.js', 'config.js', 'push.js', 'vendor/firebase-app-compat.js', 'vendor/firebase-messaging-compat.js', 'manifest.webmanifest',
  'logo_liceo.png', 'logo_bicentenario.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Primero la red (así siempre ves la última versión); si no hay internet, lo guardado.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(req)
      .then(res => {
        if (res.ok) { const copia = res.clone(); caches.open(CACHE).then(c => c.put(req, copia)); }
        return res;
      })
      .catch(() => caches.match(req).then(hit => hit || caches.match('index.html')))
  );
});

// Avisos push (mensajes de solo datos enviados desde Apps Script)
self.addEventListener('push', e => {
  let d = {};
  try { const j = e.data && e.data.json(); d = (j && j.data) || j || {}; } catch (err) {}
  const titulo = d.title || 'Cuaderno dual';
  e.waitUntil(Promise.all([
    self.registration.showNotification(titulo, {
      body: d.body || '', icon: 'icons/icon-192.png', badge: 'icons/icon-192.png',
      tag: d.tag || 'cuaderno-dual', renotify: true, data: { url: d.url || './' }
    }),
    self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      .then(cs => cs.forEach(c => c.postMessage({ tipo: 'aviso' })))
  ]));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const destino = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    for (const c of cs) { if (c.url.indexOf(self.registration.scope) === 0 && 'focus' in c) { c.postMessage({ tipo: 'aviso' }); return c.focus(); } }
    return self.clients.openWindow(destino);
  }));
});
