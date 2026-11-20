import { describe, expect, it } from 'vitest'
import { acceptScan, cameraProblem, createReadConfirmer, gs1CheckOk, isFrontCamera, loadCameraChoice, pickFormats, saveCameraChoice, scanRegion, videoConstraints, zxingFormatName } from './scanner.ts'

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

describe('camera choice', () => {
  const memory = () => {
    const data = new Map<string, string>()
    return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) }
  }
  const blocked = {
    getItem: () => {
      throw new Error('SecurityError')
    },
    setItem: () => {
      throw new Error('QuotaExceededError')
    },
    removeItem: () => {
      throw new Error('SecurityError')
    },
  }

  it('remembers and forgets the picked camera', () => {
    const store = memory()
    expect(loadCameraChoice(store)).toBeNull()
    saveCameraChoice(store, 'cam-2')
    expect(loadCameraChoice(store)).toBe('cam-2')
    saveCameraChoice(store, null)
    expect(loadCameraChoice(store)).toBeNull()
  })

  it('treats blocked or missing storage as no choice', () => {
    expect(loadCameraChoice(blocked)).toBeNull()
    expect(() => saveCameraChoice(blocked, 'cam-2')).not.toThrow()
    expect(loadCameraChoice(undefined)).toBeNull()
  })

  it('asks for the back camera by default and a picked camera without over-constraining', () => {
    expect(videoConstraints(null)).toEqual({ facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } })
    expect(videoConstraints('cam-2')).toEqual({ deviceId: { ideal: 'cam-2' }, width: { ideal: 1920 }, height: { ideal: 1080 } })
  })

  it('mirrors user-facing cameras only', () => {
    expect(isFrontCamera('user', '')).toBe(true)
    expect(isFrontCamera('environment', 'Front camera')).toBe(false)
    expect(isFrontCamera(undefined, 'Integrated Webcam (0c45:6a10)')).toBe(true)
    expect(isFrontCamera(undefined, 'camera2 0, facing back')).toBe(false)
  })
})

describe('scan region', () => {
  it('crops the centre of the visible 4:3 part of a 16:9 frame and upscales it', () => {
    const r = scanRegion(1280, 720)
    // Visible part is 960x720: 90% of the width, half the height, centred.
    expect(r).toMatchObject({ sw: 864, sh: 360, sx: 208, sy: 180 })
    expect(r.dw).toBe(1280)
    expect(r.dh).toBe(Math.round(360 * (1280 / 864)))
  })

  it('does not upscale a crop that is already wide, nor beyond 2.5x', () => {
    expect(scanRegion(3840, 2160)).toMatchObject({ dw: 2592, sw: 2592 })
    expect(scanRegion(320, 240).dw).toBe(Math.round(288 * 2.5))
  })
})

describe('read confirmation', () => {
  it('accepts a check-digit format on the first read', () => {
    const confirm = createReadConfirmer()
    expect(confirm('2000000000015', 'ean_13', 0)).toBe('2000000000015')
  })

  it('needs two matching Code 128 reads close together', () => {
    const confirm = createReadConfirmer(1500)
    expect(confirm('ABC-123', 'code_128', 0)).toBeNull()
    expect(confirm('ABC-128', 'code_128', 100)).toBeNull()
    expect(confirm('ABC-128', 'code_128', 200)).toBe('ABC-128')
  })

  it('does not pair reads that are too far apart', () => {
    const confirm = createReadConfirmer(1500)
    expect(confirm('ABC-123', 'code_128', 0)).toBeNull()
    expect(confirm('ABC-123', 'code_128', 2000)).toBeNull()
    expect(confirm('ABC-123', 'code_128', 2100)).toBe('ABC-123')
  })
})
