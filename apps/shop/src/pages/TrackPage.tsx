import { useId, useState, type FormEvent } from 'react'
import { PageHeader } from '../components/PageHeader.tsx'
import { MOBILE_RE } from '../components/LoginForm.tsx'
import { OrderTimeline } from '../components/OrderTimeline.tsx'
import { ApiError, errorMessage } from '../lib/api.ts'
import { statusLabels, trackOrder, type Tracking } from '../lib/orders.ts'

/** BBW26-00001, or an older BB-2026-000123. */
const ORDER_NO_RE = /^(BBW\d{2}-\d{5,}|BB-\d{4}-\d{6,})$/
const field = 'field mt-1'

export function TrackPage() {
  const id = useId()
  const [orderNo, setOrderNo] = useState('')
  const [phone, setPhone] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Tracking | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const no = orderNo.trim().toUpperCase()
    setResult(null)
    if (!ORDER_NO_RE.test(no)) return setError('Enter your order number, e.g. BBW26-00001.')
    if (!MOBILE_RE.test(phone)) return setError('Enter a valid 10-digit mobile number starting with 6-9.')
    setError(null)
    setBusy(true)
    try {
      setResult(await trackOrder(no, `+91${phone}`))
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 404
          ? "We couldn't find an order with that number and phone. Please check both and try again."
          : errorMessage(err),
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
    <PageHeader
      narrow
      title="Track your order"
      subtitle="Enter the order number from your confirmation and the phone number used for the order."
    />
    <div className="container-page py-10">
    <div className="mx-auto max-w-3xl">
      <form onSubmit={submit} noValidate className="card grid max-w-md gap-4 p-5 shadow-soft sm:p-6">
        <div>
          <label htmlFor={`${id}-no`} className="label">Order number</label>
          <input
            id={`${id}-no`}
            className={`${field} uppercase`}
            value={orderNo}
            onChange={(e) => setOrderNo(e.target.value)}
            placeholder="BBW26-00001"
            maxLength={30}
            autoComplete="off"
            required
          />
        </div>
        <div>
          <label htmlFor={`${id}-phone`} className="label">Mobile number (10 digits)</label>
          <input
            id={`${id}-phone`}
            className={field}
            value={phone}
            onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
            inputMode="numeric"
            autoComplete="tel-national"
            required
          />
        </div>
        <p role="alert" className="text-sm text-berry-700 empty:hidden">{error}</p>
        <button
          type="submit"
          disabled={busy}
          className="btn-primary btn-lg"
        >
          {busy ? 'Checking…' : 'Track order'}
        </button>
      </form>
      <div aria-live="polite">
        {result && (
          <section aria-labelledby="track-result" className="mt-8 max-w-md rounded-card bg-mist p-5 sm:p-6">
            <h2 id="track-result" className="type-h3 text-base">
              Hi {result.firstName}, order {result.orderNo} is: {statusLabels[result.status] ?? result.status}
            </h2>
            <div className="mt-4">
              <OrderTimeline timeline={result.timeline} shipment={result.shipment} refund={result.refund} />
            </div>
          </section>
        )}
      </div>
    </div>
    </div>
    </>
  )
}
