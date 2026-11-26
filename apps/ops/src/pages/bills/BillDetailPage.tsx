import { useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router'
import { BillReceipt, Button, Card, ErrorState, LoadingState, Page } from '@boon/ui'
import { errorMessage } from '../../components/shared.tsx'
import { formatDateTime } from '../../lib/format.ts'
import { fetchBill, publicSettingsQuery } from '../../lib/bills.ts'

/** One POS bill's full receipt, as the till printed it (items, discounts, Boon Credits, payments and returns). */
export function BillDetailPage() {
  const { orderNo = '' } = useParams()
  const bill = useQuery({ queryKey: ['ops', 'bill', orderNo], queryFn: () => fetchBill(orderNo) })
  const settings = useQuery(publicSettingsQuery)

  return (
    <Page
      title={`Bill ${orderNo}`}
      subtitle={bill.data ? `${bill.data.shop.name}${bill.data.returns.length ? ` · ${bill.data.returns.length} return${bill.data.returns.length === 1 ? '' : 's'}` : ''}` : undefined}
      backTo="/bills"
      backLabel="Back to bills"
      secondaryActions={
        bill.data && (
          <Button onClick={() => window.print()} className="max-sm:flex-1">
            Print receipt
          </Button>
        )
      }
      narrow
    >
      {bill.isPending && <LoadingState />}
      {bill.isError && (
        <Card>
          <ErrorState message={errorMessage(bill.error, 'Could not load this bill.')} onRetry={() => bill.refetch()} />
        </Card>
      )}
      {bill.data?.editedAt && (
        <p className="text-sm text-ink/70 print:hidden">
          Edited by {bill.data.editedByName} at {formatDateTime(bill.data.editedAt)}
        </p>
      )}
      {bill.data && <BillReceipt data={bill.data} whatsapp={settings.data?.whatsappNumber} />}
    </Page>
  )
}
