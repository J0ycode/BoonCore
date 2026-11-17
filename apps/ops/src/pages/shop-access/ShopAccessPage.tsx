import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Badge, Banner, Button, Card, Dialog, EmptyState, Field, Input, Page, ResponsiveTable, Select, Tabs, type Column } from '@boon/ui'
import { errorMessage } from '../../components/shared.tsx'
import { formatDateTime } from '../../lib/format.ts'
import { roleLabel } from '../../lib/ops.ts'
import {
  approveShopAccess,
  denyShopAccess,
  durationText,
  fetchShopAccess,
  historyLabel,
  revokeShopAccess,
  shopAccessQueryKey,
  type ShopAccessRequest,
  type ShopAccessView,
} from '../../lib/shopAccess.ts'

type Action = { kind: 'approve' | 'deny' | 'revoke'; item: ShopAccessRequest }

const VIEWS: { id: ShopAccessView; label: string }[] = [
  { id: 'pending', label: 'Waiting' },
  { id: 'active', label: 'Active' },
  { id: 'history', label: 'History' },
]

export function ShopAccessPage() {
  const [view, setView] = useState<ShopAccessView>('pending')
  const [action, setAction] = useState<Action | null>(null)
  const list = useQuery({ queryKey: [...shopAccessQueryKey, view], queryFn: () => fetchShopAccess(view), refetchInterval: 30_000 })
  const items = list.data ?? []

  return (
    <Page
      title="Shop access"
      subtitle="Staff and store staff use the till only at their assigned shops. Approve a request to let someone work at another shop for a while; every decision is recorded in the audit log."
    >
      <Card flush>
        <Tabs label="Requests" items={VIEWS} value={view} onChange={setView} />
        {list.data && items.length === 0 ? (
          <EmptyState heading={view === 'pending' ? 'No requests waiting' : view === 'active' ? 'No one has extra shop access now' : 'No requests yet'} icon="check" />
        ) : (
          <ResponsiveTable
            label={VIEWS.find((v) => v.id === view)!.label}
            rows={list.data}
            rowKey={(r) => r.id}
            loading={list.isPending}
            error={list.isError}
            onRetry={() => list.refetch()}
            columns={columns(view)}
            card={{
              primary: (r) => `${r.user.name} · ${r.location.name}`,
              secondary: (r) =>
                [
                  roleLabel(r.user.role),
                  view === 'pending' ? `Assigned: ${r.assignedShops.map((s) => s.name).join(', ') || 'none'}` : null,
                  r.note,
                  r.decisionNote && `Reply: ${r.decisionNote}`,
                  view === 'pending' ? `${durationText(r.requestedHours)} · asked ${formatDateTime(r.createdAt)}` : decidedText(r),
                ]
                  .filter(Boolean)
                  .join(' · '),
              trailing: (r) => (view === 'pending' ? undefined : <AccessCell view={view} item={r} />),
            }}
            rowActionsLabel="Actions"
            rowActions={view === 'history' ? undefined : (r) => <RowActions view={view} item={r} onAction={setAction} />}
          />
        )}
      </Card>
      {action && <DecisionDialog key={`${action.kind}-${action.item.id}`} action={action} onClose={() => setAction(null)} />}
    </Page>
  )
}

const historyTone = (label: string) =>
  label === 'Active' ? 'success' : label === 'Denied' || label === 'Revoked' ? 'critical' : 'neutral'

const decidedText = (r: ShopAccessRequest) =>
  [
    r.decidedAt ? `${formatDateTime(r.decidedAt)}${r.decidedBy ? ` by ${r.decidedBy}` : ''}` : 'Not decided',
    r.revokedAt && `Revoked ${formatDateTime(r.revokedAt)}${r.revokedBy ? ` by ${r.revokedBy}` : ''}`,
  ]
    .filter(Boolean)
    .join(' · ')

function AccessCell({ view, item: r }: { view: ShopAccessView; item: ShopAccessRequest }) {
  return (
    <>
      {view === 'history' && <Badge tone={historyTone(historyLabel(r))}>{historyLabel(r)}</Badge>}
      {r.validUntil && r.status !== 'DENIED' && <span className="block text-ink/60">Until {formatDateTime(r.validUntil)}</span>}
    </>
  )
}

function RowActions({ view, item: r, onAction }: { view: ShopAccessView; item: ShopAccessRequest; onAction: (a: Action) => void }) {
  if (view === 'active') {
    return (
      <Button variant="critical" size="sm" onClick={() => onAction({ kind: 'revoke', item: r })} aria-label={`Revoke ${r.user.name} at ${r.location.name}`}>
        Revoke
      </Button>
    )
  }
  return (
    <div className="flex flex-col items-stretch gap-1 sm:flex-row sm:justify-end">
      <Button variant="primary" size="sm" onClick={() => onAction({ kind: 'approve', item: r })} aria-label={`Approve ${r.user.name} at ${r.location.name}`}>
        Approve
      </Button>
      <Button variant="critical" size="sm" onClick={() => onAction({ kind: 'deny', item: r })} aria-label={`Deny ${r.user.name} at ${r.location.name}`}>
        Deny
      </Button>
    </div>
  )
}

function columns(view: ShopAccessView): Column<ShopAccessRequest>[] {
  return [
    {
      id: 'who',
      header: 'Who',
      className: 'align-top',
      cell: (r) => (
        <>
          <span className="block font-medium">{r.user.name}</span>
          <span className="text-ink/60">{roleLabel(r.user.role)}</span>
        </>
      ),
    },
    { id: 'shop', header: 'Shop', className: 'align-top', cell: (r) => r.location.name },
    ...(view === 'pending'
      ? [{ id: 'assigned', header: 'Assigned shops', className: 'align-top', cell: (r: ShopAccessRequest) => r.assignedShops.map((s) => s.name).join(', ') || <span className="text-ink/50">None</span> }]
      : []),
    {
      id: 'reason',
      header: 'Reason',
      className: 'max-w-64 break-words align-top',
      cell: (r) => (
        <>
          {r.note}
          {r.decisionNote && <span className="mt-1 block text-ink/60">Reply: {r.decisionNote}</span>}
        </>
      ),
    },
    {
      id: 'access',
      header: view === 'pending' ? 'Asked for' : 'Access',
      className: 'align-top',
      cell: (r) => (view === 'pending' ? durationText(r.requestedHours) : <AccessCell view={view} item={r} />),
    },
    {
      id: 'when',
      header: view === 'pending' ? 'Asked at' : 'Decided',
      className: 'align-top',
      cell: (r) =>
        view === 'pending' ? (
          formatDateTime(r.createdAt)
        ) : (
          <>
            {r.decidedAt ? `${formatDateTime(r.decidedAt)}${r.decidedBy ? ` by ${r.decidedBy}` : ''}` : <span className="text-ink/50">Not decided</span>}
            {r.revokedAt && <span className="block text-ink/60">Revoked {formatDateTime(r.revokedAt)}{r.revokedBy ? ` by ${r.revokedBy}` : ''}</span>}
          </>
        ),
    },
  ]
}

const HOURS = Array.from({ length: 12 }, (_, i) => i + 1)

function DecisionDialog({ action, onClose }: { action: Action; onClose: () => void }) {
  const queryClient = useQueryClient()
  const { kind, item } = action
  const [hours, setHours] = useState(item.requestedHours === null ? '' : String(item.requestedHours))
  const [text, setText] = useState('')
  const decide = useMutation({
    mutationFn: async () => {
      if (kind === 'approve') await approveShopAccess(item.id, hours ? Number(hours) : null, text)
      else if (kind === 'deny') await denyShopAccess(item.id, text)
      else await revokeShopAccess(item.id, text)
    },
    onSuccess: () => {
      onClose()
      return queryClient.invalidateQueries({ queryKey: shopAccessQueryKey })
    },
  })
  const needsReason = kind === 'deny'
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    decide.mutate()
  }
  const title = kind === 'approve' ? 'Approve shop access' : kind === 'deny' ? 'Deny shop access' : 'Revoke shop access'

  return (
    <Dialog open title={title} onClose={onClose}>
      <form onSubmit={onSubmit} className="space-y-4">
        <p className="text-sm">
          <span className="font-medium">{item.user.name}</span> ({roleLabel(item.user.role)}) at <span className="font-medium">{item.location.name}</span>
          {kind === 'approve' && <> asked for {durationText(item.requestedHours).toLowerCase()}.</>}
          {kind === 'revoke' && item.validUntil && <>, until {formatDateTime(item.validUntil)}. They lose access straight away.</>}
        </p>
        {kind === 'approve' && (
          <Field label="Access for">
            <Select value={hours} onChange={(e) => setHours(e.target.value)}>
              <option value="">Today only (until 23:59 IST)</option>
              {HOURS.map((h) => (
                <option key={h} value={h}>
                  {durationText(h)} from now
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label={needsReason ? 'Reason' : 'Note (optional)'}>
          <Input value={text} maxLength={300} required={needsReason} minLength={needsReason ? 3 : undefined} onChange={(e) => setText(e.target.value)} />
        </Field>
        {decide.isError && <Banner tone="critical">{errorMessage(decide.error)}</Banner>}
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant={kind === 'approve' ? 'primary' : 'critical'} loading={decide.isPending}>
            {kind === 'approve' ? 'Approve' : kind === 'deny' ? 'Deny' : 'Revoke'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
