import { describe, expect, it } from 'vitest'
import { thumbUrl } from './thumb.ts'

const id = '0b0b0b0b-0000-4000-8000-000000000000'

describe('thumbUrl', () => {
  it('uses the 320 rendition when listed', () => {
    expect(thumbUrl(`/uploads/${id}.jpg`, [{ w: 320, url: `/uploads/${id}-320.webp` }, { w: 640, url: `/uploads/${id}-640.webp` }])).toBe(
      `/uploads/${id}-320.webp`,
    )
  })
  it('keeps the original for images smaller than 320px', () => {
    expect(thumbUrl(`/uploads/${id}.png`, [])).toBe(`/uploads/${id}.png`)
  })
  it('derives the rendition name for uploads without a list and leaves other URLs alone', () => {
    expect(thumbUrl(`/uploads/${id}.webp`)).toBe(`/uploads/${id}-320.webp`)
    expect(thumbUrl('/images/seed/romper.jpg', null)).toBe('/images/seed/romper.jpg')
  })
})
