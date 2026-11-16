import { describe, expect, it } from 'vitest'
import { barRuns, CODE128_WIDTHS, code128Modules, ean13CheckDigit, ean13Modules, encodeBarcode, isEan13, moduleWidthMm } from './barcodes.ts'

/** Decodes EAN-13 modules back to digits from the standard tables, independent of the encoder's internals. */
function decodeEan13(m: string): string {
  const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011']
  const R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100']
  const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111']
  const parityTable = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL']
  let parity = ''
  let left = ''
  for (let i = 0; i < 6; i++) {
    const chunk = m.slice(3 + i * 7, 10 + i * 7)
    const isL = L.includes(chunk)
    parity += isL ? 'L' : 'G'
    left += (isL ? L : G).indexOf(chunk)
  }
  let right = ''
  for (let i = 0; i < 6; i++) right += R.indexOf(m.slice(50 + i * 7, 57 + i * 7))
  return parityTable.indexOf(parity) + left + right
}

describe('EAN-13 encoder', () => {
  it('checks digits', () => {
    expect(ean13CheckDigit('400638133393')).toBe(1)
    expect(isEan13('4006381333931')).toBe(true)
    expect(isEan13('4006381333932')).toBe(false)
  })

  it('encodes 95 modules with guards that decode back to the same digits', () => {
    for (const code of ['4006381333931', '2000000000015', '8901030865275']) {
      const m = ean13Modules(code)
      expect(m).toHaveLength(95)
      expect(m.slice(0, 3)).toBe('101')
      expect(m.slice(45, 50)).toBe('01010')
      expect(m.slice(92)).toBe('101')
      expect(decodeEan13(m)).toBe(code)
    }
  })
})

describe('Code 128 encoder', () => {
  it('has a well-formed width table', () => {
    expect(CODE128_WIDTHS).toHaveLength(107)
    expect(new Set(CODE128_WIDTHS).size).toBe(107)
    for (const w of CODE128_WIDTHS.slice(0, 106)) {
      const d = [...w].map(Number)
      expect(d.reduce((a, b) => a + b)).toBe(11)
      // Code 128 parity: bar widths (1st, 3rd, 5th) add up to an even number.
      expect((d[0] + d[2] + d[4]) % 2).toBe(0)
    }
  })

  it('encodes start B, data, check and stop', () => {
    const m = code128Modules('AB-12')
    expect(m).toHaveLength((1 + 5 + 1) * 11 + 13)
    expect(m.startsWith('11010010000')).toBe(true) // start B 211214
    expect(m.endsWith('1100011101011')).toBe(true) // stop 2331112
  })

  it('picks EAN-13 for valid EAN codes and Code 128 for the rest', () => {
    expect(encodeBarcode('2000000000015').symbology).toBe('EAN13')
    expect(encodeBarcode('4006381333932').symbology).toBe('CODE128')
    expect(encodeBarcode('SUP-77').symbology).toBe('CODE128')
  })
})

describe('printer dot snapping', () => {
  it('uses whole dots per module at the configured DPI', () => {
    // 113 modules (EAN-13 + quiet zones) in 36.1 mm at 203 dpi = 288 dots, so 2 dots per module.
    expect(moduleWidthMm(113, 36.1, 203)).toBeCloseTo((2 * 25.4) / 203, 6)
    expect(moduleWidthMm(113, 36.1, 300)).toBeCloseTo((3 * 25.4) / 300, 6)
    expect(moduleWidthMm(500, 10, 203)).toBeNull()
  })

  it('groups adjacent bar modules into runs', () => {
    expect(barRuns('0110100111')).toEqual([[1, 2], [4, 1], [7, 3]])
  })
})
