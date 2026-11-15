import { useQuery } from '@tanstack/react-query'
import { Dialog, DeleteDialog, ErrorState, LoadingState, type DeleteValues } from '@boon/ui'
import { fetchMe, meQueryKey, request } from '../lib/api.ts'
import type { TransferStatus } from '../lib/inventory.ts'

/** Deletes are for DEVELOPER and OWNER only (the API enforces it); STORE_STAFF and STAFF never see the icons. */
export function useCanDelete() {
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe })
  return me.data?.role === 'DEVELOPER' || me.data?.role === 'OWNER'
}

const credentials = (v: DeleteValues) => ({ reason: v.reason, password: v.password })

/** Only drafts and cancelled transfers can go: sent or received ones moved stock that the history must keep. */
export const transferDeletable = (status: TransferStatus) => status === 'DRAFT' || status === 'CANCELLED'

export function TransferDeleteDialog({ transfer, onClose, onDeleted }: {
  transfer: { id: number; number: string; status: TransferStatus } | null
  onClose: () => void
  onDeleted: () => void
}) {
  if (transfer === null) return null
  const blocked = transferDeletable(transfer.status)
    ? null
    : `This transfer was ${transfer.status === 'SENT' ? 'sent' : 'received'}, so stock already moved. Its movements are part of the stock history and it cannot be deleted.`
  return (
    <DeleteDialog
      open
      onClose={onClose}
      title={`Delete transfer ${transfer.number}`}
      blocked={blocked}
      consequences={<p>The {transfer.status === 'DRAFT' ? 'draft' : 'cancelled'} transfer and its lines are removed for good. No stock changes.</p>}
      actionLabel="Delete transfer"
      onConfirm={async (v) => {
        await request<void>('DELETE', `/inventory/transfers/${transfer.id}`, credentials(v))
        onDeleted()
      }}
    />
  )
}

type LocationPreview = { id: number; active: boolean; blocked: string | null; canDeactivate: boolean }

/** Hard delete only for unused locations; otherwise explains why and offers Deactivate. */
export function LocationDeleteDialog({ location, onClose, onDone }: {
  location: { id: number; name: string } | null
  onClose: () => void
  onDone: () => void
}) {
  const preview = useQuery({
    queryKey: ['admin', 'inventory', 'locations', 'delete-preview', location?.id],
    queryFn: () => request<LocationPreview>('GET', `/inventory/locations/${location!.id}/delete-preview`),
    enabled: location !== null,
    staleTime: 0,
    gcTime: 0,
  })
  if (location === null) return null
  const title = `Delete ${location.name}`
  if (!preview.data) {
    return (
      <Dialog open title={title} onClose={onClose}>
        {preview.isError ? <ErrorState onRetry={() => preview.refetch()} /> : <LoadingState label="Checking the location…" />}
      </Dialog>
    )
  }
  const p = preview.data
  return (
    <DeleteDialog
      open
      onClose={onClose}
      title={title}
      blocked={p.blocked}
      alternative={
        p.blocked && p.canDeactivate
          ? {
              label: 'Deactivate instead',
              onClick: async (v) => {
                await request<void>('POST', `/inventory/locations/${location.id}/deactivate`, credentials(v))
                onDone()
              },
            }
          : undefined
      }
      consequences={
        p.blocked ? (
          <p>Deactivating hides it from the till and stock screens and keeps its history.{!p.canDeactivate && ' It is already inactive or built in.'}</p>
        ) : (
          <p>The location and its staff assignments and till favourites are removed for good. It holds no stock and has no history.</p>
        )
      }
      actionLabel="Delete location"
      onConfirm={async (v) => {
        await request<void>('DELETE', `/inventory/locations/${location.id}`, credentials(v))
        onDone()
      }}
    />
  )
}
