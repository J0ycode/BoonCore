import { useCallback, useEffect, useId, useReducer, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { Button } from './Button.tsx'
import {
  applyHomography,
  captureReducer,
  clamp01,
  detectPage,
  fitWithin,
  FULL_QUAD,
  GUIDE_ASPECT,
  homography,
  initialCapture,
  isFullQuad,
  quadSize,
  removedPages,
  type CameraGuide,
  type CapturePage,
  type Quad,
} from './capture.ts'
import { Icon } from './Icon.tsx'
import { cameraProblem, type CameraProblem } from './scanner.ts'

/** Long side of every saved page: enough for small print, far smaller (and faster to upload) than a raw photo. */
export const CAPTURE_MAX_SIDE = 2400
const JPEG_QUALITY = 0.9

const PROBLEM_TEXT: Record<CameraProblem, string> = {
  insecure: 'The camera only works on a secure (https) page. Open the app from its https address, or choose photos of the bill instead.',
  unsupported: 'This browser cannot use the camera here. Choose photos or a PDF of the bill instead.',
  denied: 'Camera permission was refused. Allow the camera for this site in the browser settings, then try again.',
  notFound: 'No camera was found on this device. Choose photos or a PDF of the bill instead.',
  busy: 'The camera is in use by another app. Close it and try again.',
  failed: 'The camera could not start. Try again, or choose photos of the bill instead.',
}

// ---------------------------------------------------------------- Canvas helpers

let pageSeq = 0
function canvasOf(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('This browser cannot edit photos')
  return { canvas, ctx }
}
function toPage(canvas: HTMLCanvasElement): Promise<CapturePage> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => {
        if (!blob) return reject(new Error('The photo could not be saved'))
        resolve({ id: `page-${Date.now().toString(36)}-${(pageSeq++).toString(36)}`, blob, url: URL.createObjectURL(blob), width: canvas.width, height: canvas.height })
      },
      'image/jpeg',
      JPEG_QUALITY,
    ),
  )
}

/** The current video frame, downscaled to CAPTURE_MAX_SIDE. */
function grabFrame(video: HTMLVideoElement) {
  const size = fitWithin(video.videoWidth, video.videoHeight, CAPTURE_MAX_SIDE)
  const { canvas, ctx } = canvasOf(size.width, size.height)
  ctx.drawImage(video, 0, 0, size.width, size.height)
  return toPage(canvas)
}

async function rotatePage(page: CapturePage, turn: 1 | -1) {
  const bitmap = await createImageBitmap(page.blob)
  const { canvas, ctx } = canvasOf(bitmap.height, bitmap.width)
  ctx.translate(canvas.width / 2, canvas.height / 2)
  ctx.rotate((turn * Math.PI) / 2)
  ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2)
  bitmap.close()
  return toPage(canvas)
}

/** Crops the four corners out of the photo and straightens them into a rectangle (bilinear perspective warp). */
async function warpPage(page: CapturePage, quad: Quad) {
  const bitmap = await createImageBitmap(page.blob)
  const { width: sw, height: sh } = bitmap
  const src = canvasOf(sw, sh)
  src.ctx.drawImage(bitmap, 0, 0)
  bitmap.close()
  const input = src.ctx.getImageData(0, 0, sw, sh).data
  const corners = quad.map((p) => ({ x: p.x * (sw - 1), y: p.y * (sh - 1) })) as Quad
  const natural = quadSize(corners)
  const { width, height } = fitWithin(Math.max(1, natural.width), Math.max(1, natural.height), CAPTURE_MAX_SIDE)
  const target: Quad = [
    { x: 0, y: 0 },
    { x: width - 1, y: 0 },
    { x: width - 1, y: height - 1 },
    { x: 0, y: height - 1 },
  ]
  const h = homography(target, corners)
  const out = canvasOf(width, height)
  const image = out.ctx.createImageData(width, height)
  const data = image.data
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = applyHomography(h, { x, y })
      const x0 = Math.min(sw - 2, Math.max(0, Math.floor(p.x)))
      const y0 = Math.min(sh - 2, Math.max(0, Math.floor(p.y)))
      const fx = Math.min(1, Math.max(0, p.x - x0))
      const fy = Math.min(1, Math.max(0, p.y - y0))
      const i00 = (y0 * sw + x0) * 4
      const i10 = i00 + 4
      const i01 = i00 + sw * 4
      const i11 = i01 + 4
      const o = (y * width + x) * 4
      for (let c = 0; c < 3; c++) {
        const top = input[i00 + c] + (input[i10 + c] - input[i00 + c]) * fx
        const bottom = input[i01 + c] + (input[i11 + c] - input[i01 + c]) * fx
        data[o + c] = top + (bottom - top) * fy
      }
      data[o + 3] = 255
    }
  }
  out.ctx.putImageData(image, 0, 0)
  return toPage(out.canvas)
}

/** Page corners found automatically on a small greyscale copy; null when no clear page stands out. */
async function findPage(page: CapturePage): Promise<Quad | null> {
  const bitmap = await createImageBitmap(page.blob)
  const { width, height } = fitWithin(bitmap.width, bitmap.height, 200)
  const { ctx } = canvasOf(width, height)
  ctx.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  const rgba = ctx.getImageData(0, 0, width, height).data
  const grey = new Uint8Array(width * height)
  for (let i = 0; i < grey.length; i++) grey[i] = Math.round(0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2])
  return detectPage(grey, width, height)
}

// ---------------------------------------------------------------- Camera

type CameraStatus = 'starting' | 'live' | CameraProblem

/** Rear camera by default (or the chosen device), with torch when the track supports it. Stops when inactive or unmounted. */
function useCamera(active: boolean, deviceId: string | null, attempt: number) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const trackRef = useRef<MediaStreamTrack | null>(null)
  const [status, setStatus] = useState<CameraStatus>('starting')
  const [cameras, setCameras] = useState<{ ids: string[]; current: string | null }>({ ids: [], current: null })
  const [torch, setTorch] = useState({ supported: false, on: false })

  useEffect(() => {
    if (!active) return
    let stopped = false
    let stream: MediaStream | null = null
    const stop = () => {
      stopped = true
      stream?.getTracks().forEach((t) => t.stop())
      trackRef.current = null
      if (videoRef.current) videoRef.current.srcObject = null
    }
    void (async () => {
      setStatus('starting')
      if (!window.isSecureContext) return setStatus('insecure')
      if (!navigator.mediaDevices?.getUserMedia) return setStatus('unsupported')
      const size = { width: { ideal: 3840 }, height: { ideal: 2160 } }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: deviceId ? { deviceId: { exact: deviceId }, ...size } : { facingMode: { ideal: 'environment' }, ...size },
          audio: false,
        })
      } catch (err) {
        if (!stopped) setStatus(cameraProblem(err))
        return
      }
      const video = videoRef.current
      if (stopped || !video) return stop()
      video.srcObject = stream
      await video.play().catch(() => undefined)
      if (stopped) return
      const track = stream.getVideoTracks()[0] ?? null
      trackRef.current = track
      const caps = (track?.getCapabilities?.() ?? {}) as { torch?: boolean }
      setTorch({ supported: Boolean(caps.torch), on: false })
      // Device ids (and a second camera) are only listed once permission is granted.
      const devices = await navigator.mediaDevices.enumerateDevices().catch(() => [])
      if (stopped) return
      setCameras({ ids: devices.filter((d) => d.kind === 'videoinput' && d.deviceId).map((d) => d.deviceId), current: track?.getSettings().deviceId ?? null })
      setStatus('live')
    })()
    return stop
  }, [active, deviceId, attempt])

  const toggleTorch = useCallback(async () => {
    const on = !torch.on
    await trackRef.current?.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] }).catch(() => undefined)
    setTorch((t) => ({ ...t, on }))
  }, [torch.on])

  return { videoRef, status, cameras, torch, toggleTorch }
}

// ---------------------------------------------------------------- Page editor

const CORNER_LABELS = ['Top-left corner', 'Top-right corner', 'Bottom-right corner', 'Bottom-left corner'] as const

function PageEditor({ page, onCancel, onDone }: { page: CapturePage; onCancel: () => void; onDone: (page: CapturePage) => void }) {
  const [work, setWork] = useState(page)
  const [quad, setQuad] = useState<Quad>(FULL_QUAD)
  const [busy, setBusy] = useState<string | null>('Finding the page edges…')
  const [note, setNote] = useState<string | null>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const dragging = useRef<number | null>(null)
  // Intermediate rotations are this editor's to clean up; the page handed back belongs to the caller.
  const created = useRef<CapturePage[]>([])
  const handed = useRef<string | null>(null)

  useEffect(
    () => () => {
      for (const p of created.current) if (p.id !== handed.current) URL.revokeObjectURL(p.url)
    },
    [],
  )

  const autoCrop = useCallback(async (target: CapturePage) => {
    setBusy('Finding the page edges…')
    const found = await findPage(target).catch(() => null)
    setQuad(found ?? FULL_QUAD)
    setNote(found ? 'Page edges found. Drag the corners if they are not quite right.' : 'The page edges could not be found. Drag the corners to the edges of the bill.')
    setBusy(null)
  }, [])

  useEffect(() => {
    void autoCrop(page)
  }, [autoCrop, page])

  const rotate = async (turn: 1 | -1) => {
    setBusy('Rotating…')
    try {
      const next = await rotatePage(work, turn)
      created.current.push(next)
      setWork(next)
      // Corners turn with the photo.
      setQuad((q) => (turn === 1 ? [q[3], q[0], q[1], q[2]].map((p) => ({ x: 1 - p.y, y: p.x })) : [q[1], q[2], q[3], q[0]].map((p) => ({ x: p.y, y: 1 - p.x }))) as Quad)
    } catch {
      setNote('The photo could not be rotated.')
    }
    setBusy(null)
  }

  const apply = async () => {
    if (isFullQuad(quad)) {
      if (work.id === page.id) return onCancel()
      handed.current = work.id
      return onDone(work)
    }
    setBusy('Straightening…')
    try {
      const next = await warpPage(work, quad)
      created.current.push(next)
      handed.current = next.id
      onDone(next)
    } catch {
      setNote('These corners do not make a page. Move them to the four corners of the bill.')
      setBusy(null)
    }
  }

  const moveCorner = (index: number, x: number, y: number) => setQuad((q) => q.map((p, i) => (i === index ? { x: clamp01(x), y: clamp01(y) } : p)) as Quad)
  const onPointer = (e: ReactPointerEvent) => {
    const box = boxRef.current?.getBoundingClientRect()
    if (dragging.current === null || !box) return
    moveCorner(dragging.current, (e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height)
  }
  const onCornerKey = (index: number) => (e: ReactKeyboardEvent) => {
    const step = e.shiftKey ? 0.05 : 0.01
    const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key]
    if (!delta) return
    e.preventDefault()
    moveCorner(index, quad[index].x + delta[0], quad[index].y + delta[1])
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-0 flex-1 items-center justify-center p-4">
        <div
          ref={boxRef}
          className="relative max-h-full touch-none select-none"
          style={{ aspectRatio: `${work.width} / ${work.height}`, height: '100%', maxWidth: '100%' }}
          onPointerMove={onPointer}
          onPointerUp={() => (dragging.current = null)}
          onPointerCancel={() => (dragging.current = null)}
        >
          <img src={work.url} alt="Page being cropped" className="size-full object-contain" draggable={false} />
          <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 size-full">
            <polygon points={quad.map((p) => `${p.x * 100},${p.y * 100}`).join(' ')} fill="rgb(255 255 255 / 0.12)" stroke="#facc15" strokeWidth="0.6" vectorEffect="non-scaling-stroke" />
          </svg>
          {quad.map((p, i) => (
            <button
              key={CORNER_LABELS[i]}
              type="button"
              aria-label={`${CORNER_LABELS[i]}. Use the arrow keys to move it`}
              onKeyDown={onCornerKey(i)}
              onPointerDown={(e) => {
                dragging.current = i
                boxRef.current?.setPointerCapture(e.pointerId)
              }}
              className="absolute size-11 -translate-x-1/2 -translate-y-1/2 cursor-grab rounded-full border-2 border-yellow-400 bg-black/40"
              style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
            />
          ))}
        </div>
      </div>
      <p aria-live="polite" className="min-h-6 px-4 text-center text-sm text-white/80">{busy ?? note}</p>
      <div className="flex flex-wrap justify-center gap-2 px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <Button size="sm" disabled={!!busy} onClick={() => void rotate(-1)}>Rotate left</Button>
        <Button size="sm" disabled={!!busy} onClick={() => void rotate(1)}>Rotate right</Button>
        <Button size="sm" disabled={!!busy} onClick={() => void autoCrop(work)}>Auto crop</Button>
        <Button size="sm" disabled={!!busy} onClick={() => setQuad(FULL_QUAD)}>Whole photo</Button>
        <Button size="sm" variant="plain" className="text-white" disabled={!!busy && busy !== 'Finding the page edges…'} onClick={onCancel}>Cancel</Button>
        <Button size="sm" variant="primary" disabled={!!busy} onClick={() => void apply()}>Apply</Button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- Dialog

type DocumentCaptureProps = {
  title?: string
  submitLabel?: string
  maxPages?: number
  /** Called with the pages in order as JPEG files. The caller uploads and closes the dialog. */
  onSubmit: (files: File[]) => void
  onClose: () => void
  busy?: boolean
  error?: string | null
  /** Offered when the camera cannot start, e.g. a file picker. */
  fallback?: ReactNode
}

/**
 * Full-screen document camera: live preview with an A4 or receipt guide, torch and camera switch, page after page,
 * then review (reorder, retake, rotate, crop and straighten, delete) and submit. Render it only while open: mounting
 * starts the camera and unmounting stops it and frees every captured photo.
 */
export function DocumentCapture({ title = 'Capture bill', submitLabel = 'Upload', maxPages = 8, onSubmit, onClose, busy = false, error, fallback }: DocumentCaptureProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [state, dispatch] = useReducer(captureReducer, maxPages, initialCapture)
  const [deviceId, setDeviceId] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [guide, setGuide] = useState<CameraGuide>('a4')
  const flashRef = useRef<HTMLDivElement>(null)
  const [capturing, setCapturing] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)
  const camera = useCamera(state.mode === 'camera', deviceId, attempt)
  const { videoRef, status } = camera

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])

  // Captured photos are object URLs: free each one when its page goes, and all of them when the dialog closes.
  const shown = useRef<CapturePage[]>([])
  useEffect(() => {
    for (const p of removedPages(shown.current, state.pages)) URL.revokeObjectURL(p.url)
    shown.current = state.pages
  }, [state.pages])
  useEffect(() => () => shown.current.forEach((p) => URL.revokeObjectURL(p.url)), [])

  const capture = useCallback(async () => {
    const video = videoRef.current
    if (status !== 'live' || capturing || !video?.videoWidth) return
    setCapturing(true)
    try {
      const page = await grabFrame(video)
      flashRef.current?.animate([{ opacity: 0.7 }, { opacity: 0 }], { duration: 250, easing: 'ease-out' })
      navigator.vibrate?.(40)
      dispatch({ type: 'captured', page })
    } finally {
      setCapturing(false)
    }
  }, [videoRef, status, capturing])

  useEffect(() => {
    if (state.mode !== 'camera') return
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space' && e.key !== ' ') return
      // Buttons and fields handle their own Space.
      const target = e.target as HTMLElement | null
      if (target?.closest('button, input, select, textarea, a')) return
      e.preventDefault()
      void capture()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [state.mode, capture])

  const requestClose = () => {
    if (state.pages.length && !busy) setConfirmClose(true)
    else onClose()
  }
  const switchCamera = () => {
    const { ids, current } = camera.cameras
    if (ids.length < 2) return
    setDeviceId(ids[(ids.indexOf(current ?? '') + 1) % ids.length])
  }
  const submit = () => onSubmit(state.pages.map((p, i) => new File([p.blob], `page-${i + 1}.jpg`, { type: 'image/jpeg' })))

  const count = state.pages.length
  const problem = status !== 'starting' && status !== 'live' ? PROBLEM_TEXT[status] : null
  const aspect = GUIDE_ASPECT[guide]

  return (
    <dialog
      ref={dialogRef}
      data-scroll-lock=""
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault()
        requestClose()
      }}
      className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none bg-midnight p-0 text-white backdrop:bg-black"
    >
      <div className="flex h-full flex-col">
        <header className="flex shrink-0 items-center justify-between gap-2 py-1.5 pr-1.5 pl-4">
          <h2 id={titleId} className="text-base font-semibold">
            {title}
            <span className="ml-2 text-sm font-normal text-white/70">
              {state.mode === 'camera' && state.retake !== null ? `Retaking page ${state.retake + 1}` : `${count} of ${maxPages} pages`}
            </span>
          </h2>
          <button type="button" onClick={requestClose} aria-label="Close" className="inline-flex size-11 items-center justify-center rounded-lg text-white/80 hover:bg-white/10">
            <Icon name="close" className="size-5" />
          </button>
        </header>

        {confirmClose && (
          <div role="alertdialog" aria-label="Discard pages" className="mx-4 mb-2 flex flex-wrap items-center gap-2 rounded-lg bg-surface px-3 py-2 text-sm text-ink">
            <span className="flex-1">Discard the {count} captured page{count === 1 ? '' : 's'}?</span>
            <Button size="sm" onClick={() => setConfirmClose(false)}>Keep</Button>
            <Button size="sm" variant="critical" onClick={onClose}>Discard</Button>
          </div>
        )}

        {state.mode === 'camera' && (
          <>
            <div className="relative min-h-0 flex-1 overflow-hidden bg-black">
              {problem ? (
                <div className="flex h-full items-center justify-center p-6">
                  <div className="grid max-w-md gap-3 rounded-lg bg-surface p-4 text-ink">
                    <p role="alert" className="text-sm">{problem}</p>
                    <div className="flex flex-wrap gap-2">
                      {status !== 'insecure' && status !== 'unsupported' && status !== 'notFound' && <Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button>}
                      {fallback}
                      {count > 0 && <Button onClick={() => dispatch({ type: 'review' })}>Review pages</Button>}
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  <video ref={videoRef} muted playsInline aria-label="Camera preview" className="size-full object-contain" />
                  {/* Framing guide: the area outside it is dimmed. */}
                  <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
                    <div className="max-h-full max-w-full rounded-md border-2 border-white/90 shadow-[0_0_0_9999px_rgb(0_0_0/0.35)]" style={{ aspectRatio: `${aspect}`, height: '100%' }} />
                  </div>
                  <div ref={flashRef} aria-hidden="true" className="pointer-events-none absolute inset-0 bg-white opacity-0" />
                  <button type="button" aria-label="Capture page (Space)" onClick={() => void capture()} className="absolute inset-0 cursor-pointer focus-visible:outline-offset-[-4px]" />
                  <p aria-live="polite" className="pointer-events-none absolute inset-x-0 bottom-2 text-center text-sm text-white/90">
                    {status === 'starting' ? 'Starting the camera…' : 'Fit the bill inside the frame, then tap or press Space.'}
                  </p>
                </>
              )}
            </div>
            <div className="shrink-0 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
              {count > 0 && (
                <ol aria-label="Captured pages" className="mb-3 flex gap-2 overflow-x-auto">
                  {state.pages.map((p, i) => (
                    <li key={p.id} className="shrink-0">
                      <img src={p.url} alt={`Page ${i + 1}`} className="h-14 w-10 rounded border border-white/40 object-cover" />
                    </li>
                  ))}
                </ol>
              )}
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button size="sm" onClick={() => setGuide((g) => (g === 'a4' ? 'receipt' : 'a4'))}>
                  {guide === 'a4' ? 'Frame: A4' : 'Frame: receipt'}
                </Button>
                {camera.torch.supported && !problem && (
                  <Button size="sm" aria-pressed={camera.torch.on} onClick={() => void camera.toggleTorch()}>{camera.torch.on ? 'Torch off' : 'Torch on'}</Button>
                )}
                {camera.cameras.ids.length > 1 && !problem && <Button size="sm" onClick={switchCamera}>Switch camera</Button>}
                <button
                  type="button"
                  onClick={() => void capture()}
                  disabled={status !== 'live' || capturing}
                  aria-label={state.retake !== null ? `Retake page ${state.retake + 1}` : `Capture page ${count + 1}`}
                  className="mx-2 inline-flex size-16 items-center justify-center rounded-full border-4 border-white bg-white/20 transition-transform active:scale-95 disabled:opacity-40"
                >
                  <span aria-hidden="true" className="size-11 rounded-full bg-white" />
                </button>
                {count > 0 && (
                  <Button size="sm" variant="primary" onClick={() => dispatch({ type: 'review' })}>
                    Done ({count})
                  </Button>
                )}
              </div>
            </div>
          </>
        )}

        {state.mode === 'review' && (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2">
              <ol aria-label="Pages of this bill" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {state.pages.map((p, i) => (
                  <li key={p.id} className="grid gap-2 rounded-lg bg-white/10 p-2">
                    <img src={p.url} alt={`Page ${i + 1}`} className="aspect-[3/4] w-full rounded bg-black object-contain" />
                    <p className="text-sm font-medium">Page {i + 1}</p>
                    <div className="flex flex-wrap gap-1">
                      <Button size="sm" disabled={i === 0 || busy} aria-label={`Move page ${i + 1} earlier`} onClick={() => dispatch({ type: 'move', index: i, by: -1 })}>
                        <Icon name="back" className="size-4" />
                      </Button>
                      <Button size="sm" disabled={i === count - 1 || busy} aria-label={`Move page ${i + 1} later`} onClick={() => dispatch({ type: 'move', index: i, by: 1 })}>
                        <Icon name="next" className="size-4" />
                      </Button>
                      <Button size="sm" disabled={busy} aria-label={`Edit page ${i + 1}`} onClick={() => dispatch({ type: 'edit', index: i })}>Edit</Button>
                      <Button size="sm" disabled={busy} aria-label={`Retake page ${i + 1}`} onClick={() => dispatch({ type: 'retake', index: i })}>Retake</Button>
                      <Button size="sm" variant="critical" disabled={busy} aria-label={`Delete page ${i + 1}`} onClick={() => dispatch({ type: 'delete', index: i })}>
                        <Icon name="trash" className="size-4" />
                      </Button>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
            <div className="shrink-0 border-t border-white/15 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
              {error && <p role="alert" className="mb-2 rounded-lg bg-critical-bg px-3 py-2 text-sm text-critical">{error}</p>}
              <div className="flex flex-wrap items-center justify-end gap-2">
                {count < maxPages && <Button disabled={busy} onClick={() => dispatch({ type: 'camera' })}>Add page</Button>}
                <Button variant="primary" loading={busy} loadingLabel="Uploading…" onClick={submit}>{submitLabel}</Button>
              </div>
            </div>
          </>
        )}

        {state.mode === 'edit' && state.edit !== null && state.pages[state.edit] && (
          <div className="min-h-0 flex-1">
            <PageEditor
              key={state.pages[state.edit].id}
              page={state.pages[state.edit]}
              onCancel={() => dispatch({ type: 'cancelEdit' })}
              onDone={(page) => dispatch({ type: 'edited', page })}
            />
          </div>
        )}
      </div>
    </dialog>
  )
}
