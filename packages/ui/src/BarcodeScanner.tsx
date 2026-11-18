import { useEffect, useRef, useState } from 'react'
import { Button, type ButtonSize } from './Button.tsx'
import { Dialog } from './Dialog.tsx'
import { acceptScan, CAMERA_PROBLEM_TEXT, cameraProblem, pickFormats, SCAN_FORMATS, zxingFormatName, type CameraProblem, type ScanFormat } from './scanner.ts'

/** The parts of the native BarcodeDetector API used here (not yet in TypeScript's DOM types). */
type DetectedBarcode = { rawValue: string; format: string }
type NativeDetector = { detect: (source: HTMLVideoElement) => Promise<DetectedBarcode[]> }
type NativeDetectorClass = { new (options: { formats: string[] }): NativeDetector; getSupportedFormats: () => Promise<string[]> }

type Detect = (video: HTMLVideoElement) => Promise<string | null>

/** Native BarcodeDetector when it reads our formats; otherwise zxing, loaded only now so it stays out of the main bundle. */
async function makeDetector(allowed: readonly ScanFormat[]): Promise<Detect> {
  const Native = (globalThis as { BarcodeDetector?: NativeDetectorClass }).BarcodeDetector
  if (Native) {
    const formats = pickFormats(await Native.getSupportedFormats().catch(() => [])).filter((f) => allowed.includes(f))
    if (formats.length) {
      const detector = new Native({ formats })
      return async (video) => {
        for (const r of await detector.detect(video)) {
          const value = acceptScan(r, allowed)
          if (value) return value
        }
        return null
      }
    }
  }
  const { BarcodeFormat, BrowserMultiFormatOneDReader } = await import('@zxing/browser')
  const reader = new BrowserMultiFormatOneDReader()
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  return async (video) => {
    if (!ctx || !video.videoWidth) return null
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    ctx.drawImage(video, 0, 0)
    try {
      const result = reader.decodeFromCanvas(canvas)
      return acceptScan({ rawValue: result.getText(), format: zxingFormatName(BarcodeFormat[result.getBarcodeFormat()]) }, allowed)
    } catch {
      // NotFoundException: no barcode in this frame.
      return null
    }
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

function CameraView({ formats, onResult }: { formats: readonly ScanFormat[]; onResult: (value: string) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const trackRef = useRef<MediaStreamTrack | null>(null)
  const onResultRef = useRef(onResult)
  const [status, setStatus] = useState<Status>('starting')
  const [torch, setTorch] = useState({ supported: false, on: false })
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
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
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
      const caps = (track?.getCapabilities?.() ?? {}) as { torch?: boolean }
      setTorch({ supported: Boolean(caps.torch), on: false })
      let detect: Detect
      try {
        detect = await makeDetector(allowed)
      } catch {
        if (!stopped) setStatus('unsupported')
        return stop()
      }
      if (stopped) return
      setStatus('scanning')
      const tick = async () => {
        if (stopped) return
        const value = await detect(video).catch(() => null)
        if (stopped) return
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
  }, [formatsKey])

  const toggleTorch = async () => {
    const on = !torch.on
    await trackRef.current?.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] }).catch(() => undefined)
    setTorch((t) => ({ ...t, on }))
  }

  const problem = status !== 'starting' && status !== 'scanning' ? CAMERA_PROBLEM_TEXT[status] : null
  return (
    <div>
      {problem ? (
        <p role="alert" className="rounded-lg bg-critical-bg px-3 py-3 text-sm text-critical">{problem}</p>
      ) : (
        <div className="relative aspect-[4/3] w-full overflow-hidden rounded-lg bg-midnight">
          <video ref={videoRef} muted playsInline aria-label="Camera preview" className="size-full object-cover" />
          {/* Aiming guide: hold the barcode inside the box, along the line. */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-[10%] top-1/2 h-1/3 -translate-y-1/2 rounded-md border-2 border-white/90">
            <div className="absolute inset-x-2 top-1/2 h-0.5 -translate-y-1/2 bg-red-500/90" />
          </div>
        </div>
      )}
      <p aria-live="polite" className="mt-2 text-sm text-ink/70">
        {status === 'starting' ? 'Starting the camera…' : status === 'scanning' ? 'Hold the barcode inside the box.' : ''}
      </p>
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
