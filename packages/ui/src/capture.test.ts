import { describe, expect, it } from 'vitest'
import {
  applyHomography,
  captureReducer,
  detectPage,
  fitWithin,
  FULL_QUAD,
  homography,
  initialCapture,
  isFullQuad,
  movePage,
  orderQuad,
  otsuThreshold,
  quadSize,
  removedPages,
  type CapturePage,
  type CaptureState,
  type Quad,
} from './capture.ts'

const page = (id: string): CapturePage => ({ id, url: `blob:${id}`, width: 100, height: 140, blob: new Blob([id]) })
const ids = (s: CaptureState) => s.pages.map((p) => p.id)
const run = (state: CaptureState, ...events: Parameters<typeof captureReducer>[1][]) => events.reduce(captureReducer, state)

describe('capture state machine', () => {
  it('keeps the camera open page after page, then reviews', () => {
    let s = run(initialCapture(8), { type: 'captured', page: page('a') }, { type: 'captured', page: page('b') })
    expect(s.mode).toBe('camera')
    expect(ids(s)).toEqual(['a', 'b'])
    s = captureReducer(s, { type: 'review' })
    expect(s.mode).toBe('review')
  })

  it('goes to review at the page limit and refuses more pages', () => {
    let s = run(initialCapture(2), { type: 'captured', page: page('a') }, { type: 'captured', page: page('b') })
    expect(s.mode).toBe('review')
    expect(captureReducer(s, { type: 'camera' })).toBe(s)
    s = captureReducer(s, { type: 'captured', page: page('c') })
    expect(ids(s)).toEqual(['a', 'b'])
  })

  it('cannot review with no pages', () => {
    const s = initialCapture(8)
    expect(captureReducer(s, { type: 'review' })).toBe(s)
  })

  it('retake replaces the page in place and returns to review', () => {
    let s = run(initialCapture(8), { type: 'captured', page: page('a') }, { type: 'captured', page: page('b') }, { type: 'review' })
    s = captureReducer(s, { type: 'retake', index: 0 })
    expect(s).toMatchObject({ mode: 'camera', retake: 0 })
    s = captureReducer(s, { type: 'captured', page: page('a2') })
    expect(s).toMatchObject({ mode: 'review', retake: null })
    expect(ids(s)).toEqual(['a2', 'b'])
  })

  it('edits one page and can cancel', () => {
    let s = run(initialCapture(8), { type: 'captured', page: page('a') }, { type: 'captured', page: page('b') }, { type: 'edit', index: 1 })
    expect(s).toMatchObject({ mode: 'edit', edit: 1 })
    expect(captureReducer(s, { type: 'cancelEdit' })).toMatchObject({ mode: 'review', edit: null })
    s = captureReducer(s, { type: 'edited', page: page('b-cropped') })
    expect(ids(s)).toEqual(['a', 'b-cropped'])
    expect(s.mode).toBe('review')
  })

  it('deletes pages and falls back to the camera when none are left', () => {
    let s = run(initialCapture(8), { type: 'captured', page: page('a') }, { type: 'captured', page: page('b') }, { type: 'review' })
    s = captureReducer(s, { type: 'delete', index: 0 })
    expect(ids(s)).toEqual(['b'])
    expect(s.mode).toBe('review')
    s = captureReducer(s, { type: 'delete', index: 0 })
    expect(s.mode).toBe('camera')
    expect(captureReducer(s, { type: 'delete', index: 5 })).toBe(s)
  })

  it('reorders pages and ignores out-of-range indexes', () => {
    let s = run(initialCapture(8), ...['a', 'b', 'c'].map((id) => ({ type: 'captured' as const, page: page(id) })))
    s = captureReducer(s, { type: 'move', index: 2, by: -1 })
    expect(ids(s)).toEqual(['a', 'c', 'b'])
    s = captureReducer(s, { type: 'move', index: 0, by: -1 })
    expect(ids(s)).toEqual(['a', 'c', 'b'])
    expect(captureReducer(s, { type: 'retake', index: 9 })).toBe(s)
    expect(captureReducer(s, { type: 'edit', index: -1 })).toBe(s)
  })

  it('resets', () => {
    const s = run(initialCapture(3), { type: 'captured', page: page('a') }, { type: 'reset' })
    expect(s).toEqual(initialCapture(3))
  })

  it('lists removed pages so their object URLs can be revoked', () => {
    expect(removedPages([page('a'), page('b'), page('c')], [page('c'), page('a')]).map((p) => p.id)).toEqual(['b'])
  })
})

describe('movePage', () => {
  it('moves by any distance, clamped', () => {
    expect(movePage([1, 2, 3, 4], 0, 2)).toEqual([2, 3, 1, 4])
    expect(movePage([1, 2, 3, 4], 3, -10)).toEqual([4, 1, 2, 3])
    const same = [1, 2]
    expect(movePage(same, 1, 1)).toBe(same)
  })
})

describe('geometry', () => {
  it('downscales to the long side and never enlarges', () => {
    expect(fitWithin(4032, 3024, 2400)).toEqual({ width: 2400, height: 1800 })
    expect(fitWithin(3000, 4000, 2400)).toEqual({ width: 1800, height: 2400 })
    expect(fitWithin(800, 600, 2400)).toEqual({ width: 800, height: 600 })
  })

  it('orders corners clockwise from top-left', () => {
    const q = orderQuad([
      { x: 90, y: 95 },
      { x: 10, y: 5 },
      { x: 5, y: 90 },
      { x: 95, y: 10 },
    ])
    expect(q).toEqual([
      { x: 10, y: 5 },
      { x: 95, y: 10 },
      { x: 90, y: 95 },
      { x: 5, y: 90 },
    ])
  })

  it('maps each corner of a skewed page onto a straight rectangle', () => {
    const from: Quad = [
      { x: 120, y: 80 },
      { x: 900, y: 140 },
      { x: 860, y: 1250 },
      { x: 60, y: 1180 },
    ]
    const { width, height } = quadSize(from)
    const to: Quad = [
      { x: 0, y: 0 },
      { x: width, y: 0 },
      { x: width, y: height },
      { x: 0, y: height },
    ]
    const h = homography(to, from)
    to.forEach((p, i) => {
      const m = applyHomography(h, p)
      expect(m.x).toBeCloseTo(from[i].x, 6)
      expect(m.y).toBeCloseTo(from[i].y, 6)
    })
    expect(() => homography(to, [from[0], from[0], from[0], from[0]])).toThrow()
  })

  it('tells a full-frame crop apart from a real one', () => {
    expect(isFullQuad(FULL_QUAD)).toBe(true)
    expect(isFullQuad([{ x: 0.1, y: 0 }, FULL_QUAD[1], FULL_QUAD[2], FULL_QUAD[3]])).toBe(false)
  })
})

describe('auto crop', () => {
  it('splits a two-tone histogram between the tones', () => {
    const hist = new Array(256).fill(0)
    hist[40] = 500
    hist[220] = 500
    const t = otsuThreshold(hist)
    expect(t).toBeGreaterThanOrEqual(40)
    expect(t).toBeLessThan(220)
  })

  /** A dark table with a light, slightly rotated page on it. */
  function scene(width: number, height: number, quad: Quad) {
    const grey = new Uint8Array(width * height).fill(50)
    const inside = (x: number, y: number) => {
      let sign = 0
      for (let i = 0; i < 4; i++) {
        const a = quad[i]
        const b = quad[(i + 1) % 4]
        const cross = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x)
        if (cross === 0) continue
        if (sign === 0) sign = Math.sign(cross)
        else if (Math.sign(cross) !== sign) return false
      }
      return true
    }
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (inside(x + 0.5, y + 0.5)) grey[y * width + x] = 230
    // Specks of glare on the table must not be mistaken for the page.
    grey[2 * width + 2] = 255
    grey[(height - 3) * width + width - 3] = 255
    return grey
  }

  it('finds the corners of a page on a darker surface', () => {
    const w = 160
    const h = 200
    const page: Quad = [
      { x: 30, y: 20 },
      { x: 130, y: 30 },
      { x: 125, y: 180 },
      { x: 25, y: 170 },
    ]
    const found = detectPage(scene(w, h, page), w, h)
    expect(found).not.toBeNull()
    found!.forEach((p, i) => {
      expect(Math.abs(p.x * w - page[i].x)).toBeLessThan(3)
      expect(Math.abs(p.y * h - page[i].y)).toBeLessThan(3)
    })
  })

  it('gives up on a frame with no page in it', () => {
    expect(detectPage(new Uint8Array(100 * 100).fill(128), 100, 100)).toBeNull()
  })
})
