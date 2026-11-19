import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { Badge, Button, ErrorState, LoadingState, ResponsiveTable } from '@boon/ui'
import { formatPaise } from '../../lib/format.ts'
import { billFileUrl, billQueryKey, type Bill, type BillItem } from '../../lib/purchases.ts'

/** Loads one private bill file with the session cookie as a blob: URL (the store pages may not frame the API). */
export function useBillFile(bill: Pick<Bill, 'id' | 'files'>, index: number) {
  const file = bill.files[index]
  const blob = useQuery({
    queryKey: [...billQueryKey(bill.id), 'file', index],
    queryFn: async () => {
      const res = await fetch(billFileUrl(bill.id, index), { credentials: 'same-origin' })
      if (!res.ok) throw new Error('file')
      return res.blob()
    },
    enabled: Boolean(file),
    staleTime: Infinity,
  })
  const [url, setUrl] = useState<string | null>(null)
  // Object URLs are a browser resource: create one per loaded file and revoke it when it changes.
  useEffect(() => {
    if (!blob.data) return
    const u = URL.createObjectURL(blob.data)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [blob.data])
  return { file, url, blob }
}

const ZOOMS = [1, 1.5, 2, 3, 4]
const PAN_STEP = 40

/** The bill's pages with a page switcher; photos zoom and pan (drag, or arrow keys), PDFs use the browser's viewer. */
export function BillPreview({ bill }: { bill: Pick<Bill, 'id' | 'files' | 'supplier'> }) {
  const [index, setIndex] = useState(0)
  const [zoom, setZoom] = useState(0)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const drag = useRef<{ x: number; y: number; id: number } | null>(null)
  const { file, url, blob } = useBillFile(bill, index)
  const scale = ZOOMS[zoom]
  const isPdf = file?.mime === 'application/pdf'

  const showPage = (i: number) => {
    setIndex(i)
    setZoom(0)
    setPan({ x: 0, y: 0 })
  }
  const zoomTo = (z: number) => {
    setZoom(z)
    if (z === 0) setPan({ x: 0, y: 0 })
  }
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (scale === 1) return
    drag.current = { x: e.clientX - pan.x, y: e.clientY - pan.y, id: e.pointerId }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id === e.pointerId) setPan({ x: e.clientX - drag.current.x, y: e.clientY - drag.current.y })
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const moves: Record<string, [number, number]> = { ArrowLeft: [PAN_STEP, 0], ArrowRight: [-PAN_STEP, 0], ArrowUp: [0, PAN_STEP], ArrowDown: [0, -PAN_STEP] }
    const m = moves[e.key]
    if (!m || scale === 1) return
    e.preventDefault()
    setPan((p) => ({ x: p.x + m[0], y: p.y + m[1] }))
  }

  if (!bill.files.length) return <p className="p-4 text-sm text-ink/60">This bill was typed in by hand, so there are no pages to show.</p>
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-1">
        {bill.files.length > 1 &&
          bill.files.map((f) => (
            <Button key={f.index} size="sm" variant={f.index === index ? 'primary' : 'secondary'} aria-pressed={f.index === index} onClick={() => showPage(f.index)}>
              Page {f.index + 1}
            </Button>
          ))}
        {!isPdf && (
          <span className="ml-auto flex gap-1" role="group" aria-label="Zoom">
            <Button size="sm" onClick={() => zoomTo(zoom - 1)} disabled={zoom === 0} aria-label="Zoom out">−</Button>
            <span className="min-w-12 self-center text-center text-xs tabular-nums" aria-live="polite">{Math.round(scale * 100)}%</span>
            <Button size="sm" onClick={() => zoomTo(zoom + 1)} disabled={zoom === ZOOMS.length - 1} aria-label="Zoom in">+</Button>
            <Button size="sm" variant="plain" onClick={() => zoomTo(0)} disabled={zoom === 0}>Fit</Button>
          </span>
        )}
        {url && <a href={url} target="_blank" rel="noreferrer" className={`${isPdf ? 'ml-auto ' : ''}text-sm font-medium text-indigo hover:underline`}>Open full size</a>}
      </div>
      <div className="overflow-hidden rounded border border-line bg-mist/40">
        {blob.isPending ? (
          <LoadingState label="Loading bill…" />
        ) : blob.isError || !url ? (
          <ErrorState message="Could not load the bill file." onRetry={() => blob.refetch()} />
        ) : isPdf ? (
          <iframe src={url} title={`Bill page ${index + 1}`} className="h-[60vh] w-full bg-white" />
        ) : (
          <div
            tabIndex={0}
            role="img"
            aria-label={`Bill from ${bill.supplier?.name ?? 'supplier'}, page ${index + 1}${scale > 1 ? '. Drag or use the arrow keys to move around' : ''}`}
            className={`max-h-[60vh] touch-none select-none focus-visible:outline-2 focus-visible:outline-indigo ${scale > 1 ? 'cursor-grab active:cursor-grabbing' : ''}`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
            onKeyDown={onKeyDown}
          >
            <img
              src={url}
              alt=""
              draggable={false}
              className="w-full origin-center bg-white"
              style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})` }}
            />
          </div>
        )}
      </div>
    </div>
  )
}

/** Lines of the bill that are tied to a product: in stock already, or (older drafts) matched and added on closing. */
export const productLines = (bill: Pick<Bill, 'items'>) => bill.items.filter((i) => i.received || i.variantId)

const productName = (i: BillItem) => (i.variant ? `${i.variant.product.name} · ${i.variant.label}` : 'Product removed')

/** Read-only list of the bill's product lines; `onUndo` adds an Undo button to lines already in stock. */
export function ProductLines({ bill, onUndo, undoingId }: { bill: Pick<Bill, 'items'>; onUndo?: (item: BillItem) => void; undoingId?: number }) {
  const rows = productLines(bill)
  const status = (i: BillItem) => (i.received ? <Badge tone="success">In stock</Badge> : <Badge tone="neutral">Added on closing</Badge>)
  const undo = (i: BillItem) =>
    onUndo && i.received ? (
      <Button size="sm" variant="plain" onClick={() => onUndo(i)} loading={undoingId === i.id} loadingLabel="Undoing…" disabled={undoingId !== undefined}>
        Undo
      </Button>
    ) : null
  if (!rows.length) return <p className="p-4 text-sm text-ink/60">No products added from this bill yet.</p>
  return (
    <ResponsiveTable
      label="Products from this bill"
      rows={rows}
      rowKey={(i) => i.id}
      columns={[
        { id: 'product', header: 'Product', cell: (i) => <span className="font-medium">{productName(i)}</span> },
        { id: 'desc', header: 'On the bill', cell: (i) => <span className="text-ink/70">{i.description}</span> },
        { id: 'qty', header: 'Qty', numeric: true, cell: (i) => i.qty },
        { id: 'cost', header: 'Cost', numeric: true, cell: (i) => (i.unitCost === null ? '—' : formatPaise(i.unitCost)) },
        { id: 'status', header: 'Status', cell: status },
        ...(onUndo ? [{ id: 'undo', header: <span className="sr-only">Undo</span>, cell: undo }] : []),
      ]}
      card={{
        primary: productName,
        secondary: (i) => `${i.qty} × ${i.unitCost === null ? '—' : formatPaise(i.unitCost)} · ${i.received ? 'in stock' : 'added on closing'}`,
        trailing: (i) => undo(i) ?? status(i),
      }}
    />
  )
}
