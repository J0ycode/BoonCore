import { describe, expect, it } from 'vitest'
import { billFiltersFrom, billsQueryString, istToday, returnsBadge } from './bills.ts'

describe('billFiltersFrom', () => {
  it('defaults the range to today and ignores unknown values', () => {
    expect(billFiltersFrom(new URLSearchParams('method=CHEQUE&shop=x&returns=no'), '2026-11-23')).toEqual({
      from: '2026-11-23',
      to: '2026-11-23',
      locationId: undefined,
      q: undefined,
      cashierId: undefined,
      method: undefined,
      returns: undefined,
      page: 1,
    })
  })

  it('reads every filter from the URL', () => {
    const f = billFiltersFrom(new URLSearchParams('from=2026-11-01&to=2026-11-20&shop=2&q=%2012%20&cashier=7&method=UPI&returns=yes&page=3'))
    expect(f).toEqual({ from: '2026-11-01', to: '2026-11-20', locationId: 2, q: '12', cashierId: 7, method: 'UPI', returns: 'yes', page: 3 })
  })
})

describe('billsQueryString', () => {
  it('sends the range and page size and leaves out unset filters and page 1', () => {
    expect(billsQueryString({ from: '2026-11-01', to: '2026-11-02', page: 1 })).toBe('from=2026-11-01&to=2026-11-02&pageSize=25')
    expect(billsQueryString({ from: '2026-11-01', to: '2026-11-02', locationId: 2, q: 'POSB1-00012', method: 'CARD', returns: 'yes', cashierId: 4, page: 2 })).toBe(
      'from=2026-11-01&to=2026-11-02&pageSize=25&locationId=2&q=POSB1-00012&cashierId=4&method=CARD&returns=yes&page=2',
    )
  })
})

describe('istToday', () => {
  it('rolls over at midnight IST, not UTC', () => {
    expect(istToday(Date.parse('2026-11-22T18:29:00Z'))).toBe('2026-11-22')
    expect(istToday(Date.parse('2026-11-22T18:30:00Z'))).toBe('2026-11-23')
  })
})

describe('returnsBadge', () => {
  it('names returns and exchanges', () => {
    expect(returnsBadge({ returnCount: 0, exchange: false })).toBeNull()
    expect(returnsBadge({ returnCount: 1, exchange: false })).toBe('Return')
    expect(returnsBadge({ returnCount: 2, exchange: true })).toBe('2 returns · Exchange')
  })
})
