import { useQuery } from '@tanstack/react-query'
import { Dialog, DeleteDialog, ErrorState, LoadingState } from '@boon/ui'
import { bulkDeleteOrders, deleteOrder, fetchOrderDeletePreview, type BulkResult, type OrderDeleteResult } from '../lib/deletes.ts'
import { formatPaise } from '../lib/format.ts'

/** Loads what deleting `orderNo` would do, then asks for reason, password and (for paid orders) the order number. */
export function OrderDeleteDialog({ orderNo, onClose, onDeleted }: {
  orderNo: string | null
  onClose: () => void
  onDeleted: (result: OrderDeleteResult) => void
}) {
  const preview = useQuery({
    queryKey: ['admin', 'orders', 'delete-preview', orderNo],
    queryFn: () => fetchOrderDeletePreview(orderNo!),
    enabled: orderNo !== null,
    staleTime: 0,
    gcTime: 0,
  })
  const title = `Delete order ${orderNo ?? ''}`
  if (orderNo === null) return null
  if (!preview.data) {
    return (
      <Dialog open title={title} onClose={onClose}>
        {preview.isError ? <ErrorState onRetry={() => preview.refetch()} /> : <LoadingState label="Checking the order…" />}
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
      warnings={p.warnings}
      confirmText={p.highImpact ? p.orderNo : undefined}
      restock={p.canRestock ? { defaultOn: p.restockDefault, help: p.pos ? 'Puts the items back at the shop that sold them.' : 'Puts the items back into website stock.' } : undefined}
      consequences={
        <p>
          The order, its {p.itemCount} item{p.itemCount === 1 ? '' : 's'}, payments, invoice, status history, shipment and message log are removed for good.
          {p.unrefundedOnline > 0 && <> {formatPaise(p.unrefundedOnline)} was paid online.</>}
          {!p.canRestock && ' Its stock was already returned when it was cancelled or expired.'}
        </p>
      }
      actionLabel="Delete order"
      onConfirm={async (v) => onDeleted(await deleteOrder(p.orderNo, v, p.canRestock))}
    />
  )
}

export function BulkOrderDeleteDialog({ orderNos, onClose, onDone }: { orderNos: string[] | null; onClose: () => void; onDone: (result: BulkResult) => void }) {
  if (orderNos === null) return null
  const n = orderNos.length
  return (
    <DeleteDialog
      open
      onClose={onClose}
      title={`Delete ${n} order${n === 1 ? '' : 's'}`}
      confirmText="DELETE"
      restock={{ defaultOn: true, help: 'Applies to every selected order. Cancelled and expired orders were already restocked and are skipped.' }}
      warnings={['Paid orders are not refunded automatically — refund them in Cashfree. Shop sales with returns are skipped.']}
      consequences={<p>Each order is deleted on its own, with its items, payments, invoice and history. You will see which ones could not be deleted.</p>}
      actionLabel={`Delete ${n} order${n === 1 ? '' : 's'}`}
      onConfirm={async (v) => onDone(await bulkDeleteOrders(orderNos, v))}
    />
  )
}
