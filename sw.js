/* =========================================================================
   sw.js — Service Worker: offline-first app shell for GitHub Pages
   - precaches every static asset (works from any sub-path: relative URLs)
   - stale-while-revalidate for same-origin assets
   - network-first with cache fallback for navigations (SPA shell)
   ========================================================================= */
'use strict';

const CACHE = 'agrima-v180-userswrap';

const PRECACHE = [
  './',
  './index.html',
  './manifest.json',
  './assets/icons/amirix-mark.svg',
  './css/style.css?v=v124-motion',
  './js/customer-profiles.js',
  './css/print.css?v=v51-printfill',
  './css/ui-system.css?v=v13-dashstack',
  './css/monthly-loading.css',
  './css/monthly-production.css',
  './assets/fonts/cairo-arabic.woff2',
  './assets/fonts/cairo-latin.woff2',
  './assets/fonts/cairo-latin-ext.woff2',
  './js/calculations.js',
  './js/database.js?v=v64-viewer',
  './js/agrima-cloud.js?v=v25-motion',
  './js/agrima-ui.js?v=v12-ui',
  './js/agrima-legacy-import.js?v=v1',
  './js/permissions.js?v=v61-viewer',
  './js/ui.js',
  './js/table-filters.js',
  './js/transactions.js?v=v53-nontax50',
  './js/excel.js?v=v54-rolldiff',
  './js/app.js?v=v61-motion',
  './js/users.js',
  './js/rolls.js?v=v57-products',
  './js/inventory.js?v=v59-motion',
  './js/quality-issues.js',
  './js/monthly-loading.js?v=v57-products',
  './js/issuedocs.js?v=v69-noconflict',
  './js/reservations.js?v=v66-rolltotal',
  './js/daily-production.js?v=v4-edit',
  './js/monthly-production.js',
  './js/daily-production-comparison.js',
  './js/monthly-outlog.js',
  './js/reservations-print.js',
  './js/reports.js?v=v62-clsline',
  './js/backup.js?v=v96-permcount',
  './vendor/anime.min.js?v=3.2.2',
  './vendor/ola.min.js?v=1.2.2',
  './js/motion.js?v=v1',
  './vendor/xlsx.full.min.js',
  './vendor/chart.umd.min.js',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/icon-maskable-192.png',
  './assets/icons/icon-maskable-512.png',
  './assets/icons/apple-touch-icon.png',
  './assets/icons/favicon-64.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(PRECACHE))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('./index.html', copy));
          return res;
        })
        .catch(() => caches.match('./index.html').then((r) => r || caches.match('./')))
    );
    return;
  }

  e.respondWith(
    caches.match(req).then((cached) => {
      const refresh = fetch(req)
        .then((res) => {
          if (res && res.status === 200 && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || refresh;
    })
  );
});

self.addEventListener('message', (e) => {
  if (e.data === 'SKIP_WAITING') self.skipWaiting();
});
