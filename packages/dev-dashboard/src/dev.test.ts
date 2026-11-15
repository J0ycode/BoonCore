import { describe, expect, it } from 'vitest'
import { devQuery, formatBytes, formatMetric, formatRupees, parseAppFilter, parseRange, rangeQuery, rate } from './dev.ts'

describe('rate', () => {
  it('applies Google thresholds inclusively', () => {
    expect(rate('LCP', 2500)).toBe('good')
    expect(rate('LCP', 2501)).toBe('needs-improvement')
    expect(rate('LCP', 4001)).toBe('poor')
    expect(rate('INP', 200)).toBe('good')
    expect(rate('CLS', 0.1)).toBe('good')
    expect(rate('CLS', 0.3)).toBe('poor')
    expect(rate('FCP', 1900)).toBe('needs-improvement')
    expect(rate('TTFB', 800)).toBe('good')
  })
})

describe('formatting', () => {
  it('formats metrics, bytes and missing values', () => {
    expect(formatMetric('LCP', 2340)).toBe('2.34 s')
    expect(formatMetric('INP', 180.4)).toBe('180 ms')
    expect(formatMetric('CLS', 0.05)).toBe('0.050')
    expect(formatMetric('TTFB', null)).toBe('—')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(512)).toBe('512 B')
  })
})

describe('ranges', () => {
  it('falls back to 24h and builds from/to', () => {
    expect(parseRange('7d')).toBe('7d')
    expect(parseRange('1y')).toBe('24h')
    expect(parseRange(null)).toBe('24h')
    const q = rangeQuery('7d', Date.UTC(2026, 10, 14))
    expect(q.get('to')).toBe('2026-11-14T00:00:00.000Z')
    expect(q.get('from')).toBe('2026-11-07T00:00:00.000Z')
  })
})

describe('system switcher', () => {
  it('parses ?app= and falls back to all systems', () => {
    expect(parseAppFilter('pos')).toBe('pos')
    expect(parseAppFilter('ops')).toBe('ops')
    expect(parseAppFilter('other')).toBe('all')
    expect(parseAppFilter('crm')).toBe('all')
    expect(parseAppFilter(null)).toBe('all')
  })

  it('adds app to the query only for one system', () => {
    const now = Date.UTC(2026, 10, 14)
    expect(devQuery('24h', 'all', now).has('app')).toBe(false)
    const q = devQuery('7d', 'store', now)
    expect(q.get('app')).toBe('store')
    expect(q.get('from')).toBe('2026-11-07T00:00:00.000Z')
  })

  it('formats paise as whole rupees', () => {
    expect(formatRupees(129_950)).toBe('₹1,300')
    expect(formatRupees(0)).toBe('₹0')
  })
})
