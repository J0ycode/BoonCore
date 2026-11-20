import { useEffect, useRef, useState } from 'react'
import { Button, type ButtonSize } from './Button.tsx'
import { Dialog } from './Dialog.tsx'
import { Field, Select } from './Form.tsx'
import { acceptScan, CAMERA_PROBLEM_TEXT, cameraProblem, createReadConfirmer, isFrontCamera, loadCameraChoice, pickFormats, saveCameraChoice, SCAN_FORMATS, scanRegion, videoConstraints, zxingFormatName, type CameraProblem, type ScanFormat } from './scanner.ts'

/** The parts of the native BarcodeDetector API used here (not yet in TypeScript's DOM types). */
type DetectedBarcode = { rawValue: string; format: string }
type NativeDetector = { detect: (source: HTMLCanvasElement) => Promise<DetectedBarcode[]> }
type NativeDetectorClass = { new (options: { formats: string[] }): NativeDetector; getSupportedFormats: () => Promise<string[]> }

type Read = { value: string; format: ScanFormat }
type Detect = (frame: HTMLCanvasElement) => Promise<Read | null>

/** Runs acceptScan and keeps the format, so the read can be confirmed. */
function accepted(result: { rawValue?: string | null; format?: string | null }, allowed: readonly ScanFormat[]): Read | null {
  const value = acceptScan(result, allowed)
  return value ? { value, format: result.format as ScanFormat } : null
}

/** Native BarcodeDetector when it reads our formats; otherwise zxing, loaded only now so it stays out of the main bundle. */
async function makeDetector(allowed: readonly ScanFormat[]): Promise<Detect> {
  const Native = (globalThis as { BarcodeDetector?: NativeDetectorClass }).BarcodeDetector
  if (Native) {
    const formats = pickFormats(await Native.getSupportedFormats().catch(() => [])).filter((f) => allowed.includes(f))
    if (formats.length) {
      const detector = new Native({ formats })
      return async (frame) => {
        for (const r of await detector.detect(frame)) {
          const read = accepted(r, allowed)
          if (read) return read
        }
        return null
      }
    }
  }
  const [{ BarcodeFormat, BrowserMultiFormatOneDReader }, { DecodeHintType }] = await Promise.all([import('@zxing/browser'), import('@zxing/library')])
  // Only our formats, and the slower, more thorough search: webcam frames are soft and the labels small.
  const hints = new Map<(typeof DecodeHintType)[keyof typeof DecodeHintType], unknown>([
    [DecodeHintType.POSSIBLE_FORMATS, allowed.map((f) => BarcodeFormat[f.toUpperCase() as keyof typeof BarcodeFormat])],
    [DecodeHintType.TRY_HARDER, true],
  ])
  const reader = new BrowserMultiFormatOneDReader(hints)
  return async (frame) => {
    try {
      const result = reader.decodeFromCanvas(frame)
      return accepted({ rawValue: result.getText(), format: zxingFormatName(BarcodeFormat[result.getBarcodeFormat()]) }, allowed)
    } catch {
      // NotFoundException: no barcode in this frame.
      return null
    }
  }
}

/** Frame variants tried after the plain one, one per tick: mirrored labels and soft, low-contrast webcam frames. */
const VARIANTS = [
  { flip: true, boost: false },
  { flip: false, boost: true },
  { flip: true, boost: true },
] as const

/** Draws the centre band of the (unmirrored) video frame onto the canvas, upscaled, optionally flipped and contrast-boosted. */
function drawFrame(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, video: HTMLVideoElement, variant: { flip: boolean; boost: boolean }) {
  const { sx, sy, sw, sh, dw, dh } = scanRegion(video.videoWidth, video.videoHeight)
  // Setting the size also resets the transform and filter from the previous variant.
  canvas.width = dw
  canvas.height = dh
  if (variant.boost) ctx.filter = 'grayscale(1) contrast(1.8)'
  if (variant.flip) ctx.setTransform(-1, 0, 0, 1, dw, 0)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, dw, dh)
}

/** localStorage, or undefined where touching it throws (blocked storage). */
function storage(): Storage | undefined {
  try {
    return window.localStorage
  } catch {
    return undefined
  }
}

/** Short beep and buzz on a good read, like a USB scanner. Either may be unavailable; that is fine. */
function feedback() {
  navigator.vibrate?.(80)
  try {
    const audio = new AudioContext()
    const tone = audio.createOscillator()
    const gain = audio.createGain()
    tone.frequency.value = 1800
    gain.gain.value = 0.08
    tone.connect(gain).connect(audio.destination)
    tone.start()
    tone.stop(audio.currentTime + 0.12)
    tone.onended = () => void audio.close()
  } catch {
    // No audio output; the vibration (or nothing) is enough.
  }
}

type Status = 'starting' | 'scanning' | CameraProblem
type Camera = { id: string; label: string }

function CameraView({ formats, onResult }: { formats: readonly ScanFormat[]; onResult: (value: string) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const trackRef = useRef<MediaStreamTrack | null>(null)
  const onResultRef = useRef(onResult)
  const [status, setStatus] = useState<Status>('starting')
  const [torch, setTorch] = useState({ supported: false, on: false })
  const [choice, setChoice] = useState(() => loadCameraChoice(storage()))
  const [cameras, setCameras] = useState<Camera[]>([])
  const [active, setActive] = useState({ id: '', mirrored: false })
  const formatsKey = formats.join(',')

  useEffect(() => {
    onResultRef.current = onResult
  })

  useEffect(() => {
    const allowed = formatsKey.split(',') as ScanFormat[]
    let stopped = false
    let stream: MediaStream | null = null
    let timer = 0
    const stop = () => {
      stopped = true
      window.clearTimeout(timer)
      stream?.getTracks().forEach((t) => t.stop())
      trackRef.current = null
    }
    void (async () => {
      if (!window.isSecureContext) return setStatus('insecure')
      if (!navigator.mediaDevices?.getUserMedia) return setStatus('unsupported')
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints(choice), audio: false })
      } catch (err) {
        if (!stopped) setStatus(cameraProblem(err))
        return
      }
      const video = videoRef.current
      if (stopped || !video) return stop()
      video.srcObject = stream
      await video.play().catch(() => undefined)
      const track = stream.getVideoTracks()[0] ?? null
      trackRef.current = track
      const settings = track?.getSettings?.() ?? {}
      setActive({ id: settings.deviceId ?? '', mirrored: isFrontCamera(settings.facingMode, track?.label ?? '') })
      const caps = (track?.getCapabilities?.() ?? {}) as { torch?: boolean; focusMode?: string[] }
      setTorch({ supported: Boolean(caps.torch), on: false })
      if (caps.focusMode?.includes('continuous')) {
        await track?.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] }).catch(() => undefined)
      }
      // Device labels are only readable once permission is granted, so the list is fetched now.
      const devices = await navigator.mediaDevices.enumerateDevices().catch(() => [])
      if (stopped) return
      setCameras(devices.filter((d) => d.kind === 'videoinput' && d.deviceId).map((d, i) => ({ id: d.deviceId, label: d.label || `Camera ${i + 1}` })))
      let detect: Detect
      try {
        detect = await makeDetector(allowed)
      } catch {
        if (!stopped) setStatus('unsupported')
        return stop()
      }
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      if (!ctx) {
        if (!stopped) setStatus('unsupported')
        return stop()
      }
      if (stopped) return
      setStatus('scanning')
      const confirm = createReadConfirmer()
      let pass = 0
      // Each tick decodes the plain frame, then one of the variants in turn, so the rate stays steady.
      const tick = async () => {
        if (stopped) return
        let value: string | null = null
        if (video.videoWidth) {
          for (const variant of [{ flip: false, boost: false }, VARIANTS[pass++ % VARIANTS.length]]) {
            drawFrame(canvas, ctx, video, variant)
            const read = await detect(canvas).catch(() => null)
            if (stopped) return
            value = read && confirm(read.value, read.format, performance.now())
            if (value) break
          }
        }
        if (value) {
          stop()
          feedback()
          onResultRef.current(value)
          return
        }
        timer = window.setTimeout(tick, 120)
      }
      void tick()
    })()
    return stop
  }, [formatsKey, choice])

  const toggleTorch = async () => {
    const on = !torch.on
    await trackRef.current?.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] }).catch(() => undefined)
    setTorch((t) => ({ ...t, on }))
  }

  const pickCamera = (id: string) => {
    saveCameraChoice(storage(), id)
    setStatus('starting')
    setChoice(id)
  }

  const problem = status !== 'starting' && status !== 'scanning' ? CAMERA_PROBLEM_TEXT[status] : null
  return (
    <div>
      {problem ? (
        <p role="alert" className="rounded-lg bg-critical-bg px-3 py-3 text-sm text-critical">{problem}</p>
      ) : (
        <div className="relative aspect-[4/3] w-full overflow-hidden rounded-lg bg-midnight">
          {/* A front camera is shown mirrored, like a selfie view; frames are decoded unmirrored. */}
          <video ref={videoRef} muted playsInline aria-label="Camera preview" className={`size-full object-cover ${active.mirrored ? '-scale-x-100' : ''}`} />
          {/* Aiming guide: hold the barcode inside the box, along the line. */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-[10%] top-1/2 h-1/3 -translate-y-1/2 rounded-md border-2 border-white/90 shadow-[0_0_0_100vmax_rgba(0,0,0,0.35)]">
            <div className="absolute inset-x-2 top-1/2 h-0.5 -translate-y-1/2 bg-red-500/90" />
          </div>
        </div>
      )}
      <p aria-live="polite" className="mt-2 text-sm text-ink/70">
        {status === 'starting' ? 'Starting the camera…' : status === 'scanning' ? 'Hold the barcode inside the box.' : ''}
      </p>
      {!problem && <p className="mt-1 text-sm text-ink/70">Hold the label 10–15 cm from the camera, flat and well lit.</p>}
      {cameras.length > 1 && (
        <Field label="Camera" className="mt-3">
          <Select value={active.id || choice || ''} onChange={(e) => pickCamera(e.target.value)}>
            {cameras.map((c) => (
              <option key={c.id} value={c.id}>{c.label}</option>
            ))}
          </Select>
        </Field>
      )}
      {torch.supported && !problem && (
        <Button className="mt-2" aria-pressed={torch.on} onClick={() => void toggleTorch()}>{torch.on ? 'Torch off' : 'Torch on'}</Button>
      )}
    </div>
  )
}

/**
 * "Scan with camera" for devices without a USB scanner. Reads EAN-13, EAN-8, UPC and Code 128, then calls `onScan`
 * with exactly what a USB scanner would type, and closes. The camera stops when the dialog closes or unmounts.
 */
export function CameraScanButton({
  onScan,
  formats = SCAN_FORMATS,
  label = 'Scan with camera',
  size,
  className,
}: {
  onScan: (value: string) => void
  formats?: readonly ScanFormat[]
  label?: string
  size?: ButtonSize
  className?: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button size={size} className={className} onClick={() => setOpen(true)}>{label}</Button>
      <Dialog open={open} title="Scan a barcode" onClose={() => setOpen(false)}>
        {open && (
          <CameraView
            formats={formats}
            onResult={(value) => {
              setOpen(false)
              onScan(value)
            }}
          />
        )}
        <div className="mt-4 flex justify-end">
          <Button onClick={() => setOpen(false)}>Cancel</Button>
        </div>
      </Dialog>
    </>
  )
}
