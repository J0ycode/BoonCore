import type { StaffUser } from './api.ts'

/** Parts of the website admin. The API enforces the same rules; this only decides what to show. */
export type Area = 'dashboard' | 'orders' | 'products' | 'stock' | 'otp' | 'settings' | 'content' | 'developer'

/** Landing page of each area, in menu order. */
const areaHome: [Area, string][] = [
  ['dashboard', '/'],
  ['orders', '/orders'],
  ['products', '/products'],
  ['stock', '/website-stock'],
  ['otp', '/otp-requests'],
  ['settings', '/settings'],
  ['content', '/content/banners'],
  ['developer', '/developer'],
]

export function canUse(user: StaffUser, area: Area) {
  // The developer dashboard is DEVELOPER only.
  if (area === 'developer') return user.role === 'DEVELOPER'
  if (user.role === 'DEVELOPER' || user.role === 'OWNER') return true
  if (area === 'otp') return user.canSendOtp
  return user.role === 'STORE_STAFF' && (area === 'products' || area === 'stock')
}

/** First page the user may open, or null when the website admin is closed to them. */
export const homePath = (user: StaffUser) => areaHome.find(([area]) => canUse(user, area))?.[1] ?? null
