import { describe, expect, it } from 'vitest'
import { acceptScan, cameraProblem, gs1CheckOk, pickFormats, zxingFormatName } from './scanner.ts'

describe('format filter', () => {
  it('keeps only the shop formats a native detector supports', () => {
    expect(pickFormats(['qr_code', 'ean_13', 'code_128', 'aztec'])).toEqual(['ean_13', 'code_128'])
    expect(pickFormats([])).toEqual([])
  })

  it('maps zxing format names', () => {
    expect(zxingFormatName('EAN_13')).toBe('ean_13')
    expect(zxingFormatName('CODE_128')).toBe('code_128')
    expect(zxingFormatName('QR_CODE')).toBeNull()
    expect(zxingFormatName(undefined)).toBeNull()
  })
})

describe('decode result handling', () => {
  it('checks GS1 check digits', () => {
    expect(gs1CheckOk('2000000000015')).toBe(true)
    expect(gs1CheckOk('2000000000016')).toBe(false)
    expect(gs1CheckOk('96385074')).toBe(true) // EAN-8
    expect(gs1CheckOk('036000291452')).toBe(true) // UPC-A
  })

  it('returns the text a USB scanner would type', () => {
    expect(acceptScan({ rawValue: ' 2000000000015 ', format: 'ean_13' })).toBe('2000000000015')
    expect(acceptScan({ rawValue: 'SUP-77', format: 'code_128' })).toBe('SUP-77')
    expect(acceptScan({ rawValue: '036000291452', format: 'upc_a' })).toBe('036000291452')
  })

  it('ignores misreads, empty reads and other formats', () => {
    expect(acceptScan({ rawValue: '2000000000016', format: 'ean_13' })).toBeNull()
    expect(acceptScan({ rawValue: '', format: 'ean_13' })).toBeNull()
    expect(acceptScan({ rawValue: 'https://x', format: 'qr_code' })).toBeNull()
    expect(acceptScan({ rawValue: 'SUP-77', format: 'code_128' }, ['ean_13'])).toBeNull()
  })

  it('explains camera errors', () => {
    expect(cameraProblem(new DOMException('no', 'NotAllowedError'))).toBe('denied')
    expect(cameraProblem({ name: 'NotFoundError' })).toBe('notFound')
    expect(cameraProblem({ name: 'NotReadableError' })).toBe('busy')
    expect(cameraProblem(new Error('x'))).toBe('failed')
  })
})
