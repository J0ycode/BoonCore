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

/** localStorage key for the camera this browser last picked in the scanner. */
export const CAMERA_CHOICE_KEY = 'boon.scanner.camera'

type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** The saved camera id, or null. Storage can be blocked (private mode, policy), so failures read as "no choice". */
export function loadCameraChoice(store: KeyValueStore | undefined): string | null {
  try {
    return store?.getItem(CAMERA_CHOICE_KEY) || null
  } catch {
    return null
  }
}

/** Remembers (or with null, forgets) the camera picked on this device. Best effort: blocked storage is ignored. */
export function saveCameraChoice(store: KeyValueStore | undefined, deviceId: string | null): void {
  try {
    if (deviceId) store?.setItem(CAMERA_CHOICE_KEY, deviceId)
    else store?.removeItem(CAMERA_CHOICE_KEY)
  } catch {
    // Storage blocked: the choice lasts for this dialog only.
  }
}

/**
 * getUserMedia video constraints. A picked camera is asked for as `ideal`, so an unplugged one falls back to any camera
 * instead of failing; with no pick, phones get the back camera and laptops (front camera only) still get theirs.
 * Resolution is `ideal` too: a 720p webcam gives 720p, a 1080p one gives 1080p, nothing is over-constrained.
 */
export function videoConstraints(deviceId: string | null): MediaTrackConstraints {
  const size = { width: { ideal: 1920 }, height: { ideal: 1080 } }
  return deviceId ? { deviceId: { ideal: deviceId }, ...size } : { facingMode: { ideal: 'environment' }, ...size }
}

/**
 * Whether the preview should be mirrored: true for a user-facing camera, like a selfie view, so moving the label
 * left moves it left on screen. Desktop webcams often report no facingMode; those face the user unless named "back".
 */
export function isFrontCamera(facingMode: string | undefined, label: string): boolean {
  if (facingMode === 'user') return true
  if (facingMode === 'environment') return false
  return !/back|rear|environment/i.test(label)
}

export type ScanRegion = { sx: number; sy: number; sw: number; sh: number; dw: number; dh: number }

/**
 * The part of a video frame to decode: the centre band around the on-screen guide box, in video pixels, plus the size
 * to draw it at. The preview is a 4:3 box with object-cover, so a 16:9 frame has its sides cut off on screen; the band is
 * taken from the visible part only. Small crops are upscaled (at most 2.5x) to ~1280 px wide, which helps zxing read
 * the thin bars of a small label held at arm's length from a 720p webcam.
 */
export function scanRegion(videoWidth: number, videoHeight: number, viewAspect = 4 / 3): ScanRegion {
  const visibleW = Math.min(videoWidth, videoHeight * viewAspect)
  const visibleH = Math.min(videoHeight, videoWidth / viewAspect)
  const sw = Math.round(visibleW * 0.9)
  const sh = Math.round(visibleH * 0.5)
  const sx = Math.round((videoWidth - sw) / 2)
  const sy = Math.round((videoHeight - sh) / 2)
  const scale = Math.min(2.5, Math.max(1, 1280 / Math.max(sw, 1)))
  return { sx, sy, sw, sh, dw: Math.round(sw * scale), dh: Math.round(sh * scale) }
}

/** Formats whose check digit already rules out a misread, so one read is enough. */
const CHECKSUMMED: readonly ScanFormat[] = ['ean_13', 'ean_8', 'upc_a']

/**
 * Guards against misreads from blurry frames: a read is accepted when its format carries a check digit (already
 * verified by acceptScan), or when the same value was read twice within `windowMs`. Returns the accepted value or null.
 */
export function createReadConfirmer(windowMs = 1500): (value: string, format: ScanFormat, now: number) => string | null {
  let last: { value: string; at: number } | null = null
  return (value, format, now) => {
    if (CHECKSUMMED.includes(format)) return value
    if (last && last.value === value && now - last.at <= windowMs) return value
    last = { value, at: now }
    return null
  }
}
