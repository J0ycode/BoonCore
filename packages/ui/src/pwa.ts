import { useSyncExternalStore } from 'react'

/** The subset of vite-plugin-pwa's `registerSW` this module uses; apps pass the real one from `virtual:pwa-register`. */
export type RegisterSW = (options: {
  immediate?: boolean
  onNeedRefresh?: () => void
  onNeedReload?: () => void
  onRegisteredSW?: (swUrl: string, registration: ServiceWorkerRegistration | undefined) => void
}) => (reloadPage?: boolean) => Promise<void>

/** Chrome's install prompt event; not in the DOM lib types. */
export type InstallPromptEvent = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

export type PwaState = {
  /** A new version is installed and waiting; the user decides when to reload. */
  updateReady: boolean
  /** The browser offered an install prompt we can trigger from a button. */
  canInstall: boolean
  /** iOS Safari has no install prompt; show "Add to Home Screen" instructions instead. */
  iosInstallHint: boolean
  online: boolean
}

export const UPDATE_CHECK_MS = 60 * 60 * 1000

let state: PwaState = { updateReady: false, canInstall: false, iosInstallHint: false, online: true }
const listeners = new Set<() => void>()
let applyUpdateFn: (() => Promise<void>) | null = null
let reloadRequested = false
let installEvent: InstallPromptEvent | null = null

const set = (patch: Partial<PwaState>) => {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

export const getPwaState = () => state

export function usePwa(): PwaState {
  return useSyncExternalStore(subscribe, getPwaState, getPwaState)
}

/** True for iPhone/iPad Safari not already running from the home screen. iPadOS reports itself as a Mac with touch. */
export function isIosInstallable(nav: { userAgent: string; maxTouchPoints?: number; standalone?: boolean }, standaloneMedia: boolean): boolean {
  if (standaloneMedia || nav.standalone) return false
  const ios = /iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && (nav.maxTouchPoints ?? 0) > 1)
  // Only Safari can add to the home screen on older iOS; in-app browsers (Instagram, FB) cannot.
  const inApp = /FBAN|FBAV|Instagram|Line\//.test(nav.userAgent)
  return ios && !inApp
}

/**
 * Registers the service worker in "prompt" mode: an update never reloads the page by itself. The page reloads only
 * after this tab's user clicks reload, even when another tab of the same app activated the new worker.
 */
export function startPwa(registerSW: RegisterSW, win: Window = window) {
  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh: () => set({ updateReady: true }),
    onNeedReload: () => {
      if (reloadRequested) win.location.reload()
      else set({ updateReady: true })
    },
    onRegisteredSW: (_url, registration) => {
      if (!registration) return
      const check = () => {
        // Skip while offline or mid-install; a failed check just waits for the next tick.
        if (!win.navigator.onLine || registration.installing) return
        registration.update().catch(() => undefined)
      }
      win.setInterval(check, UPDATE_CHECK_MS)
      // Phones resume an installed app from the background instead of reloading it, and background timers stall,
      // so also check each time the app comes back to the screen.
      win.document.addEventListener('visibilitychange', () => {
        if (win.document.visibilityState === 'visible') check()
      })
    },
  })
  applyUpdateFn = () => updateSW(true)
  watchConnection(win)
  watchInstallPrompt(win)
}

/** Activates the waiting worker; the page reloads once it takes control. */
export async function applyUpdate(win: Window = window) {
  reloadRequested = true
  // Already controlled by the new worker (another tab activated it): a plain reload picks it up.
  if (!applyUpdateFn || !win.navigator.serviceWorker?.controller || !(await hasWaitingWorker(win))) {
    win.location.reload()
    return
  }
  await applyUpdateFn()
}

async function hasWaitingWorker(win: Window) {
  const reg = await win.navigator.serviceWorker.getRegistration()
  return Boolean(reg?.waiting)
}

export function watchConnection(win: Window = window) {
  set({ online: win.navigator.onLine })
  win.addEventListener('online', () => set({ online: true }))
  win.addEventListener('offline', () => set({ online: false }))
}

export function watchInstallPrompt(win: Window = window) {
  const standalone = win.matchMedia?.('(display-mode: standalone)').matches ?? false
  set({ iosInstallHint: isIosInstallable(win.navigator as Navigator & { standalone?: boolean }, standalone) })
  win.addEventListener('beforeinstallprompt', (e) => {
    // Suppress the browser's own mini-infobar; the app offers a quiet menu entry instead.
    e.preventDefault()
    installEvent = e as InstallPromptEvent
    set({ canInstall: true })
  })
  win.addEventListener('appinstalled', () => {
    installEvent = null
    set({ canInstall: false, iosInstallHint: false })
  })
}

/** Shows the browser install dialog. A prompt event can be used only once, so it is dropped either way. */
export async function promptInstall(): Promise<boolean> {
  const event = installEvent
  if (!event) return false
  installEvent = null
  set({ canInstall: false })
  await event.prompt()
  const { outcome } = await event.userChoice
  return outcome === 'accepted'
}

/** Test hook: restores the initial state. */
export function resetPwaForTests() {
  state = { updateReady: false, canInstall: false, iosInstallHint: false, online: true }
  applyUpdateFn = null
  reloadRequested = false
  installEvent = null
  listeners.clear()
}
