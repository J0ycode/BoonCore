import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { Badge, Banner, Button, controlClass, Dialog, EmptyState, ErrorState, LoadingState } from '@boon/ui'
import { Thumb } from '../../components/Thumb.tsx'
import { formatDateTime } from '../../lib/format.ts'
import {
  acceptSubmission,
  fetchPendingSubmissions,
  pipelineQueryKey,
  rejectSubmission,
  reserveLabel,
  type PendingSubmission,
} from '../../lib/pipeline.ts'
import { productsQueryKey, WEBSITE_STATUS_LABEL } from '../../lib/products.ts'
import { SizesTable } from './SizesTable.tsx'

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong. Try again.')

/** Products the store sent to the website: accept into To be processed, publish straight away, or reject. */
export function FromStorePanel({ onNotice }: { onNotice: (text: string) => void }) {
  const queryClient = useQueryClient()
  const pending = useQuery({ queryKey: [...pipelineQueryKey, 'pending'], queryFn: fetchPendingSubmissions })
  const [rejecting, setRejecting] = useState<PendingSubmission | null>(null)

  const refresh = () => queryClient.invalidateQueries({ queryKey: productsQueryKey })

  const accept = useMutation({
    mutationFn: ({ submission, publish }: { submission: PendingSubmission; publish: boolean }) => acceptSubmission(submission.id, publish),
    onSuccess: async (_data, { submission, publish }) => {
      onNotice(`${submission.product.name} ${publish ? 'published' : 'moved to To be processed'}.`)
      await refresh()
    },
  })

  if (pending.isPending) return <LoadingState label="Loading products from the store…" />
  if (pending.isError) return <ErrorState onRetry={() => pending.refetch()} />
  if (pending.data.length === 0) {
    return (
      <EmptyState heading="Nothing waiting from the store">
        Products the store sends to the website appear here. Accept them to add photos and details, or publish them straight away.
      </EmptyState>
    )
  }

  return (
    <div>
      {accept.isError && (
        <div className="p-4 pb-0">
          <Banner title="Product not accepted">{errorText(accept.error)}</Banner>
        </div>
      )}
      <ul className="divide-y divide-line">
        {pending.data.map((s) => {
          const p = s.product
          const busy = accept.isPending && accept.variables?.submission.id === s.id
          const image = p.images[0]
          return (
            <li key={s.id} className="space-y-3 p-4">
              <div className="flex flex-wrap items-start gap-4">
                {image ? (
                  <Thumb url={image.url} variants={image.variants} alt="" loading="lazy" className="size-14 rounded-md border border-line object-cover" />
                ) : (
                  <div className="size-14 rounded-md border border-dashed border-line-strong bg-mist" aria-hidden="true" />
                )}
                <div className="min-w-64 flex-1 text-sm">
                  <p>
                    <Link to={`/products/${p.id}`} className="font-medium hover:underline">{p.name}</Link>{' '}
                    <Badge tone="neutral">{WEBSITE_STATUS_LABEL[p.websiteStatus]}</Badge>
                  </p>
                  <p className="text-ink/60">
                    {p.category.name} · {reserveLabel(p.websiteReserve)} · sent by {s.submittedBy?.name ?? 'someone'} · {formatDateTime(s.createdAt)}
                  </p>
                  {s.note && <p className="mt-1 text-ink/70">Note: {s.note}</p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button disabled={accept.isPending} loading={busy && accept.variables?.publish === false} loadingLabel="Accepting…" onClick={() => accept.mutate({ submission: s, publish: false })}>
                    Accept
                  </Button>
                  <Button variant="primary" disabled={accept.isPending || !p.isActive} loading={busy && accept.variables?.publish === true} loadingLabel="Publishing…" onClick={() => accept.mutate({ submission: s, publish: true })}>
                    Accept &amp; publish
                  </Button>
                  <Button variant="critical" disabled={accept.isPending} onClick={() => setRejecting(s)}>Reject</Button>
                </div>
              </div>
              <div className="rounded-lg border border-line">
                <SizesTable rows={p.variants} caption={`Sizes of ${p.name}`} />
              </div>
            </li>
          )
        })}
      </ul>
      <Dialog open={rejecting !== null} title={`Reject ${rejecting?.product.name ?? 'product'}`} onClose={() => setRejecting(null)}>
        {rejecting && (
          <RejectForm
            submission={rejecting}
            onClose={() => setRejecting(null)}
            onDone={async () => {
              onNotice(`${rejecting.product.name} rejected. It stays off the website.`)
              setRejecting(null)
              await refresh()
            }}
          />
        )}
      </Dialog>
    </div>
  )
}

function RejectForm({ submission, onClose, onDone }: { submission: PendingSubmission; onClose: () => void; onDone: () => Promise<void> }) {
  const id = useId()
  const [reason, setReason] = useState('')
  const reject = useMutation({ mutationFn: () => rejectSubmission(submission.id, reason.trim()), onSuccess: onDone })
  const valid = reason.trim().length >= 3

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (valid) reject.mutate()
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4 text-sm">
      <p>The product goes back to Not listed. Its stock is not affected.</p>
      <div>
        <label htmlFor={id} className="mb-1 block font-medium">Reason</label>
        <input id={id} required minLength={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} className={`${controlClass} w-full`} />
      </div>
      {reject.isError && <Banner title="Product not rejected">{errorText(reject.error)}</Banner>}
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="critical" disabled={!valid} loading={reject.isPending} loadingLabel="Rejecting…">Reject</Button>
      </div>
    </form>
  )
}
