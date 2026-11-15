import { describe, expect, it } from 'vitest'
import { shortcutFor } from './shortcuts.ts'

describe('shortcutFor', () => {
  it('maps function keys everywhere, even while typing', () => {
    expect(shortcutFor({ key: 'F10' }, 'typing')).toBe('pay')
    expect(shortcutFor({ key: 'F2' }, 'none')).toBe('search')
    expect(shortcutFor({ key: 'Escape' }, 'typing')).toBe('escape')
    expect(shortcutFor({ key: 'F3' }, 'none')).toBeNull()
    expect(shortcutFor({ key: 'F3', shiftKey: true }, 'typing')).toBe('cash')
  })

  it('never takes line keys while a field has text', () => {
    expect(shortcutFor({ key: '+' }, 'typing')).toBeNull()
    expect(shortcutFor({ key: 'Delete' }, 'typing')).toBeNull()
    expect(shortcutFor({ key: 'ArrowDown' }, 'typing')).toBeNull()
    expect(shortcutFor({ key: 'a' }, 'none')).toBeNull()
  })

  it('uses line keys from the empty scan box or with no field focused', () => {
    expect(shortcutFor({ key: 'ArrowUp' }, 'scanEmpty')).toBe('lineUp')
    expect(shortcutFor({ key: '-' }, 'scanEmpty')).toBe('qtyDown')
    expect(shortcutFor({ key: 'Delete' }, 'none')).toBe('removeLine')
  })

  it('leaves browser and OS combinations alone', () => {
    expect(shortcutFor({ key: 'F5', ctrlKey: true }, 'none')).toBeNull()
    expect(shortcutFor({ key: '+', metaKey: true }, 'none')).toBeNull()
  })
})
