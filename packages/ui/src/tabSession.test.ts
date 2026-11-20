import { describe, expect, it, vi } from 'vitest'
import { ensureTabSession } from './tabSession.ts'

/** Tabs of one app sharing an in-memory channel, as BroadcastChannel does (a tab never receives its own messages). */
function bus() {
  const tabs: { listeners: ((e: MessageEvent) => void)[] }[] = []
  return () => {
    const me = { listeners: [] as ((e: MessageEvent) => void)[] }
    tabs.push(me)
    return {
      postMessage: (data: unknown) => tabs.filter((t) => t !== me).forEach((t) => t.listeners.forEach((l) => l({ data } as MessageEvent))),
      addEventListener: (_: string, l: (e: MessageEvent) => void) => void me.listeners.push(l),
      removeEventListener: (_: string, l: (e: MessageEvent) => void) => void (me.listeners = me.listeners.filter((x) => x !== l)),
    } as unknown as BroadcastChannel
  }
}
const storage = () => {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }
}

describe('ensureTabSession', () => {
  it('ends the session when no other tab is open, then keeps it on reload of the same tab', async () => {
    const tab = bus()
    const end = vi.fn().mockResolvedValue(undefined)
    const store = storage()
    await ensureTabSession(end, { storage: store, channel: tab(), waitMs: 10 })
    expect(end).toHaveBeenCalledTimes(1)
    await ensureTabSession(end, { storage: store, channel: tab(), waitMs: 10 })
    expect(end).toHaveBeenCalledTimes(1)
  })

  it('keeps the session when another tab of the app answers', async () => {
    const tab = bus()
    await ensureTabSession(vi.fn().mockResolvedValue(undefined), { storage: storage(), channel: tab(), waitMs: 10 })
    const end = vi.fn().mockResolvedValue(undefined)
    await ensureTabSession(end, { storage: storage(), channel: tab(), waitMs: 50 })
    expect(end).not.toHaveBeenCalled()
  })

  it('still loads the app when ending the session fails or nothing is available', async () => {
    await expect(ensureTabSession(() => Promise.reject(new Error('offline')), { storage: null, channel: null })).resolves.toBeUndefined()
  })
})
