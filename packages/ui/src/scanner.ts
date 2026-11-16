/** Pure helpers for the camera barcode scanner (BarcodeScanner.tsx). Kept free of DOM APIs so they are unit tested. */

/** Formats the shop uses, named as in the native BarcodeDetector API. */
export const SCAN_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'] as const
export type ScanFormat = (typeof SCAN_FORMATS)[number]

const isScanFormat = (f: string): f is ScanFormat => (SCAN_FORMATS as readonly string[]).includes(f)

/** The shop formats a native BarcodeDetector supports; empty means "use the fallback decoder". */
export const pickFormats = (supported: readonly string[]): ScanFormat[] => SCAN_FORMATS.filter((f) => supported.includes(f))

/** zxing's BarcodeFormat enum names ("EAN_13") to the native names ("ean_13"); null for formats the shop does not use. */
export function zxingFormatName(name: string | undefined): ScanFormat | null {
  const lower = (name ?? '').toLowerCase()
  return isScanFormat(lower) ? lower : null
}

/** GS1 mod-10 check for EAN-13, EAN-8 and UPC-A: the last digit must match the weighted sum of the others. */
export function gs1CheckOk(digits: string): boolean {
  if (!/^\d{8,14}$/.test(digits)) return false
  const body = digits.slice(0, -1)
  let sum = 0
  for (let i = 0; i < body.length; i++) sum += Number(body[body.length - 1 - i]) * (i % 2 === 0 ? 3 : 1)
  return (10 - (sum % 10)) % 10 === Number(digits[digits.length - 1])
}

/**
 * Turns one detector result into the text a USB scanner would have typed, or null to keep scanning
 * (a format the shop does not use, an empty read, or a misread that fails its check digit).
 */
export function acceptScan(result: { rawValue?: string | null; format?: string | null }, allowed: readonly ScanFormat[] = SCAN_FORMATS): string | null {
  const value = (result.rawValue ?? '').trim()
  const format = result.format ?? ''
  if (!value || !isScanFormat(format) || !allowed.includes(format)) return null
  if (format === 'ean_13' && !(/^\d{13}$/.test(value) && gs1CheckOk(value))) return null
  if (format === 'ean_8' && !(/^\d{8}$/.test(value) && gs1CheckOk(value))) return null
  if (format === 'upc_a' && !(/^\d{12}$/.test(value) && gs1CheckOk(value))) return null
  if (format === 'upc_e' && !/^\d{6,8}$/.test(value)) return null
  if (format === 'code_128' && !/^[\x20-\x7e]{1,80}$/.test(value)) return null
  return value
}

export type CameraProblem = 'insecure' | 'unsupported' | 'denied' | 'notFound' | 'busy' | 'failed'

/** Why the camera could not start, from a getUserMedia error. */
export function cameraProblem(err: unknown): CameraProblem {
  const name = err instanceof Error || (typeof err === 'object' && err !== null && 'name' in err) ? String((err as { name: unknown }).name) : ''
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') return 'denied'
  if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError') return 'notFound'
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') return 'busy'
  return 'failed'
}

export const CAMERA_PROBLEM_TEXT: Record<CameraProblem, string> = {
  insecure: 'The camera only works on a secure (https) page. Open the app from its https address, or use the USB scanner.',
  unsupported: 'This browser cannot use the camera. Use the USB scanner or type the barcode.',
  denied: 'Camera permission was refused. Allow the camera for this site in the browser settings, then try again.',
  notFound: 'No camera was found on this device. Use the USB scanner or type the barcode.',
  busy: 'The camera is in use by another app. Close it and try again.',
  failed: 'The camera could not start. Try again, or use the USB scanner.',
}
