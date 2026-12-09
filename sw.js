/**
 * BrainSweep Service Worker — 100% Offline PWA Cache
 * Includes clean un-redirected response handling for Android WebAPK / Chrome PWA
 */

const CACHE_NAME = 'brainsweep-pwa-v39';
const CORE_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './boot.js',
  './config.js',
  './analytics.js',
  './src/main.js',
  './widget.js',
  './manifest.json',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
  './fonts/press-start-2p-latin.woff2',
  './fonts/vt323-latin.woff2',
];

function cleanRedirectedResponse(response) {
  if (!response || !response.redirected) {
    return Promise.resolve(response);
  }
  return response.blob().then(
    (bodyBlob) =>
      new Response(bodyBlob, {
        status: response.status || 200,
        statusText: response.statusText || 'OK',
        headers: response.headers,
      })
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((oldKey) => caches.delete(oldKey))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  // Never cache live API, Google Apps Script Leaderboard, or Umami Analytics requests
  if (
    request.url &&
    (request.url.includes('/api/') ||
      request.url.includes('script.google') ||
      request.url.includes('umami.is') ||
      request.url.includes('umami.dev'))
  ) {
    return;
  }

  // For document navigation requests (e.g. Android PWA launch to / or /index.html):
  // Use redirect: 'follow' and strip any redirected flag so Chrome never throws ERR_FAILED
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request.url, { redirect: 'follow' })
        .then((networkResponse) => cleanRedirectedResponse(networkResponse))
        .then((cleanResp) => {
          if (cleanResp && cleanResp.status === 200) {
            const clone = cleanResp.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put('./', clone.clone());
              cache.put('./index.html', clone);
            });
          }
          return cleanResp;
        })
        .catch(() =>
          caches
            .match('./')
            .then((r) => r || caches.match('./index.html'))
            .then((r) => cleanRedirectedResponse(r))
        )
    );
    return;
  }

  // Network-first for same-origin CSS/JS so deploys never pair fresh HTML with stale styles/scripts,
  // falling back cleanly to cache when offline.
  const isSameOriginCode =
    request.url &&
    request.url.startsWith(self.location.origin) &&
    (request.url.includes('.css') || request.url.includes('.js'));

  if (isSameOriginCode) {
    event.respondWith(
      fetch(request)
        .then((networkResponse) => cleanRedirectedResponse(networkResponse))
        .then((cleanResp) => {
          if (cleanResp && cleanResp.status === 200) {
            const responseClone = cleanResp.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(request, responseClone);
            });
          }
          return cleanResp;
        })
        .catch(() => caches.match(request).then((r) => cleanRedirectedResponse(r)))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      const fetchPromise = fetch(request)
        .then((networkResponse) => cleanRedirectedResponse(networkResponse))
        .then((cleanResp) => {
          if (
            cleanResp &&
            (cleanResp.status === 200 || cleanResp.type === 'opaque')
          ) {
            const responseClone = cleanResp.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(request, responseClone);
            });
          }
          return cleanResp;
        })
        .catch(() => cleanRedirectedResponse(cachedResponse));

      if (cachedResponse) {
        return cleanRedirectedResponse(cachedResponse);
      }
      return fetchPromise;
    })
  );
});

// Plan 009 Step 3b: Optional Web Push daily reminder listener
self.addEventListener('push', (event) => {
  let data = {
    title: 'BrainSweep Daily Sweep',
    body: 'Today’s 60-second Daily Sweep is ready. Turn off reminders anytime in Settings.',
    url: '/?daily=1',
  };
  try {
    if (event.data) {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        data = { ...data, ...parsed };
      }
    }
  } catch {
    // ignore malformed push payloads
  }

  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: './icon-192.png',
      badge: './icon-192.png',
      data: { url: data.url || '/?daily=1' },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification && event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});
