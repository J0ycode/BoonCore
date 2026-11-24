import { useRef, type MouseEvent, type TouchEvent } from 'react'

/** Movement (px) before a touch is classed as a horizontal swipe or a vertical scroll. */
const SLOP = 10

type SwipeOptions = {
  /** Finger is down (before the direction is known). */
  onStart?: () => void
  /** Horizontal drag in progress; dx is px from the start point. */
  onMove?: (dx: number) => void
  /** Finger lifted or the gesture was cancelled. dx/velocity (px/ms) are 0 unless it was a horizontal swipe. */
  onEnd?: (dx: number, velocity: number) => void
}

/**
 * Touch swipe handlers for horizontal gestures. Vertical movement is left to the browser
 * (pair with `touch-action: pan-y`), and a click right after a swipe is swallowed so a drag
 * across a link does not open it while a plain tap still does.
 */
export function useSwipe({ onStart, onMove, onEnd }: SwipeOptions) {
  const g = useRef({ x: 0, y: 0, t: 0, dx: 0, axis: null as 'x' | 'y' | null, swiped: false })

  const finish = () => {
    const s = g.current
    const horizontal = s.axis === 'x'
    const velocity = horizontal ? s.dx / Math.max(1, performance.now() - s.t) : 0
    s.axis = null
    onEnd?.(horizontal ? s.dx : 0, velocity)
  }

  return {
    onTouchStart: (e: TouchEvent) => {
      const p = e.touches[0]
      g.current = { x: p.clientX, y: p.clientY, t: performance.now(), dx: 0, axis: null, swiped: false }
      onStart?.()
    },
    onTouchMove: (e: TouchEvent) => {
      const s = g.current
      const p = e.touches[0]
      const dx = p.clientX - s.x
      const dy = p.clientY - s.y
      if (!s.axis) {
        if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return
        s.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
        s.swiped = s.axis === 'x'
      }
      if (s.axis !== 'x') return
      s.dx = dx
      onMove?.(dx)
    },
    onTouchEnd: finish,
    onTouchCancel: finish,
    onClickCapture: (e: MouseEvent) => {
      if (!g.current.swiped) return
      g.current.swiped = false
      e.preventDefault()
      e.stopPropagation()
    },
  }
}
