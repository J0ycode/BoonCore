import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CashfreeCheckoutOptions, CashfreeCheckoutResult } from '@cashfreepayments/cashfree-js'
import { payInline, verifyPath } from './payment.ts'

const checkout = vi.fn<(options: CashfreeCheckoutOptions) => Promise<CashfreeCheckoutResult>>()
const load = vi.fn()
vi.mock('@cashfreepayments/cashfree-js', () => ({ load: (...args: unknown[]) => load(...args) }))

const started = { orderNo: 'BBW26-01001', paymentSessionId: 'session_1', cashfreeEnv: 'sandbox' as const }
// The tests run without a DOM; only the width is read from the container.
const box = { clientWidth: 343 } as HTMLElement

beforeEach(() => {
  checkout.mockReset()
  load.mockReset()
  load.mockResolvedValue({ checkout })
})

describe('payInline', () => {
  it('mounts inline at the container width and reports a finished attempt', async () => {
    checkout.mockResolvedValue({ paymentDetails: { paymentMessage: 'Payment finished. Check status.' } })
    await expect(payInline(started, box)).resolves.toEqual({ kind: 'finished' })
    expect(load).toHaveBeenCalledWith({ mode: 'sandbox' })
    expect(checkout).toHaveBeenCalledWith({
      paymentSessionId: 'session_1',
      redirectTarget: box,
      appearance: { width: '343px', height: '700px' },
    })
  })

  it('returns the payment error so the panel can offer a retry', async () => {
    checkout.mockResolvedValue({ error: { message: 'Card declined' } })
    await expect(payInline(started, box)).resolves.toEqual({ kind: 'error', message: 'Card declined' })
  })

  it('leaves the page to the SDK when it redirects', async () => {
    checkout.mockResolvedValue({ redirect: true })
    await expect(payInline(started, box)).resolves.toEqual({ kind: 'redirecting' })
  })

  it('falls back to the hosted page when the inline form cannot mount', async () => {
    checkout.mockRejectedValueOnce(new Error('mount failed')).mockResolvedValueOnce({})
    await expect(payInline(started, box)).resolves.toEqual({ kind: 'redirecting' })
    expect(checkout).toHaveBeenLastCalledWith({ paymentSessionId: 'session_1', redirectTarget: '_self' })
  })

  it('uses the hosted page when there is no container', async () => {
    checkout.mockResolvedValue({})
    await expect(payInline(started, null)).resolves.toEqual({ kind: 'redirecting' })
    expect(checkout).toHaveBeenCalledWith({ paymentSessionId: 'session_1', redirectTarget: '_self' })
  })

  it('rejects when the SDK is unavailable, so the panel shows an error', async () => {
    load.mockResolvedValue(null)
    await expect(payInline(started, box)).rejects.toThrow('Cashfree SDK unavailable')
    expect(checkout).not.toHaveBeenCalled()
  })
})

describe('verifyPath', () => {
  it('points at the return page that checks status with the API', () => {
    expect(verifyPath('BB 1/2')).toBe('/checkout/return?order_id=BB%201%2F2')
  })
})
