import { describe, expect, it } from 'vitest'
import { DEFAULT_RESERVE, WEBSITE_STATUS_LABEL } from './products.ts'

describe('website settings', () => {
  it('names every status', () => {
    expect(Object.keys(WEBSITE_STATUS_LABEL).sort()).toEqual(['DRAFT', 'LIVE', 'NOT_LISTED'])
  })

  it('keeps 2 pieces back for the shops by default, matching the API', () => {
    expect(DEFAULT_RESERVE).toBe(2)
  })
})
