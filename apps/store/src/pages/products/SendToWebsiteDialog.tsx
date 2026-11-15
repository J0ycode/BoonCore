import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useState, type FormEvent } from 'react'
import { Banner, Button } from '@boon/ui'
import { productsQueryKey, sendToWebsite, WEBSITE_STATUS_LABEL, type WebsiteStatus } from '../../lib/products.ts'
import { Dialog, errorMessage, fieldClass } from '../inventory/shared.tsx'

export type SendItem = { id: number; name: string; websiteStatus: WebsiteStatus; websiteQty: number }

/**
 * Sends products to the website admin inbox. No stock moves: the website sells the pooled stock of the store
 * and the shops minus each product's reserve, shown here for information.
 */
export function SendToWebsiteDialog({ open, products, onClose }: { open: boolean; products: SendItem[]; onClose: () => void }) {
  return (
    <Dialog open={open} title={products.length === 1 ? `Send ${products[0].name} to the website` : `Send ${products.length} products to the website`} onClose={onClose}>
      {open && <SendForm key={products.map((p) => p.id).join(',')} products={products} onClose={onClose} />}
    </Dialog>
  )
}

function SendForm({ products, onClose }: { products: SendItem[]; onClose: () => void }) {
  const queryClient = useQueryClient()
  const noteId = useId()
  const [note, setNote] = useState('')
  const [done, setDone] = useState<string | null>(null)

  const send = useMutation({
    mutationFn: () => sendToWebsite({ productIds: products.map((p) => p.id), note: note.trim() || undefined }),
    onSuccess: async ({ submitted, skipped }) => {
      setDone(
        `${submitted.length} sent to the website team.` +
          (skipped.length ? ` ${skipped.length} skipped (already waiting or already live).` : ''),
      )
      await queryClient.invalidateQueries({ queryKey: productsQueryKey })
    },
  })

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    send.mutate()
  }

  if (done) {
    return (
      <div className="space-y-4">
        <Banner tone="success">{done}</Banner>
        <div className="flex justify-end"><Button variant="primary" onClick={onClose}>Done</Button></div>
      </div>
    )
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4 text-sm">
      <p className="text-ink/70">
        No stock moves. The website sells what the store and shops hold, minus the pieces kept back for the shops.
      </p>
      <div className="max-h-72 overflow-auto rounded-lg border border-line">
        <table className="w-full text-left">
          <caption className="sr-only">Products to send</caption>
          <thead className="border-b border-line bg-mist/70 text-xs font-semibold text-ink/70">
            <tr>
              <th scope="col" className="px-3 py-2">Product</th>
              <th scope="col" className="px-3 py-2">Website</th>
              <th scope="col" className="px-3 py-2 text-right">Website qty</th>
            </tr>
          </thead>
          <tbody>
            {products.map((p) => (
              <tr key={p.id} className="border-b border-ink/5 last:border-0">
                <td className="px-3 py-2 font-medium">{p.name}</td>
                <td className="px-3 py-2 text-ink/70">{WEBSITE_STATUS_LABEL[p.websiteStatus]}</td>
                <td className="px-3 py-2 text-right tabular-nums">{p.websiteQty}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div>
        <label htmlFor={noteId} className="mb-1 block font-medium">Note for the website team <span className="font-normal text-ink/60">(optional)</span></label>
        <input id={noteId} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} className={`${fieldClass} w-full`} />
      </div>
      {send.isError && <Banner title="Not sent">{errorMessage(send.error)}</Banner>}
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" loading={send.isPending} loadingLabel="Sending…">Send to website</Button>
      </div>
    </form>
  )
}
