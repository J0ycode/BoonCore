import { describe, expect, it } from 'vitest'
import { SIZES, srcsetOf } from './images.ts'

describe('srcsetOf', () => {
  it('builds an ascending width descriptor list', () => {
    expect(
      srcsetOf([
        { w: 640, url: '/uploads/a-640.webp' },
        { w: 320, url: '/uploads/a-320.webp' },
      ]),
    ).toBe('/uploads/a-320.webp 320w, /uploads/a-640.webp 640w')
  })
  it('returns undefined for images without renditions so only src is used', () => {
    expect(srcsetOf(null)).toBeUndefined()
    expect(srcsetOf(undefined)).toBeUndefined()
    expect(srcsetOf([])).toBeUndefined()
  })
})

describe('SIZES', () => {
  it('ends every multi-slot value with a bare fallback length', () => {
    for (const value of Object.values(SIZES)) {
      const last = value.split(',').at(-1)?.trim() ?? ''
      expect(last).toMatch(/^\d+(px|vw)$/)
    }
  })
})
