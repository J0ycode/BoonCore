import { readFileSync } from 'node:fs'
import type { Plugin } from 'vite'
import { VitePWA, type ManifestOptions } from 'vite-plugin-pwa'

type AppPwaOptions = {
  /** Staff apps are pure SPAs; the shop's HTML is rendered per page by the API's SEO renderer. */
  kind: 'staff' | 'shop'
  name: string
  shortName: string
  description: string
  themeColor: string
  backgroundColor: string
  display?: ManifestOptions['display']
  orientation?: ManifestOptions['orientation']
  categories: string[]
}

const DAY = 24 * 60 * 60

/** Test-site builds (VITE_STAGING=1) put every app on one host, each under its own path (deploy/STAGING.md). */
const staging = process.env.VITE_STAGING === '1'

/** Vite `base` for an app: "/<app>/" in a test-site build, "/" otherwise (the live hosts serve each app at the root). */
export function stagingBase(app: string) {
  return staging ? `/${app}/` : '/'
}

/**
 * The PWA plugin for one app. Rules shared by all five apps:
 * - The built shell (JS, CSS, HTML, icons, the latin Poppins files) is precached with revision hashes.
 * - /api/* has no route at all, so every API request goes straight to the network and is never cached.
 * - /uploads/* images are content-addressed, so they are served cache-first.
 * - A new version installs in the background; @boon/ui/pwa activates it and reloads once the page holds no unsaved work.
 * - Staff apps also import /sw-push.js (staff notifications); it handles push events only, never fetches.
 */
export function appPwa(o: AppPwaOptions) {
  const shop = o.kind === 'shop'
  const pwa = VitePWA({
    // The test site serves all five apps from one origin; one worker per app would fight over it, so it has none.
    disable: staging,
    // "prompt" keeps a new worker waiting so @boon/ui/pwa decides when it is safe to activate it and reload.
    registerType: 'prompt',
    // main.tsx registers through @boon/ui/pwa so updates and install prompts share one store.
    injectRegister: false,
    // The workbox glob already precaches /pwa/*; listing the manifest icons again would duplicate entries.
    includeManifestIcons: false,
    manifest: {
      id: '/',
      name: o.name,
      short_name: o.shortName,
      description: o.description,
      start_url: '/',
      scope: '/',
      display: o.display ?? 'standalone',
      orientation: o.orientation ?? 'any',
      theme_color: o.themeColor,
      background_color: o.backgroundColor,
      lang: 'en-IN',
      dir: 'ltr',
      categories: o.categories,
      icons: [
        { src: '/pwa/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/pwa/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/pwa/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    },
    workbox: {
      // The shop self-hosts Poppins; only the latin subset is precached, other subsets load on demand.
      globPatterns: ['**/*.{js,css,html,png,svg,ico}', ...(shop ? ['assets/poppins-latin-[0-9]*.woff2'] : [])],
      // The shop's index.html is only the renderer's template; caching it would serve pages without their SEO head.
      globIgnores: ['products/**', ...(shop ? ['index.html'] : [])],
      cleanupOutdatedCaches: true,
      ...(!shop && { importScripts: ['/sw-push.js'] }),
      ...(shop
        ? { navigateFallback: null }
        : { navigateFallback: '/index.html', navigateFallbackDenylist: [/^\/api\//, /^\/uploads\//, /^\/downloads\//] }),
      runtimeCaching: [
        ...(shop
          ? [
              {
                // Fresh server-rendered HTML first (per-page head tags and status codes); the last good copy when the
                // network fails; the offline page when nothing is cached.
                urlPattern: ({ request, url }: { request: Request; url: URL }) =>
                  request.mode === 'navigate' && !url.pathname.startsWith('/api/') && !url.pathname.startsWith('/uploads/'),
                handler: 'NetworkFirst' as const,
                options: {
                  cacheName: 'pages',
                  networkTimeoutSeconds: 5,
                  expiration: { maxEntries: 50, maxAgeSeconds: 7 * DAY },
                  cacheableResponse: { statuses: [200] },
                  precacheFallback: { fallbackURL: '/offline.html' },
                },
              },
            ]
          : [
              {
                urlPattern: ({ url }: { url: URL }) => url.origin === 'https://fonts.googleapis.com',
                handler: 'StaleWhileRevalidate' as const,
                options: { cacheName: 'google-fonts-css', expiration: { maxEntries: 10, maxAgeSeconds: 365 * DAY } },
              },
              {
                urlPattern: ({ url }: { url: URL }) => url.origin === 'https://fonts.gstatic.com',
                handler: 'CacheFirst' as const,
                options: {
                  cacheName: 'google-fonts',
                  expiration: { maxEntries: 30, maxAgeSeconds: 365 * DAY },
                  cacheableResponse: { statuses: [0, 200] },
                },
              },
            ]),
        {
          urlPattern: ({ url, sameOrigin }: { url: URL; sameOrigin: boolean }) => sameOrigin && url.pathname.startsWith('/uploads/'),
          handler: 'CacheFirst' as const,
          options: {
            cacheName: 'uploads',
            expiration: { maxEntries: 200, maxAgeSeconds: 30 * DAY, purgeOnQuotaError: true },
            cacheableResponse: { statuses: [200] },
          },
        },
        {
          // Built-in homepage banner photos: kept out of the precache (webp is not globbed), refreshed in the background.
          urlPattern: ({ url, sameOrigin }: { url: URL; sameOrigin: boolean }) => sameOrigin && url.pathname.startsWith('/banners/'),
          handler: 'StaleWhileRevalidate' as const,
          options: {
            cacheName: 'banners',
            expiration: { maxEntries: 20, maxAgeSeconds: 30 * DAY, purgeOnQuotaError: true },
            cacheableResponse: { statuses: [200] },
          },
        },
        {
          // Hashed build files left out of the precache (other font subsets); immutable by name.
          urlPattern: ({ url, sameOrigin }: { url: URL; sameOrigin: boolean }) => sameOrigin && url.pathname.startsWith('/assets/'),
          handler: 'CacheFirst' as const,
          options: {
            cacheName: 'assets',
            expiration: { maxEntries: 60, maxAgeSeconds: 365 * DAY, purgeOnQuotaError: true },
            cacheableResponse: { statuses: [200] },
          },
        },
      ],
    },
  })
  return shop ? [releaseVersion(), ...pwa] : [releaseVersion(), pushHandler(), ...pwa]
}

/** Embeds the repo's VERSION ("1.4", bumped by deploy/push.sh) as __APP_VERSION__ ("V1.4") for the staff menus. */
function releaseVersion(): Plugin {
  const version = `V${readFileSync(new URL('../../VERSION', import.meta.url), 'utf8').trim()}`
  return { name: 'boon-release-version', config: () => ({ define: { __APP_VERSION__: JSON.stringify(version) } }) }
}

/** Emits packages/ui/sw-push.js as /sw-push.js in a staff app's build, ready for the service worker to import. */
function pushHandler(): Plugin {
  return {
    name: 'boon-sw-push',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'sw-push.js', source: readFileSync(new URL('./sw-push.js', import.meta.url)) })
    },
  }
}
