/**
 * Staff sign-out when the app's last tab closes. sessionStorage lives only as long as its tab (it survives reloads), so a
 * tab without the flag was just opened. It then asks the app's other open tabs whether they are there; when none answers,
 * every tab had been closed and the old session is ended before the app loads.
 */
const FLAG = 'bb_tab_session'
const CHANNEL = 'bb-staff-tabs'
const ASK = 'anyone-open'
const ANSWER = 'open'

type Channel = Pick<BroadcastChannel, 'postMessage' | 'addEventListener' | 'removeEventListener'>
type Deps = { storage?: Pick<Storage, 'getItem' | 'setItem'> | null; channel?: Channel | null; waitMs?: number }

const safeStorage = () => {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

function otherTabOpen(channel: Channel, waitMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const onMessage = (e: MessageEvent) => {
      if (e.data !== ANSWER) return
      clearTimeout(timer)
      channel.removeEventListener('message', onMessage)
      resolve(true)
    }
    const timer = setTimeout(() => {
      channel.removeEventListener('message', onMessage)
      resolve(false)
    }, waitMs)
    channel.addEventListener('message', onMessage)
    channel.postMessage(ASK)
  })
}

/** Resolves once the app may load; `endSession` runs first when this tab opened after all the app's tabs were closed. */
export async function ensureTabSession(endSession: () => Promise<unknown>, deps: Deps = {}): Promise<void> {
  const storage = deps.storage === undefined ? safeStorage() : deps.storage
  const channel = deps.channel === undefined ? (typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL)) : deps.channel
  let known = false
  try {
    known = storage?.getItem(FLAG) === '1'
  } catch {
    known = false
  }
  if (!known && !(channel && (await otherTabOpen(channel, deps.waitMs ?? 300)))) {
    // A failed call must not block the app; the server still expires the token after 12 hours.
    await endSession().catch(() => undefined)
  }
  try {
    storage?.setItem(FLAG, '1')
  } catch {
    // Private mode without storage: the next reload asks the other tabs again.
  }
  // From now on this tab answers for the others.
  channel?.addEventListener('message', (e: MessageEvent) => {
    if (e.data === ASK) channel.postMessage(ANSWER)
  })
}
