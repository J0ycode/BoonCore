import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchOtpRequests, markOtpSent, type OtpRequest } from '../lib/api.ts'
import { formatAge, formatTimeLeft } from '../lib/time.ts'
import { useNow } from '../lib/useNow.ts'

const otpQueryKey = ['admin', 'otp-requests'] as const

export function OtpRequestsPage() {
  const queryClient = useQueryClient()
  const now = useNow()
  const requests = useQuery({
    queryKey: otpQueryKey,
    queryFn: fetchOtpRequests,
    refetchInterval: 10_000,
    staleTime: 0,
  })
  const markSent = useMutation({
    mutationFn: (id: OtpRequest['id']) => markOtpSent(id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: otpQueryKey }),
  })

  const live = (requests.data ?? []).filter((r) => formatTimeLeft(Date.parse(r.expiresAt), now) !== null)

  return (
    <section aria-labelledby="otp-heading">
      <div className="flex items-center justify-between gap-4">
        <h1 id="otp-heading" className="text-2xl font-semibold">OTP requests</h1>
        <button
          type="button"
          onClick={() => requests.refetch()}
          disabled={requests.isFetching}
          className="rounded-lg border border-line-strong bg-white px-3 py-1.5 text-sm hover:bg-mist disabled:opacity-50"
        >
          {requests.isFetching ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>
      <p className="mt-1 text-sm text-ink/60">Refreshes automatically every 10 seconds.</p>

      {markSent.isError && (
        <p role="alert" className="mt-4 rounded-lg bg-critical-bg px-3 py-2 text-sm text-critical">
          Could not mark the request as sent. Refresh and try again.
        </p>
      )}

      {requests.isPending ? (
        <p role="status" className="mt-6 text-ink/70">Loading requests…</p>
      ) : requests.isError ? (
        <p role="alert" className="mt-6 rounded-lg bg-critical-bg px-3 py-2 text-critical">
          Could not load OTP requests. Use Refresh to try again.
        </p>
      ) : live.length === 0 ? (
        <p className="mt-6 rounded-2xl bg-white p-8 text-center text-ink/70">No pending OTP requests right now.</p>
      ) : (
        <ul className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {live.map((r) => (
            <li key={r.id} className="rounded-xl border border-line bg-white p-5 shadow-card">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-semibold">{r.name}</p>
                  <p className="text-sm text-ink/70">{r.phone}</p>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${r.sentAt ? 'bg-success-bg text-success' : 'bg-warning-bg text-warning'}`}
                >
                  {r.sentAt ? 'Sent' : 'Not sent'}
                </span>
              </div>
              <p className="mt-4 font-mono text-4xl font-bold tracking-[0.3em]" aria-label={`OTP ${r.otp.split('').join(' ')}`}>
                {r.otp}
              </p>
              <dl className="mt-4 grid grid-cols-2 gap-2 text-sm">
                <div>
                  <dt className="text-ink/60">Requested</dt>
                  <dd>{formatAge(Date.parse(r.createdAt), now)}</dd>
                </div>
                <div>
                  <dt className="text-ink/60">Expires in</dt>
                  <dd className="tabular-nums">{formatTimeLeft(Date.parse(r.expiresAt), now)}</dd>
                </div>
              </dl>
              <a
                href={r.waLink}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => markSent.mutate(r.id)}
                className="mt-4 block rounded-lg bg-leaf px-4 py-2 text-center font-medium text-ink hover:brightness-95"
              >
                {r.sentAt ? 'Resend on WhatsApp' : 'Send to WhatsApp'}
                <span className="sr-only"> to {r.name} (opens in a new tab)</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
