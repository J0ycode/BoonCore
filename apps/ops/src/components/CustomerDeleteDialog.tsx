import { useQuery } from '@tanstack/react-query'
import { Dialog, DeleteDialog, ErrorState, LoadingState, type DeleteChoice } from '@boon/ui'
import { bulkDeleteCustomers, deleteCustomer, fetchCustomerDeletePreview, type BulkResult, type CustomerDeleteResult } from '../lib/deletes.ts'

const choices: DeleteChoice[] = [
  {
    value: 'anonymise',
    label: 'Delete customer, keep orders',
    help: 'Name, phone, email, addresses, cart, wishlist, notes, tags and reviews are removed and they are signed out. Orders stay for accounting with their shipping details.',
  },
  {
    value: 'cascade',
    label: 'Delete customer and all their orders',
    help: 'Every order is deleted too, with its payments and invoice. Paid orders are not refunded automatically.',
  },
]

const restockOption = { defaultOn: true, help: 'For deleted orders that had not been cancelled or expired. Only used when orders are deleted.' }

export function CustomerDeleteDialog({ customer, onClose, onDeleted }: {
  customer: { id: number; name: string; phone: string | null } | null
  onClose: () => void
  onDeleted: (result: CustomerDeleteResult) => void
}) {
  const preview = useQuery({
    queryKey: ['ops', 'customers', 'delete-preview', customer?.id],
    queryFn: () => fetchCustomerDeletePreview(customer!.id),
    enabled: customer !== null,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
  if (customer === null) return null
  const title = `Delete customer ${customer.name}`
  if (!preview.data) {
    return (
      <Dialog open title={title} onClose={onClose}>
        {preview.isError ? <ErrorState message={preview.error.message} onRetry={() => preview.refetch()} /> : <LoadingState label="Checking the customer…" />}
      </Dialog>
    )
  }
  const p = preview.data
  const hasOrders = p.orderCount > 0
  return (
    <DeleteDialog
      open
      onClose={onClose}
      title={title}
      choices={hasOrders ? choices : undefined}
      restock={hasOrders ? restockOption : undefined}
      // Accounts without a phone (Google or email-code login) confirm with customer-<id>, as the API expects.
      confirmText={p.highImpact ? (customer.phone ?? `customer-${customer.id}`) : undefined}
      warnings={p.paidOrders > 0 ? [`${p.paidOrders} of their orders were paid. Deleting orders does not refund anyone — refund online payments in Cashfree.`] : []}
      consequences={
        hasOrders ? (
          <p>This customer has {p.orderCount} order{p.orderCount === 1 ? '' : 's'}. Choose whether to keep them.</p>
        ) : (
          <p>The customer, their addresses, cart, wishlist, reviews, notes, tags and OTP requests are removed for good.</p>
        )
      }
      actionLabel="Delete customer"
      onConfirm={async (v) => onDeleted(await deleteCustomer(customer.id, v))}
    />
  )
}

export function BulkCustomerDeleteDialog({ ids, onClose, onDone }: { ids: number[] | null; onClose: () => void; onDone: (r: BulkResult) => void }) {
  if (ids === null) return null
  const n = ids.length
  return (
    <DeleteDialog
      open
      onClose={onClose}
      title={`Delete ${n} customer${n === 1 ? '' : 's'}`}
      confirmText="DELETE"
      choices={choices}
      restock={restockOption}
      warnings={['Customers without orders are deleted outright. The choice below applies to those with orders. The walk-in customer is always skipped.']}
      consequences={<p>Each customer is deleted on its own. You will see which ones could not be deleted.</p>}
      actionLabel={`Delete ${n} customer${n === 1 ? '' : 's'}`}
      onConfirm={async (v) => onDone(await bulkDeleteCustomers(ids, v))}
    />
  )
}
