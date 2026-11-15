import { useQuery } from '@tanstack/react-query'
import { Dialog, DeleteDialog, ErrorState, LoadingState } from '@boon/ui'
import { fetchMe, meQueryKey } from '../lib/api.ts'
import { archiveProduct, deleteProduct, fetchProductDeletePreview } from '../lib/deletes.ts'

/** Deletes are for DEVELOPER and OWNER only (the API enforces it); STORE_STAFF never see the icons. */
export function useCanDelete() {
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe })
  return me.data?.role === 'DEVELOPER' || me.data?.role === 'OWNER'
}

/** Hard delete when the product has no history; otherwise explains why and offers Archive. */
export function ProductDeleteDialog({ product, onClose, onDone }: {
  product: { id: number; name: string } | null
  onClose: () => void
  onDone: (outcome: 'deleted' | 'archived') => void
}) {
  const preview = useQuery({
    queryKey: ['admin', 'products', 'delete-preview', product?.id],
    queryFn: () => fetchProductDeletePreview(product!.id),
    enabled: product !== null,
    staleTime: 0,
    gcTime: 0,
  })
  if (product === null) return null
  const title = `Delete ${product.name}`
  if (!preview.data) {
    return (
      <Dialog open title={title} onClose={onClose}>
        {preview.isError ? <ErrorState onRetry={() => preview.refetch()} /> : <LoadingState label="Checking the product…" />}
      </Dialog>
    )
  }
  const p = preview.data
  const h = p.history
  return (
    <DeleteDialog
      open
      onClose={onClose}
      title={title}
      blocked={p.blocked}
      alternative={
        p.blocked && p.canArchive
          ? {
              label: 'Archive instead',
              onClick: async (v) => {
                await archiveProduct(product.id, v)
                onDone('archived')
              },
            }
          : undefined
      }
      consequences={
        p.blocked ? (
          <p>
            On record: {h.orderItems} order line{h.orderItems === 1 ? '' : 's'}, {h.movements} stock movement{h.movements === 1 ? '' : 's'},{' '}
            {h.transferItems} transfer line{h.transferItems === 1 ? '' : 's'}. Archiving hides it from the shop and keeps it for reports.
            {!p.canArchive && ' It is already archived.'}
          </p>
        ) : (
          <p>The product, all its variants, images and stock rows are removed for good, along with cart lines, wishlist entries and reviews.</p>
        )
      }
      actionLabel="Delete product"
      onConfirm={async (v) => {
        await deleteProduct(product.id, v)
        onDone('deleted')
      }}
    />
  )
}
