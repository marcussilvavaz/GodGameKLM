const CACHE_NAME = 'projetogod-shell-v2';
const CORE_SHELL_URLS = [
  '/',
  '/manifest.webmanifest',
  '/icon.svg',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_SHELL_URLS))
      .catch(() => {})
      .finally(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('projetogod-shell-') && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .catch(() => {})
      .finally(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Nunca intercepta origens externas (ex.: Google Fonts), rotas de API ou caminhos de dev Vite
  if (url.origin !== self.location.origin) return;
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/@') ||
    url.pathname.startsWith('/src/') ||
    url.pathname.startsWith('/node_modules/')
  ) {
    return;
  }

  // Estratégia Network-First para sempre priorizar novas versões publicadas no AI Studio
  event.respondWith(
    fetch(request)
      .then((networkResponse) => {
        if (networkResponse && networkResponse.ok && networkResponse.type === 'basic') {
          const contentType = (networkResponse.headers.get('content-type') || '').toLowerCase();
          const isStaticAssetUrl = /\.(webp|png|jpe?g|gif|svg|json|woff2?|css|js)$/i.test(
            url.pathname
          );
          // Evita envenenar o cache com fallback HTML (SPA index.html) para imagens/manifests ausentes
          if (!(isStaticAssetUrl && contentType.includes('text/html'))) {
            const copy = networkResponse.clone();
            caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(request, copy))
              .catch(() => {});
          }
        }
        return networkResponse;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        if (request.mode === 'navigate') {
          const shell = await caches.match('/');
          if (shell) return shell;
        }
        return new Response('Offline', { status: 503, statusText: 'Offline' });
      })
  );
});
