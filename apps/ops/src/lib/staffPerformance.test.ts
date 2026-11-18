import { describe, expect, it } from 'vitest'
import { staffPerformanceCsvUrl } from './staffPerformance.ts'

describe('staffPerformanceCsvUrl', () => {
  it('sends the range and leaves out an unset shop', () => {
    expect(staffPerformanceCsvUrl({ from: '2026-11-01', to: '2026-11-19' })).toBe(
      '/api/admin/ops/reports/staff-performance/export.csv?from=2026-11-01&to=2026-11-19',
    )
    expect(staffPerformanceCsvUrl({ from: '2026-11-01', to: '2026-11-19', locationId: 3 })).toContain('&locationId=3')
  })
})
