import { request } from './api.ts'

/** A home-screen widget key. The key itself is never listed; only create returns it, once. */
export type WidgetKey = {
  id: number
  name: string
  createdAt: string
  lastUsedAt: string | null
  revokedAt: string | null
  createdByName: string | null
}

export const widgetKeysKey = ['ops', 'widget-keys'] as const
export const fetchWidgetKeys = () => request<{ items: WidgetKey[] }>('GET', '/ops/widget-keys')
export const createWidgetKey = (name: string) => request<{ key: WidgetKey; token: string }>('POST', '/ops/widget-keys', { name })
export const revokeWidgetKey = (id: number) => request<{ ok: true }>('POST', `/ops/widget-keys/${id}/revoke`)

/** The Android widget app (widgets/android), served from apps/ops/public/downloads. */
export const ANDROID_APK_URL = '/downloads/boonbaby-sales-widget.apk'

/** Opens the Android app's setup screen with the key filled in (the user still taps Save). */
export const androidSetupLink = (token: string) => `boonbaby-widget://setup?key=${encodeURIComponent(token)}`

/** The API is served on this site's own origin (Caddy proxies /api on every site). */
export const widgetUrl = (token: string, origin = window.location.origin) =>
  `${origin}/api/widget/today-sales?key=${encodeURIComponent(token)}`
