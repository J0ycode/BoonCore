/* Staff notifications (sales, sign-ins, security alerts) via Web Push. Loaded into the Workbox service worker with importScripts; it adds no
   fetch handling, so the caching rules in vite-pwa.ts are unchanged. */
self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = {}
  }
  const text = (value, fallback) => (typeof value === 'string' && value ? value : fallback)
  event.waitUntil(
    self.registration.showNotification(text(data.title, 'Boon Baby'), {
      body: text(data.body, 'Open the Ops dashboard for details.'),
      icon: '/pwa/icon-192.png',
      badge: '/pwa/icon-192.png',
      // One notification per event key: a newer one for the same login ID, IP, user or order replaces the older one.
      tag: text(data.tag, 'boon-notification'),
      renotify: true,
      data: { url: text(data.url, '') },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  let target
  try {
    target = new URL(event.notification.data && event.notification.data.url)
  } catch {
    target = new URL('/', self.location.origin)
  }
  if (target.protocol !== 'https:' && target.hostname !== 'localhost') target = new URL('/', self.location.origin)
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const open = windows.find((w) => new URL(w.url).origin === target.origin)
      if (open) {
        await open.focus()
        await open.navigate(target.href).catch(() => undefined)
        return
      }
      await self.clients.openWindow(target.href)
    })(),
  )
})
