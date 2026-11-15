import { useQuery } from '@tanstack/react-query'
import { Dialog, DeleteDialog, ErrorState, LoadingState } from '@boon/ui'
import { fetchMe, meQueryKey, request } from '../lib/api.ts'

type SaleDeletePreview = { orderNo: string; itemCount: number; canRestock: boolean; restockDefault: boolean; highImpact: boolean; blocked: string | null; warnings: string[] }

/** Deleting sales is for DEVELOPER and OWNER signed in to the till (the API enforces it); cashiers never see it. */
export function useCanDelete() {
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe })
  return me.data?.role === 'DEVELOPER' || me.data?.role === 'OWNER'
}

const salePath = (orderNo: string) => `/pos/sales/${encodeURIComponent(orderNo)}`

export function SaleDeleteDialog({ orderNo, onClose, onDeleted }: { orderNo: string | null; onClose: () => void; onDeleted: () => void }) {
  const preview = useQuery({
    queryKey: ['pos', 'sales', 'delete-preview', orderNo],
    queryFn: () => request<SaleDeletePreview>('GET', `${salePath(orderNo!)}/delete-preview`),
    enabled: orderNo !== null,
    staleTime: 0,
    gcTime: 0,
  })
  if (orderNo === null) return null
  const title = `Delete sale ${orderNo}`
  if (!preview.data) {
    return (
      <Dialog open title={title} onClose={onClose}>
        {preview.isError ? <ErrorState onRetry={() => preview.refetch()} /> : <LoadingState label="Checking the sale…" />}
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
      warnings={[...p.warnings, 'Money taken for this bill is not refunded by deleting it.']}
      confirmText={p.highImpact ? p.orderNo : undefined}
      restock={p.canRestock ? { defaultOn: p.restockDefault, help: 'Puts the items back at the shop that sold them.' } : undefined}
      consequences={<p>The bill, its {p.itemCount} item{p.itemCount === 1 ? '' : 's'}, payments and receipt are removed for good and drop out of the day's totals.</p>}
      actionLabel="Delete sale"
      onConfirm={async (v) => {
        await request<unknown>('DELETE', salePath(p.orderNo), {
          reason: v.reason,
          password: v.password,
          ...(v.confirm && { confirm: v.confirm }),
          ...(p.canRestock && { restock: v.restock }),
        })
        onDeleted()
      }}
    />
  )
}
