import { useEffect, useSyncExternalStore } from 'react'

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
  /** The browser offered an install prompt we can trigger from a button. */
  canInstall: boolean
  /** iOS Safari has no install prompt; show "Add to Home Screen" instructions instead. */
  iosInstallHint: boolean
  online: boolean
}

/** How often a long-open app (a till left on all day) asks the server for a new version. */
export const UPDATE_CHECK_MS = 5 * 60 * 1000

declare const __APP_VERSION__: string
/** This build's release version ("V1.4"), embedded by @boon/ui/vite-pwa; "dev" where nothing embeds it (tests). */
export const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev'

/** Anything with react-router's `router.subscribe`; each navigation is a chance to reload. */
type Navigation = { subscribe: (fn: (state: { location: { pathname: string; search: string } }) => void) => () => void }

export type PwaOptions = {
  /** An app-specific "not now", e.g. the shop's checkout and payment pages. */
  busy?: () => boolean
  router?: Navigation
}

let state: PwaState = { canInstall: false, iosInstallHint: false, online: true }
const listeners = new Set<() => void>()
let applyUpdateFn: (() => Promise<void>) | null = null
let reloadRequested = false
let installEvent: InstallPromptEvent | null = null
let updateReady = false
let applying = false
let tryUpdate: () => void = () => undefined
const holds = new Set<symbol>()
/** Fields the user typed into; one still on screen and not empty is unsaved input. */
const touched = new Set<HTMLElement>()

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
 * Registers the service worker and applies new versions by itself: the waiting worker is activated and the page reloads
 * as soon as nothing would be lost. Never while an app holds updates (a POS bill in progress), `options.busy` says so
 * (checkout), or a field the user typed into still shows unsaved input. Retried on every navigation, hold release,
 * blur, tab switch and update check, so a till left open picks the version up once its bill is done.
 */
export function startPwa(registerSW: RegisterSW, win: Window = window, options: PwaOptions = {}) {
  const busy = () => holds.size > 0 || Boolean(options.busy?.()) || hasUnsavedInput()
  tryUpdate = () => {
    if (!updateReady || applying || busy()) return
    applying = true
    applyUpdate(win).catch(() => {
      applying = false
    })
  }
  const ready = () => {
    updateReady = true
    tryUpdate()
  }
  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh: ready,
    // Another tab activated the new worker; this tab reloads on its own terms, or at once if it already asked to.
    onNeedReload: () => {
      if (reloadRequested) win.location.reload()
      else ready()
    },
    onRegisteredSW: (_url, registration) => {
      if (!registration) return
      const check = () => {
        tryUpdate()
        // Skip while offline or mid-install; a failed check just waits for the next tick.
        if (!win.navigator.onLine || registration.installing) return
        registration.update().catch(() => undefined)
      }
      win.setInterval(check, UPDATE_CHECK_MS)
      // Phones resume an installed app from the background instead of reloading it, and background timers stall,
      // so also check each time the app comes back to the screen.
      win.document.addEventListener('visibilitychange', () => {
        if (win.document.visibilityState === 'visible') check()
        else tryUpdate()
      })
    },
  })
  applyUpdateFn = () => updateSW(true)
  win.document.addEventListener(
    'input',
    (e) => {
      if (e.target) touched.add(e.target as HTMLElement)
    },
    true,
  )
  win.document.addEventListener('focusout', () => tryUpdate())
  options.router?.subscribe(() => tryUpdate())
  watchConnection(win)
  watchInstallPrompt(win)
}

function hasUnsavedInput() {
  for (const el of touched) {
    if (!el.isConnected) touched.delete(el)
    else if ('value' in el ? el.value !== '' : el.textContent !== '') return true
  }
  return false
}

/** Holds automatic updates until the returned release is called; releasing retries a pending update. */
export function holdUpdates(): () => void {
  const hold = Symbol('hold')
  holds.add(hold)
  return () => {
    if (holds.delete(hold)) tryUpdate()
  }
}

/** Holds automatic updates while `active`, e.g. the POS while its bill has lines or a payment is being taken. */
export function useHoldUpdates(active: boolean) {
  useEffect(() => (active ? holdUpdates() : undefined), [active])
}

/** Activates the waiting worker; the page reloads once it takes control. */
async function applyUpdate(win: Window) {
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
  state = { canInstall: false, iosInstallHint: false, online: true }
  applyUpdateFn = null
  reloadRequested = false
  installEvent = null
  updateReady = false
  applying = false
  tryUpdate = () => undefined
  holds.clear()
  touched.clear()
  listeners.clear()
}
