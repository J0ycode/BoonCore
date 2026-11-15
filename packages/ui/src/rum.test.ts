import { describe, expect, it } from 'vitest'
import { deviceClass, routePattern, sampleRate } from './rum.ts'

describe('routePattern', () => {
  it('builds the pattern from matched routes, not the URL', () => {
    expect(routePattern([{ route: { path: '/' } }, { route: { path: 'p/:slug' } }])).toBe('/p/:slug')
    expect(routePattern([{ route: { path: '/' } }, { route: {} }])).toBe('/')
    expect(routePattern([{ route: {} }, { route: { path: 'account/orders/:orderNo' } }])).toBe('/account/orders/:orderNo')
    expect(routePattern([{ route: { path: '/' } }, { route: { path: '*' } }])).toBe('/*')
  })
})

describe('deviceClass', () => {
  it('splits at 768px', () => {
    expect(deviceClass(390)).toBe('mobile')
    expect(deviceClass(768)).toBe('desktop')
  })
})

describe('sampleRate', () => {
  it('defaults to 1 and rejects out-of-range values', () => {
    expect(sampleRate(undefined)).toBe(1)
    expect(sampleRate('0.25')).toBe(0.25)
    expect(sampleRate('0')).toBe(0)
    expect(sampleRate('5')).toBe(1)
    expect(sampleRate('abc')).toBe(1)
  })
})
