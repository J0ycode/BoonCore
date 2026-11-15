import { describe, expect, it } from 'vitest'
import { avatarColour, avatarInitial, avatarPalette, contrastRatio } from './avatar.ts'

describe('avatarColour', () => {
  it('is deterministic for the same key', () => {
    expect(avatarColour(42)).toBe(avatarColour(42))
    expect(avatarColour('9876543210')).toBe(avatarColour('9876543210'))
  })

  it('only returns palette colours and spreads keys across them', () => {
    const seen = new Set<string>()
    for (let id = 1; id <= 200; id++) {
      const c = avatarColour(id)
      expect(avatarPalette).toContain(c)
      seen.add(c.name)
    }
    expect(seen.size).toBe(avatarPalette.length)
  })

  it('pairs every background with AA-contrast text', () => {
    for (const c of avatarPalette) expect(contrastRatio(c.bg, c.fg)).toBeGreaterThanOrEqual(4.5)
  })
})

describe('avatarInitial', () => {
  it('uses the first letter of the first name, uppercased', () => {
    expect(avatarInitial('priya sharma')).toBe('P')
    expect(avatarInitial('Anil Kumar Reddy')).toBe('A')
  })

  it('ignores extra whitespace', () => {
    expect(avatarInitial('   ravi   teja ')).toBe('R')
    expect(avatarInitial('\tmeena\n')).toBe('M')
  })

  it('keeps a whole non-Latin grapheme', () => {
    expect(avatarInitial('ஜோதி')).toBe('ஜோ')
    expect(avatarInitial('अनीता देवी')).toBe('अ')
    expect(avatarInitial('élodie')).toBe('É')
  })

  it('returns null when there is no letter', () => {
    expect(avatarInitial('')).toBeNull()
    expect(avatarInitial('   ')).toBeNull()
    expect(avatarInitial(null)).toBeNull()
    expect(avatarInitial('123')).toBeNull()
  })
})
