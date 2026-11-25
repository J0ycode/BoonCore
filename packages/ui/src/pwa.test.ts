import { afterEach, describe, expect, it, vi } from 'vitest'
import { UPDATE_CHECK_MS, getPwaState, holdUpdates, isIosInstallable, promptInstall, resetPwaForTests, startPwa, type RegisterSW } from './pwa.ts'

type FakeOptions = { waiting?: boolean; controller?: boolean; onLine?: boolean; userAgent?: string }

/** A window stand-in: real EventTarget for events, spies for reload and timers. */
function fakeWindow({ waiting = true, controller = true, onLine = true, userAgent = 'Mozilla/5.0 (Linux; Android 14) Chrome/140' }: FakeOptions = {}) {
  const target = new EventTarget()
  const intervals: Array<() => void> = []
  const win = Object.assign(target, {
    location: { reload: vi.fn() },
    navigator: {
      onLine,
      userAgent,
      maxTouchPoints: 5,
      serviceWorker: { controller: controller ? {} : null, getRegistration: async () => ({ waiting: waiting ? {} : null }) },
    },
    matchMedia: () => ({ matches: false }),
    document: Object.assign(new EventTarget(), { visibilityState: 'visible' }),
    setInterval: (fn: () => void) => intervals.push(fn),
  })
  return { win: win as unknown as Window, reload: win.location.reload, intervals }
}

/** Captures the callbacks the app hands to vite-plugin-pwa's registerSW. */
function fakeRegister() {
  const calls = { options: undefined as Parameters<RegisterSW>[0] | undefined, update: vi.fn(async (_reload?: boolean) => undefined) }
  const register: RegisterSW = (options) => {
    calls.options = options
    return calls.update
  }
  return { register, calls }
}

afterEach(() => resetPwaForTests())

/** Lets the async update step (waiting-worker lookup) finish. */
const settle = () => new Promise((r) => setTimeout(r, 0))

/** A navigation stand-in with react-router's `subscribe` shape. */
function fakeRouter() {
  const subs: Array<(s: { location: { pathname: string; search: string } }) => void> = []
  return { router: { subscribe: (fn: (typeof subs)[number]) => (subs.push(fn), () => undefined) }, navigate: () => subs.forEach((fn) => fn({ location: { pathname: '/next', search: '' } })) }
}

/** Fires an input event on the document as if the user typed into `field`. */
function typeInto(win: Window, field: { isConnected: boolean; value: string }) {
  const event = new Event('input')
  Object.defineProperty(event, 'target', { value: field })
  win.document.dispatchEvent(event)
}

describe('update flow', () => {
  it('applies a new version by itself when nothing is in progress', async () => {
    const { win, reload } = fakeWindow()
    const { register, calls } = fakeRegister()
    startPwa(register, win)
    calls.options!.onNeedRefresh!()
    await settle()
    expect(calls.update).toHaveBeenCalledWith(true)
    // The new worker takes control: this tab asked for it, so it reloads.
    calls.options!.onNeedReload!()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('waits while held, e.g. a POS bill in progress, and applies once released', async () => {
    const { win, reload } = fakeWindow({ waiting: false })
    const { register, calls } = fakeRegister()
    startPwa(register, win)
    const release = holdUpdates()
    // Another tab activated the new worker: a held tab does not reload.
    calls.options!.onNeedReload!()
    await settle()
    expect(reload).not.toHaveBeenCalled()
    release()
    await settle()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('waits while the app says busy (checkout) and retries on navigation', async () => {
    const { win } = fakeWindow()
    const { register, calls } = fakeRegister()
    const { router, navigate } = fakeRouter()
    let busy = true
    startPwa(register, win, { router, busy: () => busy })
    calls.options!.onNeedRefresh!()
    await settle()
    expect(calls.update).not.toHaveBeenCalled()
    busy = false
    navigate()
    await settle()
    expect(calls.update).toHaveBeenCalledWith(true)
  })

  it('never reloads over unsaved input; a cleared or removed field no longer blocks', async () => {
    const { win } = fakeWindow()
    const { register, calls } = fakeRegister()
    const { router, navigate } = fakeRouter()
    startPwa(register, win, { router })
    const field = { isConnected: true, value: 'Half a note' }
    typeInto(win, field)
    calls.options!.onNeedRefresh!()
    win.document.dispatchEvent(new Event('focusout'))
    navigate()
    await settle()
    expect(calls.update).not.toHaveBeenCalled()
    field.isConnected = false
    navigate()
    await settle()
    expect(calls.update).toHaveBeenCalledTimes(1)
  })

  it('checks for updates every few minutes, skipping while offline', () => {
    const { win, intervals } = fakeWindow()
    const { register, calls } = fakeRegister()
    const update = vi.fn(async () => undefined)
    startPwa(register, win)
    calls.options!.onRegisteredSW!('/sw.js', { update, installing: null } as unknown as ServiceWorkerRegistration)
    expect(UPDATE_CHECK_MS).toBe(300_000)
    intervals[0]()
    expect(update).toHaveBeenCalledTimes(1)
    ;(win.navigator as { onLine: boolean }).onLine = false
    intervals[0]()
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('checks for an update each time the app returns to the screen', () => {
    const { win } = fakeWindow()
    const { register, calls } = fakeRegister()
    const update = vi.fn(async () => undefined)
    startPwa(register, win)
    calls.options!.onRegisteredSW!('/sw.js', { update, installing: null } as unknown as ServiceWorkerRegistration)
    const doc = win.document as unknown as EventTarget & { visibilityState: string }
    doc.visibilityState = 'hidden'
    doc.dispatchEvent(new Event('visibilitychange'))
    expect(update).not.toHaveBeenCalled()
    doc.visibilityState = 'visible'
    doc.dispatchEvent(new Event('visibilitychange'))
    expect(update).toHaveBeenCalledTimes(1)
  })
})

describe('connection', () => {
  it('tracks online and offline events', () => {
    const { win } = fakeWindow({ onLine: false })
    startPwa(fakeRegister().register, win)
    expect(getPwaState().online).toBe(false)
    win.dispatchEvent(new Event('online'))
    expect(getPwaState().online).toBe(true)
  })
})

describe('install prompt', () => {
  it('holds the browser prompt until the user picks Install, then uses it once', async () => {
    const { win } = fakeWindow()
    startPwa(fakeRegister().register, win)
    expect(await promptInstall()).toBe(false)

    const prompt = vi.fn(async () => undefined)
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt, userChoice: Promise.resolve({ outcome: 'accepted' as const }) })
    win.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(getPwaState().canInstall).toBe(true)

    expect(await promptInstall()).toBe(true)
    expect(prompt).toHaveBeenCalledTimes(1)
    expect(getPwaState().canInstall).toBe(false)
    expect(await promptInstall()).toBe(false)
  })

  it('clears the offer once installed', () => {
    const { win } = fakeWindow()
    startPwa(fakeRegister().register, win)
    win.dispatchEvent(new Event('beforeinstallprompt', { cancelable: true }))
    win.dispatchEvent(new Event('appinstalled'))
    expect(getPwaState().canInstall).toBe(false)
  })
})

describe('isIosInstallable', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'
  it('offers instructions on iPhone and iPad Safari only', () => {
    expect(isIosInstallable({ userAgent: iphone }, false)).toBe(true)
    expect(isIosInstallable({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', maxTouchPoints: 5 }, false)).toBe(true)
    expect(isIosInstallable({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', maxTouchPoints: 0 }, false)).toBe(false)
    expect(isIosInstallable({ userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/140' }, false)).toBe(false)
  })
  it('stays quiet when already installed or inside an in-app browser', () => {
    expect(isIosInstallable({ userAgent: iphone, standalone: true }, false)).toBe(false)
    expect(isIosInstallable({ userAgent: iphone }, true)).toBe(false)
    expect(isIosInstallable({ userAgent: `${iphone} Instagram 300.0` }, false)).toBe(false)
  })
})
