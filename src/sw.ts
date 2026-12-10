import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import { clientsClaim } from 'workbox-core';
import { ExpirationPlugin } from 'workbox-expiration';
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkOnly } from 'workbox-strategies';

/*
 * Custom service worker (vite-plugin-pwa injectManifest strategy).
 *
 * This replaces the generated SW because Web Push needs a `push` listener,
 * which generateSW cannot provide. Everything else is kept identical to
 * the previous generated worker:
 * - precache the app shell (injected manifest below)
 * - navigate fallback to /index.html (except /api)
 * - Google Fonts CacheFirst; Supabase auth and all non-GET Supabase
 *   requests NetworkOnly, and no GET data-API runtime caching — an
 *   authenticated response must never be served from a shared cache.
 *
 * Excluded from tsconfig.app typechecking (DOM + WebWorker libs conflict);
 * the plugin transpiles this file separately.
 */

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

void clientsClaim();
self.skipWaiting();

registerRoute(
  new NavigationRoute(createHandlerBoundToURL('/index.html'), {
    denylist: [/^\/api/],
  }),
);

registerRoute(
  /^https:\/\/fonts\.googleapis\.com\/.*/i,
  new CacheFirst({
    cacheName: 'google-fonts-stylesheets',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 10,
        maxAgeSeconds: 60 * 60 * 24 * 365,
      }),
    ],
  }),
);

registerRoute(
  /^https:\/\/fonts\.gstatic\.com\/.*/i,
  new CacheFirst({
    cacheName: 'google-fonts-webfonts',
    plugins: [
      new CacheableResponsePlugin({ statuses: [0, 200] }),
      new ExpirationPlugin({
        maxEntries: 30,
        maxAgeSeconds: 60 * 60 * 24 * 365,
      }),
    ],
  }),
);

registerRoute(
  ({ url }) =>
    url.hostname.endsWith('.supabase.co') && url.pathname.startsWith('/auth/'),
  new NetworkOnly(),
);

registerRoute(
  ({ url, request }) =>
    url.hostname.endsWith('.supabase.co') && request.method !== 'GET',
  new NetworkOnly(),
);

/* ------------------------------------------------------------------ */
/* Web Push                                                            */
/* ------------------------------------------------------------------ */

interface PushPayload {
  title?: string;
  body?: string;
  url?: string;
  tag?: string;
}

/** Only same-origin absolute paths may be navigation targets. */
function safeTargetUrl(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//')) {
    return '/app/dashboard';
  }
  return raw;
}

self.addEventListener('push', (event) => {
  let payload: PushPayload;
  try {
    payload = (event.data?.json() as PushPayload | undefined) ?? {};
  } catch {
    payload = { body: event.data?.text() };
  }

  const title = payload.title?.trim() || 'Smart Todo reminder';
  const body = payload.body?.trim() || 'You have a task reminder.';
  const url = safeTargetUrl(payload.url);

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/pwa-icon-192.png',
      badge: '/pwa-icon-192.png',
      tag: payload.tag,
      data: { url },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = safeTargetUrl(
    (event.notification.data as { url?: unknown } | undefined)?.url,
  );

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(async (windowClients) => {
        for (const client of windowClients) {
          if ('focus' in client) {
            await client.focus();
            if ('navigate' in client) {
              await client.navigate(url);
            }
            return;
          }
        }
        await self.clients.openWindow(url);
      }),
  );
});
