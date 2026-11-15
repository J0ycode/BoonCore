import { useQuery } from '@tanstack/react-query'
import { useLocation, useParams } from 'react-router'
import { Receipt } from '../../components/Receipt.tsx'
import { Banner, Button, ButtonLink, ErrorState, LoadingState, Page } from '@boon/ui'
import { formatPaise } from '../../lib/format.ts'
import { fetchReceipt } from '../../lib/pos.ts'

export function ReceiptPage() {
  const { orderNo = '' } = useParams()
  const fresh = (useLocation().state as { fresh?: boolean } | null)?.fresh === true
  const receipt = useQuery({ queryKey: ['pos', 'receipt', orderNo], queryFn: () => fetchReceipt(orderNo) })

  const canReturn = receipt.data?.items.some((i) => i.qty > i.returnedQty) ?? false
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
      secondaryActions={
        receipt.data && (
          <>
            {canReturn && (
              <ButtonLink to={`/sales/${encodeURIComponent(orderNo)}/return`} className="px-5 py-3 text-base">
                Return / exchange
              </ButtonLink>
            )}
            <Button onClick={() => window.print()} autoFocus={fresh} className="px-5 py-3 text-base">
              Print receipt
            </Button>
          </>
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
          <Receipt data={receipt.data} />
        </>
      )}
    </Page>
  )
}
