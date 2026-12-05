import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router'
import { SaleDeleteDialog, useCanDelete } from '../../components/SaleDeleteDialog.tsx'
import { Receipt } from '../../components/Receipt.tsx'
import { Banner, Button, ButtonLink, ErrorState, LoadingState, Page } from '@boon/ui'
import { formatPaise } from '../../lib/format.ts'
import { canEditBills } from '../../lib/access.ts'
import { fetchMe, meQueryKey } from '../../lib/api.ts'
import { fetchReceipt, formatIstTime } from '../../lib/pos.ts'

export function ReceiptPage() {
  const { orderNo = '' } = useParams()
  const fresh = (useLocation().state as { fresh?: boolean } | null)?.fresh === true
  const receipt = useQuery({ queryKey: ['pos', 'receipt', orderNo], queryFn: () => fetchReceipt(orderNo) })

  const canReturn = receipt.data?.items.some((i) => i.qty > i.returnedQty) ?? false
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe })
  const canEdit = !!receipt.data?.editable && !!me.data && canEditBills(me.data)
  const canDelete = useCanDelete()
  const [deleting, setDeleting] = useState(false)
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const actions = [
    ...(canEdit ? [{ label: 'Edit', icon: 'clock' as const, to: `/sales/${encodeURIComponent(orderNo)}/edit` }] : []),
    ...(receipt.data && canReturn ? [{ label: 'Return / exchange', icon: 'back' as const, to: `/sales/${encodeURIComponent(orderNo)}/return` }] : []),
    ...(receipt.data && canDelete ? [{ label: 'Delete bill', icon: 'trash' as const, critical: true, onSelect: () => setDeleting(true) }] : []),
  ]
  return (
    <Page
      title={`Bill ${orderNo}`}
      backTo={fresh ? '/' : '/sales'}
      backLabel={fresh ? 'Back to till' : 'Back to sales'}
      primaryAction={
        fresh ? (
          <ButtonLink to="/" variant="primary" className="px-6 py-3 text-base">
            New sale
          </ButtonLink>
        ) : undefined
      }
      actions={actions}
      secondaryActions={
        receipt.data && (
          <Button size="lg" onClick={() => window.print()} autoFocus={fresh} className="max-sm:flex-1">
            Print receipt
          </Button>
        )
      }
      narrow
    >
      {receipt.isPending && <LoadingState />}
      {receipt.isError && (
        <ErrorState message="Could not load this bill." onRetry={() => receipt.refetch()} />
      )}
      {receipt.data && (
        <>
          {fresh && receipt.data.changeGiven > 0 && (
            <div className="print:hidden">
              <Banner tone="success" title={`Give change: ${formatPaise(receipt.data.changeGiven)}`} />
            </div>
          )}
          {receipt.data.editedAt && (
            <p className="text-sm text-ink/70 print:hidden">
              Edited by {receipt.data.editedByName} at {formatIstTime(receipt.data.editedAt)}
            </p>
          )}
          <Receipt data={receipt.data} />
        </>
      )}
      <SaleDeleteDialog
        orderNo={deleting ? orderNo : null}
        onClose={() => setDeleting(false)}
        onDeleted={() => {
          void queryClient.invalidateQueries({ queryKey: ['pos'] })
          navigate('/sales', { replace: true })
        }}
      />
    </Page>
  )
}
