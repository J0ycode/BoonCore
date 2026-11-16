import { describe, expect, it } from 'vitest'
import { nav } from './Layout.tsx'

describe('POS menu', () => {
  it('links Attendance from the app shell (desktop tabs and mobile drawer share this list)', () => {
    expect(nav.map((item) => item.to)).toEqual(['/', '/sales', '/day', '/stock', '/attendance'])
  })
})
