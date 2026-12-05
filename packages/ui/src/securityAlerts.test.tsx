import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { NotificationChips, NotificationSwitches, NotificationsBell } from './SecurityAlerts.tsx'
import {
  PUSH_PROMPT_KEY,
  audienceCategories,
  bellLabel,
  dismissPushPrompt,
  isPushPromptDismissed,
  notificationChips,
  notificationHref,
  pushPromptText,
  toggleCategory,
  unreadBadge,
  vapidKeyBytes,
  detectDeviceClass,
  deviceClassText,
  needsHomeScreenForPush,
} from './securityAlerts.ts'

const memoryStorage = () => {
  const items = new Map<string, string>()
  return {
    items,
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
  }
}

const throwingStorage = {
  getItem: () => {
    throw new Error('blocked')
  },
  setItem: () => {
    throw new Error('blocked')
  },
}

describe('notification bell helpers', () => {
  it('shows no badge when everything is read, the count up to nine, then 9+', () => {
    expect(unreadBadge(0)).toBeNull()
    expect(unreadBadge(1)).toBe('1')
    expect(unreadBadge(9)).toBe('9')
    expect(unreadBadge(10)).toBe('9+')
  })

  it('names the unread count for screen readers', () => {
    expect(bellLabel(0)).toBe('Notifications')
    expect(bellLabel(3)).toBe('Notifications, 3 unread')
  })

  it('renders an accessible bell button before anything loads', () => {
    const html = renderToStaticMarkup(<NotificationsBell audience="owner" />)
    expect(html).toContain('aria-label="Notifications"')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('Loading')
  })

  it('links each category to its ops dashboard view', () => {
    const origin = 'https://ops.test'
    expect(notificationHref({ category: 'SECURITY', kind: 'ip' }, origin)).toBe('https://ops.test/dashboard?severity=SECURITY')
    expect(notificationHref({ category: 'APPROVAL', kind: 'shop-access' }, origin)).toBe('https://ops.test/shop-access')
    expect(notificationHref({ category: 'LOGIN', kind: 'login' }, origin)).toBe('https://ops.test/dashboard?category=auth')
    expect(notificationHref({ category: 'SALE', kind: 'pos-sale' }, origin)).toBe('https://ops.test/dashboard?category=pos')
    expect(notificationHref({ category: 'SALE', kind: 'pos-withdrawal' }, origin)).toBe('https://ops.test/dashboard?category=pos')
    expect(notificationHref({ category: 'SALE', kind: 'pos-damaged-refund' }, origin)).toBe('https://ops.test/dashboard?category=pos')
    expect(notificationHref({ category: 'SALE', kind: 'web-order' }, origin)).toBe('https://ops.test/dashboard?category=orders')
  })
})

describe('category chips', () => {
  it('never offers security to owners', () => {
    expect(audienceCategories('owner')).toEqual(['SALE', 'LOGIN', 'APPROVAL', 'DAY_CLOSE'])
    expect(audienceCategories('developer')).toEqual(['SALE', 'LOGIN', 'SECURITY', 'APPROVAL', 'DAY_CLOSE'])
    expect(notificationChips('owner', { SALE: 2, LOGIN: 1 }).map((c) => c.id)).toEqual(['ALL', 'SALE', 'LOGIN', 'APPROVAL', 'DAY_CLOSE'])
  })

  it('totals unread counts on All and ignores categories the audience cannot see', () => {
    const chips = notificationChips('owner', { SALE: 2, LOGIN: 1, SECURITY: 7 })
    expect(chips).toEqual([
      { id: 'ALL', label: 'All', unread: 3 },
      { id: 'SALE', label: 'Sales', unread: 2 },
      { id: 'LOGIN', label: 'Sign-ins', unread: 1 },
      { id: 'APPROVAL', label: 'Approvals', unread: 0 },
      { id: 'DAY_CLOSE', label: 'Day close', unread: 0 },
    ])
  })

  it('renders pressed state and counts', () => {
    const html = renderToStaticMarkup(<NotificationChips audience="developer" unreadByCategory={{ SECURITY: 4 }} value="SECURITY" onChange={() => undefined} />)
    expect(html).toContain('role="group"')
    expect(html).toMatch(/aria-pressed="true"[^>]*>Security<span[^>]*>4<\/span>/)
    expect(html).toMatch(/aria-pressed="false"[^>]*>All<span[^>]*>4<\/span>/)
  })
})

describe('device switches', () => {
  it('flips one category without touching the others', () => {
    expect(toggleCategory(['SALE', 'LOGIN'], 'LOGIN', false)).toEqual(['SALE'])
    expect(toggleCategory(['SALE'], 'LOGIN', true)).toEqual(['SALE', 'LOGIN'])
    expect(toggleCategory(['SALE'], 'SALE', true)).toEqual(['SALE'])
  })

  it('shows one switch per category with its state, security only for developers', () => {
    const owner = renderToStaticMarkup(<NotificationSwitches audience="owner" className="x" state={{ status: 'on', categories: ['SALE'] }} />)
    expect(owner.match(/role="switch"/g)).toHaveLength(4)
    expect(owner).toMatch(/aria-checked="true"[^>]*>.*Sales/)
    expect(owner).toMatch(/aria-checked="false"[^>]*>.*Sign-ins/)
    expect(owner).not.toContain('Security')
    expect(owner).toMatch(/aria-checked="false"[^>]*>.*Approvals/)
    const dev = renderToStaticMarkup(<NotificationSwitches audience="developer" className="x" state={{ status: 'off', categories: [] }} />)
    expect(dev.match(/aria-checked="false"/g)).toHaveLength(5)
    expect(dev).toContain('Security')
  })

  it('hides the switches where push is unavailable', () => {
    expect(renderToStaticMarkup(<NotificationSwitches audience="owner" className="x" state={{ status: 'unavailable', categories: [] }} />)).toBe('')
  })
})

describe('push prompt', () => {
  it('words the offer per audience', () => {
    expect(pushPromptText('owner')).toBe('Get sales, sign-in and approval notifications on this device?')
    expect(pushPromptText('developer')).toBe('Get sales, sign-in, approval and security notifications on this device?')
  })

  it('remembers a dismissal per device', () => {
    const storage = memoryStorage()
    expect(isPushPromptDismissed(storage)).toBe(false)
    dismissPushPrompt(storage)
    expect(storage.items.get(PUSH_PROMPT_KEY)).toBe('dismissed')
    expect(isPushPromptDismissed(storage)).toBe(true)
  })

  it('never throws when storage is blocked or missing', () => {
    expect(isPushPromptDismissed(throwingStorage)).toBe(false)
    expect(() => dismissPushPrompt(throwingStorage)).not.toThrow()
    expect(isPushPromptDismissed(null)).toBe(false)
  })
})

describe('vapidKeyBytes', () => {
  it('decodes unpadded base64url', () => {
    expect([...vapidKeyBytes('-_8')]).toEqual([0xfb, 0xff])
    expect([...vapidKeyBytes('AQID')]).toEqual([1, 2, 3])
  })
})

describe('device class and iPhone push', () => {
  const iphone = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1' }
  const ipad = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15', maxTouchPoints: 5 }
  const mac = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15', maxTouchPoints: 0 }
  const android = { userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36' }

  it('classes phones and iPads as MOBILE and computers as DESKTOP', () => {
    expect(detectDeviceClass(iphone)).toBe('MOBILE')
    expect(detectDeviceClass(ipad)).toBe('MOBILE')
    expect(detectDeviceClass(android)).toBe('MOBILE')
    expect(detectDeviceClass({ ...mac, userAgentData: { mobile: false } })).toBe('DESKTOP')
    expect(detectDeviceClass(undefined)).toBe('DESKTOP')
  })

  it('asks iPhone and iPad Safari to add to Home Screen, but not the installed app or other devices', () => {
    expect(needsHomeScreenForPush(iphone, false)).toBe(true)
    expect(needsHomeScreenForPush(ipad, false)).toBe(true)
    expect(needsHomeScreenForPush(iphone, true)).toBe(false)
    expect(needsHomeScreenForPush(android, false)).toBe(false)
    expect(needsHomeScreenForPush(mac, false)).toBe(false)
  })

  it('explains what each device class does after logout', () => {
    expect(deviceClassText('MOBILE')).toMatch(/after logout/)
    expect(deviceClassText('DESKTOP')).toMatch(/only while signed in/)
  })
})
