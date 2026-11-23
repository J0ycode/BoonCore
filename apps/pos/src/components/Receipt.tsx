import { useQuery } from '@tanstack/react-query'
import { BillReceipt } from '@boon/ui'
import { publicSettingsQuery, type Receipt as ReceiptData } from '../lib/pos.ts'

/**
 * 80 mm till receipt (the shared BillReceipt, with the shop's WhatsApp number in the footer). Only one printable
 * copy may be on the page: on-screen previews pass printable={false} and the till prints a separate copy (see
 * PrintCopy in the till).
 */
export function Receipt({ data, printable = true }: { data: ReceiptData; printable?: boolean }) {
  const settings = useQuery(publicSettingsQuery)
  return <BillReceipt data={data} printable={printable} whatsapp={settings.data?.whatsappNumber} />
}
