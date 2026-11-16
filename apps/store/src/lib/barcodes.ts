/**
 * Tiny in-repo barcode encoders for shelf labels. EAN-13 for our generated in-store codes (and supplier EAN-13s);
 * Code 128 (set B) for any other supplier code. Output is a string of modules: "1" = bar, "0" = space.
 */

const EAN_L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011']
const invert = (bits: string) => bits.replace(/[01]/g, (b) => (b === '1' ? '0' : '1'))
const EAN_R = EAN_L.map(invert)
const EAN_G = EAN_R.map((r) => [...r].reverse().join(''))
/** Left-half L/G pattern chosen by the first digit. */
const EAN_PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL']

export function ean13CheckDigit(first12: string): number {
  let sum = 0
  for (let i = 0; i < 12; i++) sum += Number(first12[i]) * (i % 2 === 0 ? 1 : 3)
  return (10 - (sum % 10)) % 10
}

export const isEan13 = (code: string) => /^\d{13}$/.test(code) && ean13CheckDigit(code.slice(0, 12)) === Number(code[12])

/** 95 modules: start guard, 6 left digits, centre guard, 6 right digits, end guard. */
export function ean13Modules(code: string): string {
  if (!isEan13(code)) throw new Error('Not a valid EAN-13')
  const parity = EAN_PARITY[Number(code[0])]
  let out = '101'
  for (let i = 1; i <= 6; i++) out += (parity[i - 1] === 'L' ? EAN_L : EAN_G)[Number(code[i])]
  out += '01010'
  for (let i = 7; i <= 12; i++) out += EAN_R[Number(code[i])]
  return out + '101'
}

/** Module indexes of the EAN-13 guard bars, which are drawn longer than the digit bars. */
export const isEanGuardModule = (i: number) => i < 3 || (i >= 45 && i < 50) || i >= 92

/** Code 128 bar/space widths for values 0-105, then the stop pattern. Each symbol is 11 modules; stop is 13. */
export const CODE128_WIDTHS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
]
const START_B = 104
const STOP = 106

const widthsToModules = (widths: string) => [...widths].map((w, i) => (i % 2 === 0 ? '1' : '0').repeat(Number(w))).join('')

export const isCode128B = (text: string) => /^[\x20-\x7e]{1,48}$/.test(text)

/** Code 128 set B: start B, one symbol per character (ASCII 32-126), modulo-103 check symbol, stop. */
export function code128Modules(text: string): string {
  if (!isCode128B(text)) throw new Error('Code 128 B needs printable ASCII')
  const values = [...text].map((c) => c.charCodeAt(0) - 32)
  const check = (START_B + values.reduce((sum, v, i) => sum + v * (i + 1), 0)) % 103
  return [START_B, ...values, check, STOP].map((v) => widthsToModules(CODE128_WIDTHS[v])).join('')
}

export type Symbology = 'EAN13' | 'CODE128'

/** The modules for a stored barcode: EAN-13 when it is one, Code 128 otherwise. */
export function encodeBarcode(code: string): { symbology: Symbology; modules: string; quietLeft: number; quietRight: number } {
  if (isEan13(code)) return { symbology: 'EAN13', modules: ean13Modules(code), quietLeft: 11, quietRight: 7 }
  return { symbology: 'CODE128', modules: code128Modules(code), quietLeft: 10, quietRight: 10 }
}

/**
 * Bar module width snapped to whole printer dots so every bar edge lands on a dot boundary (no grey, anti-aliased bars).
 * Returns the module width in mm, or null when even 1 dot per module will not fit the space.
 */
export function moduleWidthMm(totalModules: number, availableMm: number, dpi: number): number | null {
  const dotMm = 25.4 / dpi
  const dots = Math.floor(availableMm / dotMm / totalModules)
  return dots >= 1 ? dots * dotMm : null
}

/** Runs of bars as [startModule, widthInModules], for drawing one rect per bar. */
export function barRuns(modules: string): [number, number][] {
  const runs: [number, number][] = []
  for (let i = 0; i < modules.length; i++) {
    if (modules[i] !== '1') continue
    const start = i
    while (modules[i + 1] === '1') i++
    runs.push([start, i - start + 1])
  }
  return runs
}
