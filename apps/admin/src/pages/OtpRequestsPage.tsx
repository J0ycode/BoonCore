import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Banner, Button, Card, EmptyState, ErrorState, LoadingState, Page, StatusBadge } from '@boon/ui'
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
    <Page
      title="OTP requests"
      subtitle="Refreshes automatically every 10 seconds."
      secondaryActions={
        <Button icon="history" onClick={() => requests.refetch()} disabled={requests.isFetching}>
          {requests.isFetching ? 'Refreshing…' : 'Refresh'}
        </Button>
      }
    >
      {markSent.isError && <Banner tone="critical">Could not mark the request as sent. Refresh and try again.</Banner>}

      {requests.isPending ? (
        <Card><LoadingState label="Loading requests…" /></Card>
      ) : requests.isError ? (
        <Card><ErrorState message="Could not load OTP requests." onRetry={() => requests.refetch()} /></Card>
      ) : live.length === 0 ? (
        <Card><EmptyState heading="No pending OTP requests right now." icon="otp" /></Card>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {live.map((r) => (
            <li key={r.id} className="rounded-xl border border-line bg-surface p-5 shadow-card">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-semibold">{r.name}</p>
                  <p className="text-sm text-ink/70">{r.phone}</p>
                </div>
                <StatusBadge status={r.sentAt ? 'sent' : 'pending'} label={r.sentAt ? 'Sent' : 'Not sent'} tone={r.sentAt ? 'success' : 'warning'} />
              </div>
              <p className="mt-4 font-mono text-4xl font-bold tracking-[0.3em] [overflow-wrap:anywhere]" aria-label={`OTP ${r.otp.split('').join(' ')}`}>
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
                className="mt-4 flex min-h-11 items-center justify-center rounded-lg bg-leaf px-4 py-2 text-center font-medium text-midnight hover:brightness-95"
              >
                {r.sentAt ? 'Resend on WhatsApp' : 'Send to WhatsApp'}
                <span className="sr-only"> to {r.name} (opens in a new tab)</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </Page>
  )
}
