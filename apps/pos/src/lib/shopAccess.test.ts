import { describe, expect, it } from 'vitest'
import { accessKey, decisionText, durationText, requestableShops, type MyShopAccess } from './shopAccess.ts'

const shop = (id: number, over: Partial<MyShopAccess> = {}): MyShopAccess => ({
  id,
  name: `Shop ${id}`,
  code: `S${id}`,
  assigned: false,
  grant: null,
  pending: null,
  lastDecision: null,
  ...over,
})

describe('shop access helpers', () => {
  it('offers only shops that are neither assigned nor granted', () => {
    const items = [shop(1, { assigned: true }), shop(2, { grant: { id: 9, validUntil: null } }), shop(3)]
    expect(requestableShops(items).map((s) => s.id)).toEqual([3])
    expect(accessKey(items)).toBe('1,2')
  })

  it('describes durations and decisions', () => {
    expect(durationText(null)).toBe('today only')
    expect(durationText(2)).toBe('2 hours')
    expect(decisionText({ status: 'DENIED', decisionNote: 'Not today' })).toBe('Request denied: Not today')
    expect(decisionText({ status: 'REVOKED', decisionNote: null })).toBe('Access revoked')
  })
})
