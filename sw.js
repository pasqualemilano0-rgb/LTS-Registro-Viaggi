const BASE = "/LTS-Registro-Viaggi/";
const PREFIX = "lts-iphone-pages-0aa8d087d02b-";
const CACHE = PREFIX + '20261201-fast-startup-v3';
const CORE = [
  "/LTS-Registro-Viaggi/account-access.mjs",
  "/LTS-Registro-Viaggi/app.css",
  "/LTS-Registro-Viaggi/visual-theme.css",
  "/LTS-Registro-Viaggi/activation-feedback.css",
  "/LTS-Registro-Viaggi/truck-loader.css",
  "/LTS-Registro-Viaggi/login-premium.css",
  "/LTS-Registro-Viaggi/assets/lts-login-hero-hd.webp",
  "/LTS-Registro-Viaggi/assets/lts-scania-s-loader.svg",
  "/LTS-Registro-Viaggi/app.mjs",
  "/LTS-Registro-Viaggi/origin-loader.mjs",
  "/LTS-Registro-Viaggi/security-client.mjs",
  "/LTS-Registro-Viaggi/security-device-vault.mjs",
  "/LTS-Registro-Viaggi/security-protocol.mjs",
  "/LTS-Registro-Viaggi/shared/payroll-unread.mjs",
  "/LTS-Registro-Viaggi/shared/document-expiry.mjs",
  "/LTS-Registro-Viaggi/shared/expiry-summary-cache.mjs",
  "/LTS-Registro-Viaggi/assets/apple-touch-icon.png",
  "/LTS-Registro-Viaggi/assets/icon-192.png",
  "/LTS-Registro-Viaggi/assets/icon-512.png",
  "/LTS-Registro-Viaggi/assets/login-harbor.svg",
  "/LTS-Registro-Viaggi/assets/lts-logo-pdf.png",
  "/LTS-Registro-Viaggi/assets/lts-logo.png",
  "/LTS-Registro-Viaggi/assets/vendor/fflate.mjs",
  "/LTS-Registro-Viaggi/assets/vendor/jspdf.plugin.autotable.min.js",
  "/LTS-Registro-Viaggi/assets/vendor/jspdf.umd.min.js",
  "/LTS-Registro-Viaggi/client-store.mjs",
  "/LTS-Registro-Viaggi/checkpoint-client.mjs",
  "/LTS-Registro-Viaggi/shared/checkpoint.mjs",
  "/LTS-Registro-Viaggi/shared-maps-client.mjs",
  "/LTS-Registro-Viaggi/maps-reader-client.mjs",
  "/LTS-Registro-Viaggi/shared/maps-company-routing.mjs",
  "/LTS-Registro-Viaggi/shared/customer-site-matches.mjs",
  "/LTS-Registro-Viaggi/driver-session-vault.mjs",
  "/LTS-Registro-Viaggi/driver-session-guard.mjs",
  "/LTS-Registro-Viaggi/index.html",
  "/LTS-Registro-Viaggi/viaggi/index.html",
  "/LTS-Registro-Viaggi/manifest.webmanifest",
  "/LTS-Registro-Viaggi/porti-access.mjs",
  "/LTS-Registro-Viaggi/porti/app.js",
  "/LTS-Registro-Viaggi/porti/assets/lts-logo.png",
  "/LTS-Registro-Viaggi/porti/assets/terminal-logos/conateco.png",
  "/LTS-Registro-Viaggi/porti/assets/terminal-logos/sct-compact.png",
  "/LTS-Registro-Viaggi/porti/assets/terminal-logos/tfg-portal.png",
  "/LTS-Registro-Viaggi/porti/booking_search.mjs",
  "/LTS-Registro-Viaggi/porti/conateco_booking.mjs",
  "/LTS-Registro-Viaggi/porti/conateco_fleet.mjs",
  "/LTS-Registro-Viaggi/porti/conateco_rules.mjs",
  "/LTS-Registro-Viaggi/porti/delivery_location.mjs",
  "/LTS-Registro-Viaggi/porti/driver-ui.css",
  "/LTS-Registro-Viaggi/porti/driver-ui.mjs",
  "/LTS-Registro-Viaggi/porti/favicon.svg",
  "/LTS-Registro-Viaggi/porti/index.html",
  "/LTS-Registro-Viaggi/porti/rules.mjs",
  "/LTS-Registro-Viaggi/porti/styles.css",
  "/LTS-Registro-Viaggi/porti/tfg_booking.mjs",
  "/LTS-Registro-Viaggi/porti/tfg_schedule.mjs",
  "/LTS-Registro-Viaggi/porti/tfg.mjs",
  "/LTS-Registro-Viaggi/privacy/index.html",
  "/LTS-Registro-Viaggi/push-client.mjs",
  "/LTS-Registro-Viaggi/push-worker.js",
  "/LTS-Registro-Viaggi/runtime-config.mjs",
  "/LTS-Registro-Viaggi/realtime-client.mjs",
  "/LTS-Registro-Viaggi/shared/android-backup-export.mjs",
  "/LTS-Registro-Viaggi/shared/android-backup.mjs",
  "/LTS-Registro-Viaggi/shared/customer-csv.mjs",
  "/LTS-Registro-Viaggi/shared/customer-quality.mjs",
  "/LTS-Registro-Viaggi/shared/domain.mjs",
  "/LTS-Registro-Viaggi/shared/company-fares.mjs",
  "/LTS-Registro-Viaggi/shared/company-extras.mjs",
  "/LTS-Registro-Viaggi/shared/maps-client.mjs",
  "/LTS-Registro-Viaggi/shared/trip-customer-choices.mjs",
  "/LTS-Registro-Viaggi/shared/pdf.mjs",
  "/LTS-Registro-Viaggi/shared/port-source-status.mjs",
  "/LTS-Registro-Viaggi/shared/quick-trip.mjs",
  "/LTS-Registro-Viaggi/shared/trip-editor-safety.mjs",
  "/LTS-Registro-Viaggi/shared/register-explorer.mjs",
  "/LTS-Registro-Viaggi/shared/sync-merge.mjs",
  "/LTS-Registro-Viaggi/shared/backup-conflict-details.mjs",
  "/LTS-Registro-Viaggi/shared/foreground-resume.mjs",
  "/LTS-Registro-Viaggi/shared/vendor/fflate.mjs",
  "/LTS-Registro-Viaggi/shell.html"
];
const PORT_BASE = BASE + 'porti/';
// App and account modules are network-first: a previous offline worker must
// not keep serving stale login controls after a secure release. Offline fallback
// still uses only the current static cache; personal records are never cached.
const NETWORK_FIRST_CODE = new Set([
  BASE + 'push-client.mjs', BASE + 'shared/payroll-unread.mjs', BASE + 'shared/document-expiry.mjs', BASE + 'shared/expiry-summary-cache.mjs',
  BASE + 'app.css', BASE + 'visual-theme.css',
  BASE + 'app.mjs', BASE + 'origin-loader.mjs', BASE + 'security-client.mjs', BASE + 'security-device-vault.mjs', BASE + 'security-protocol.mjs',
  BASE + 'driver-session-guard.mjs', BASE + 'porti-access.mjs', BASE + 'account-access.mjs', BASE + 'driver-session-vault.mjs',
  BASE + 'runtime-config.mjs', BASE + 'client-store.mjs', BASE + 'realtime-client.mjs', BASE + 'porti/app.js',
  BASE + 'shared/quick-trip.mjs', BASE + 'shared/trip-customer-choices.mjs', BASE + 'shared/trip-editor-safety.mjs', BASE + 'shared/register-explorer.mjs', BASE + 'shared/maps-company-routing.mjs',
  BASE + 'shared/customer-site-matches.mjs', BASE + 'shared/foreground-resume.mjs', BASE + 'shared/backup-conflict-details.mjs', BASE + 'shared/sync-merge.mjs', BASE + 'shared-maps-client.mjs',
  BASE + 'maps-reader-client.mjs', BASE + 'checkpoint-client.mjs', BASE + 'shared/checkpoint.mjs',
  BASE + 'shared/company-fares.mjs', BASE + 'shared/company-extras.mjs', BASE + 'shared/domain.mjs', BASE + 'shared/customer-quality.mjs', BASE + 'shared/pdf.mjs'
]);
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Limit parallel transfers on mobile radios. Wait for every started task
    // before failing a batch; never activate an incomplete offline cache.
    const batchSize = 4;
    for (let offset = 0; offset < CORE.length; offset += batchSize) {
      const results = await Promise.allSettled(CORE.slice(offset, offset + batchSize).map(async url => {
        const response = await fetch(url, { cache: 'reload', credentials: 'same-origin' });
        if (!response.ok || response.redirected) throw new Error('Preparazione della modalità offline non completata.');
        await cache.put(url, response);
      }));
      const failed = results.find(result => result.status === 'rejected');
      if (failed) throw failed.reason;
    }
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith(PREFIX) && name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  // The API is on a separate origin. Never cache personal records or API calls.
  if (url.origin !== self.location.origin || request.method !== 'GET' || !url.pathname.startsWith(BASE)) return;
  if (url.pathname.startsWith(BASE + 'api/')) return;
  // Never supply a driver shell or cache response to the separate admin app.
  if (['amministratore','status'].some(area => url.pathname === BASE + area || url.pathname.startsWith(BASE + area + '/'))) return;
  // Personal document pages remain online-only; never replace them with a cached register.
  if (['documenti','viaggi/documenti'].some(area => url.pathname === BASE + area || url.pathname.startsWith(BASE + area + '/'))) return;
  const isPort = url.pathname === PORT_BASE.slice(0, -1) || url.pathname.startsWith(PORT_BASE);
  if (isPort && (url.pathname.startsWith(PORT_BASE + 'data/') || url.pathname.endsWith('.json'))) return;
  if (request.mode === 'navigate') {
    // An old browser HTTP cache may hold Porti/index.html and its original import URLs.
    // Always revalidate the Porti document when connected, retaining offline fallback.
    // Conditional revalidation (ETag/304): always checked with the server, never
    // served stale while online, but unchanged bytes are not downloaded again.
    // Porti keeps 'reload' (legacy stale HTTP cache of its document).
    event.respondWith(fetch(request, { cache: isPort ? 'reload' : 'no-cache' }).catch(async () => {
      if (isPort) {
        const page = await (await caches.open(CACHE)).match(PORT_BASE + 'index.html', { ignoreVary: true });
        if (!page) return Response.error();
        if (url.pathname !== PORT_BASE && url.pathname !== PORT_BASE + 'index.html')
          return Response.redirect(url.origin + PORT_BASE + 'index.html', 302);
        return page;
      }
      if ([BASE+'viaggi/',BASE+'viaggi/index.html'].includes(url.pathname))
        return (await (await caches.open(CACHE)).match(BASE+'viaggi/index.html', { ignoreVary: true })) || Response.error();
      if (![BASE,BASE+'index.html',BASE+'shell.html',BASE+'shell'].includes(url.pathname)) return Response.error();
      return (await (await caches.open(CACHE)).match(BASE + 'index.html', { ignoreVary: true })) || Response.error();
    }));
    return;
  }
  if (CORE.includes(url.pathname)) {
    // Porti modules were previously cache-first, so versioned import URLs could
    // still receive old CO.NA.TE.CO. evaluation code from Cache Storage.
    // Load all Porti scripts and styles network-first, ignoring HTTP cache.
    // Only use the new precache when offline; never cache live terminal JSON.
    const isPortCode = isPort && /\.(?:mjs|js|css)$/.test(url.pathname);
    if (NETWORK_FIRST_CODE.has(url.pathname) || isPortCode) {
      event.respondWith((async () => {
        try {
          const fresh = await fetch(request, { cache: isPortCode ? 'reload' : 'no-cache' });
          if (!fresh.ok || fresh.redirected) throw new Error('Static module unavailable');
          // Offline cache write failures must not replace a valid fresh response.
          try { await (await caches.open(CACHE)).put(url.pathname, fresh.clone()); } catch {}
          return fresh;
        } catch {
          return (await (await caches.open(CACHE)).match(request, { ignoreVary: true, ignoreSearch: true })) || Response.error();
        }
      })());
      return;
    }
    event.respondWith((async () => (await (await caches.open(CACHE)).match(request, { ignoreVary: true, ignoreSearch: true })) || fetch(request))());
  }
});

// Loaded by the worker, independently of an open page.
if (typeof importScripts === 'function') importScripts(new URL('push-worker.js', self.registration.scope).href);
