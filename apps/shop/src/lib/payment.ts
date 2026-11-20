import { load } from '@cashfreepayments/cashfree-js'
import type { CheckoutStarted } from './orders.ts'

export type PaymentOutcome = { kind: 'finished' } | { kind: 'redirecting' } | { kind: 'error'; message: string }

/** The return page asks the API for the real order status; the SDK result is never trusted as proof of payment. */
export const verifyPath = (orderNo: string) => `/checkout/return?order_id=${encodeURIComponent(orderNo)}`

/** Tall enough for Cashfree's UPI, card and netbanking forms without an inner scrollbar. */
export const INLINE_HEIGHT_PX = 700

const failed = (message?: string): PaymentOutcome => ({ kind: 'error', message: message || 'Payment could not be completed. Please try again.' })

async function sdk(started: CheckoutStarted) {
  const cashfree = await load({ mode: started.cashfreeEnv })
  if (!cashfree) throw new Error('Cashfree SDK unavailable')
  return cashfree
}

/** Sends the customer to Cashfree's hosted page, which returns them to the verify page afterwards. */
export async function payByRedirect(started: CheckoutStarted): Promise<PaymentOutcome> {
  const cashfree = await sdk(started)
  const result = await cashfree.checkout({ paymentSessionId: started.paymentSessionId, redirectTarget: '_self' })
  return result?.error ? failed(result.error.message) : { kind: 'redirecting' }
}

/**
 * Mounts Cashfree's payment form inside `target` and resolves when the attempt ends. Falls back to the hosted
 * page when the inline form cannot be mounted, so payment is never blocked.
 */
export async function payInline(started: CheckoutStarted, target: HTMLElement | null): Promise<PaymentOutcome> {
  const cashfree = await sdk(started)
  if (!target) return payByRedirect(started)
  let result
  try {
    result = await cashfree.checkout({
      paymentSessionId: started.paymentSessionId,
      redirectTarget: target,
      // Pixel sizes match Cashfree's documented format; the width follows the container so phones never scroll sideways.
      appearance: { width: `${target.clientWidth}px`, height: `${INLINE_HEIGHT_PX}px` },
    })
  } catch {
    return payByRedirect(started)
  }
  if (result?.error) return failed(result.error.message)
  if (result?.redirect) return { kind: 'redirecting' }
  return { kind: 'finished' }
}
