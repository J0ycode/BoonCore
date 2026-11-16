import { describe, expect, it } from 'vitest'
import { pickStatusText } from './orders.ts'

describe('pickStatusText', () => {
  it('shows the latest shop pick step and who did it', () => {
    expect(pickStatusText(undefined)).toBe('Not picked yet')
    const base = { locationId: 1, pickedAt: null, handedOverAt: null, pickedBy: null, handedOverBy: null }
    expect(pickStatusText(base)).toBe('Not picked yet')
    expect(pickStatusText({ ...base, pickedAt: '2026-11-15T10:00:00Z', pickedBy: { name: 'Asha' } })).toBe('Picked by Asha')
    expect(
      pickStatusText({ ...base, pickedAt: '2026-11-15T10:00:00Z', handedOverAt: '2026-11-15T11:00:00Z', handedOverBy: { name: 'Ravi' } }),
    ).toBe('Handed over by Ravi')
  })
})
