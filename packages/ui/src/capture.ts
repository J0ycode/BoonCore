/**
 * Pure helpers for the document camera (DocumentCapture.tsx): the capture state machine, page ordering, and the
 * geometry behind client-side crop and straighten. Free of DOM APIs so they are unit tested.
 */

export type CapturePage = { id: string; url: string; width: number; height: number; blob: Blob }
export type CaptureMode = 'camera' | 'review' | 'edit'
export type CaptureState = { mode: CaptureMode; pages: CapturePage[]; max: number; retake: number | null; edit: number | null }
export type CaptureEvent =
  | { type: 'captured'; page: CapturePage }
  | { type: 'retake'; index: number }
  | { type: 'edit'; index: number }
  | { type: 'edited'; page: CapturePage }
  | { type: 'cancelEdit' }
  | { type: 'delete'; index: number }
  | { type: 'move'; index: number; by: number }
  | { type: 'camera' }
  | { type: 'review' }
  | { type: 'reset' }

export const initialCapture = (max: number): CaptureState => ({ mode: 'camera', pages: [], max, retake: null, edit: null })

/** Moves one item `by` places, clamped to the list; returns the same array when nothing moves. */
export function movePage<T>(list: readonly T[], index: number, by: number): T[] {
  const to = Math.min(list.length - 1, Math.max(0, index + by))
  if (index < 0 || index >= list.length || to === index) return list as T[]
  const next = list.slice()
  const [item] = next.splice(index, 1)
  next.splice(to, 0, item)
  return next
}

/**
 * Camera -> (capture, capture, ...) -> review -> edit/retake/delete/reorder -> submit.
 * Capturing stays on the camera until the page limit; a retake replaces its page and returns to review.
 */
export function captureReducer(state: CaptureState, event: CaptureEvent): CaptureState {
  const inRange = (i: number) => i >= 0 && i < state.pages.length
  switch (event.type) {
    case 'captured': {
      if (state.retake !== null && inRange(state.retake)) {
        const pages = state.pages.map((p, i) => (i === state.retake ? event.page : p))
        return { ...state, pages, retake: null, mode: 'review' }
      }
      if (state.pages.length >= state.max) return { ...state, mode: 'review' }
      const pages = [...state.pages, event.page]
      return { ...state, pages, retake: null, mode: pages.length >= state.max ? 'review' : 'camera' }
    }
    case 'retake':
      return inRange(event.index) ? { ...state, mode: 'camera', retake: event.index, edit: null } : state
    case 'edit':
      return inRange(event.index) ? { ...state, mode: 'edit', edit: event.index, retake: null } : state
    case 'edited': {
      if (state.edit === null || !inRange(state.edit)) return { ...state, mode: 'review', edit: null }
      return { ...state, pages: state.pages.map((p, i) => (i === state.edit ? event.page : p)), mode: 'review', edit: null }
    }
    case 'cancelEdit':
      return { ...state, mode: 'review', edit: null }
    case 'delete': {
      if (!inRange(event.index)) return state
      const pages = state.pages.filter((_, i) => i !== event.index)
      return { ...state, pages, mode: pages.length ? 'review' : 'camera', retake: null, edit: null }
    }
    case 'move':
      return { ...state, pages: movePage(state.pages, event.index, event.by) }
    case 'camera':
      return state.pages.length < state.max ? { ...state, mode: 'camera', retake: null, edit: null } : state
    case 'review':
      return state.pages.length ? { ...state, mode: 'review', retake: null, edit: null } : state
    case 'reset':
      return initialCapture(state.max)
  }
}

/** Pages present before but not after, so their object URLs can be revoked. */
export const removedPages = (before: readonly CapturePage[], after: readonly CapturePage[]) => {
  const kept = new Set(after.map((p) => p.id))
  return before.filter((p) => !kept.has(p.id))
}

/** Scales a size down (never up) so its long side is at most `max`. */
export function fitWithin(width: number, height: number, max: number) {
  const scale = Math.min(1, max / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

export type Point = { x: number; y: number }
/** Corners in image fractions (0-1), clockwise from top-left. */
export type Quad = [Point, Point, Point, Point]
export const FULL_QUAD: Quad = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
]
export const isFullQuad = (q: Quad, tolerance = 0.005) => q.every((p, i) => Math.abs(p.x - FULL_QUAD[i].x) <= tolerance && Math.abs(p.y - FULL_QUAD[i].y) <= tolerance)
export const clamp01 = (n: number) => Math.min(1, Math.max(0, n))

/** Any four points as top-left, top-right, bottom-right, bottom-left. */
export function orderQuad(points: readonly Point[]): Quad {
  const by = (f: (p: Point) => number, pick: 'min' | 'max') =>
    points.reduce((best, p) => ((pick === 'min' ? f(p) < f(best) : f(p) > f(best)) ? p : best))
  return [by((p) => p.x + p.y, 'min'), by((p) => p.x - p.y, 'max'), by((p) => p.x + p.y, 'max'), by((p) => p.x - p.y, 'min')]
}

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

/** Output size of a straightened quad (pixel corners): the longer of each pair of opposite edges. */
export function quadSize([tl, tr, br, bl]: Quad) {
  return { width: Math.round(Math.max(dist(tl, tr), dist(bl, br))), height: Math.round(Math.max(dist(tl, bl), dist(tr, br))) }
}

/**
 * 3x3 projective transform (row-major, h[8] = 1) mapping each `from` corner onto its `to` corner. Used inverted:
 * for every output pixel, where to sample in the photo.
 */
export function homography(from: Quad, to: Quad): number[] {
  const a: number[][] = []
  for (let i = 0; i < 4; i++) {
    const { x, y } = from[i]
    const { x: u, y: v } = to[i]
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u])
    a.push([0, 0, 0, x, y, 1, -v * x, -v * y, v])
  }
  // Gaussian elimination with partial pivoting on the 8x9 augmented matrix.
  for (let c = 0; c < 8; c++) {
    let pivot = c
    for (let r = c + 1; r < 8; r++) if (Math.abs(a[r][c]) > Math.abs(a[pivot][c])) pivot = r
    if (Math.abs(a[pivot][c]) < 1e-12) throw new Error('The corners do not form a page')
    ;[a[c], a[pivot]] = [a[pivot], a[c]]
    for (let r = 0; r < 8; r++) {
      if (r === c) continue
      const f = a[r][c] / a[c][c]
      for (let k = c; k < 9; k++) a[r][k] -= f * a[c][k]
    }
  }
  return [...a.map((row, i) => row[8] / row[i]), 1]
}

export function applyHomography(h: readonly number[], { x, y }: Point): Point {
  const w = h[6] * x + h[7] * y + h[8]
  return { x: (h[0] * x + h[1] * y + h[2]) / w, y: (h[3] * x + h[4] * y + h[5]) / w }
}

/** Otsu's threshold for a 256-bin grey histogram: the cut that best separates paper from background. */
export function otsuThreshold(histogram: ArrayLike<number>): number {
  let total = 0
  let sum = 0
  for (let i = 0; i < 256; i++) {
    total += histogram[i]
    sum += i * histogram[i]
  }
  let back = 0
  let backSum = 0
  let best = 0
  let threshold = 127
  for (let t = 0; t < 256; t++) {
    back += histogram[t]
    if (!back) continue
    const fore = total - back
    if (!fore) break
    backSum += t * histogram[t]
    const meanBack = backSum / back
    const meanFore = (sum - backSum) / fore
    const between = back * fore * (meanBack - meanFore) ** 2
    if (between > best) {
      best = between
      threshold = t
    }
  }
  return threshold
}

/**
 * Finds a bill on a darker surface in a small greyscale image: the largest connected bright region, and its four
 * extreme corners. Returns fractions of the image, or null when no clear page stands out (the owner crops by hand).
 */
export function detectPage(grey: ArrayLike<number>, width: number, height: number): Quad | null {
  const n = width * height
  const hist = Array.from({ length: 256 }, () => 0)
  for (let i = 0; i < n; i++) hist[grey[i]]++
  const t = otsuThreshold(hist)
  const seen = new Uint8Array(n)
  const stack = new Int32Array(n)
  let bestPixels: number[] = []
  for (let start = 0; start < n; start++) {
    if (seen[start] || grey[start] <= t) continue
    const pixels: number[] = []
    let top = 0
    stack[top++] = start
    seen[start] = 1
    while (top) {
      const p = stack[--top]
      pixels.push(p)
      const x = p % width
      const neighbours = [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]
      for (const q of neighbours) {
        if (q < 0 || q >= n || seen[q] || grey[q] <= t) continue
        seen[q] = 1
        stack[top++] = q
      }
    }
    if (pixels.length > bestPixels.length) bestPixels = pixels
  }
  const share = bestPixels.length / n
  if (share < 0.15 || share > 0.97) return null
  const points = bestPixels.map((p) => ({ x: (p % width) + 0.5, y: Math.floor(p / width) + 0.5 }))
  const quad = orderQuad(points).map((p) => ({ x: clamp01(p.x / width), y: clamp01(p.y / height) })) as Quad
  const { width: w, height: h } = quadSize(quad.map((p) => ({ x: p.x * width, y: p.y * height })) as Quad)
  return w * h > n * 0.1 ? quad : null
}

export type CameraGuide = 'a4' | 'receipt'
/** Framing guide aspect (width / height) for a portrait A4 page or a long till receipt. */
export const GUIDE_ASPECT: Record<CameraGuide, number> = { a4: 1 / Math.SQRT2, receipt: 1 / 2.8 }
