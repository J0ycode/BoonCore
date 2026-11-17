import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Button, ResponsiveTable, type Column } from '@boon/ui'
import { inventoryQueryKey, updateThreshold, type InventoryLevel } from '../../lib/inventory.ts'
import { errorMessage, fieldClass, variantName } from './shared.tsx'

/** Levels table shared by the inventory and low-stock pages. Without `onAdjust` it is read-only. */
export function LevelsTable({ items, showLocation, onAdjust }: {
  items: InventoryLevel[]
  showLocation?: boolean
  onAdjust?: (level: InventoryLevel) => void
}) {
  const low = (l: InventoryLevel) => (l.quantity <= l.lowStockThreshold ? 'font-semibold text-critical' : '')
  const threshold = (l: InventoryLevel) => (onAdjust ? <ThresholdForm key={l.lowStockThreshold} level={l} /> : l.lowStockThreshold)
  const columns: Column<InventoryLevel>[] = [
    { id: 'variant', header: 'Variant', cell: (l) => <span className="font-medium">{variantName(l.variant)}</span> },
    { id: 'sku', header: 'SKU', cell: (l) => <span className="font-mono text-xs text-ink/70">{l.variant.sku}</span> },
    ...(showLocation ? [{ id: 'location', header: 'Location', cell: (l: InventoryLevel) => <span className="text-ink/80">{l.location.name}</span> }] : []),
    { id: 'qty', header: 'On hand', numeric: true, cell: (l) => <span className={low(l)}>{l.quantity}</span> },
    { id: 'alert', header: 'Low-stock alert at', className: 'tabular-nums', cell: threshold },
  ]
  return (
    <ResponsiveTable
      label="Stock levels"
      rows={items}
      rowKey={(l) => l.id}
      columns={columns}
      card={{
        primary: (l) => variantName(l.variant),
        secondary: (l) => (
          <>
            <span className="font-mono text-xs">{l.variant.sku}</span>
            {showLocation && ` · ${l.location.name}`}
            <span className="mt-1 flex items-center gap-2">
              Alert at {threshold(l)}
            </span>
          </>
        ),
        trailing: (l) => <span className={`text-base ${low(l)}`}>{l.quantity}</span>,
      }}
      rowActionsLabel="Actions"
      rowActions={
        onAdjust
          ? (l) => (
              <Button variant="plain" onClick={() => onAdjust(l)}>
                Adjust<span className="sr-only"> {l.variant.sku}</span>
              </Button>
            )
          : undefined
      }
    />
  )
}

function ThresholdForm({ level }: { level: InventoryLevel }) {
  const queryClient = useQueryClient()
  const [value, setValue] = useState(String(level.lowStockThreshold))
  const save = useMutation({
    mutationFn: (n: number) => updateThreshold(level.id, n),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: inventoryQueryKey }),
  })
  const n = Number(value)
  const changed = value.trim() !== '' && Number.isInteger(n) && n >= 0 && n !== level.lowStockThreshold

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (changed) save.mutate(n)
  }

  return (
    <form onSubmit={onSubmit} className="flex items-center gap-2">
      <label className="sr-only" htmlFor={`threshold-${level.id}`}>Low-stock alert for {level.variant.sku}</label>
      <input
        id={`threshold-${level.id}`}
        type="number"
        min={0}
        step={1}
        inputMode="numeric"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className={`${fieldClass} w-20 tabular-nums`}
      />
      {changed && (
        <Button type="submit" loading={save.isPending} loadingLabel="Saving…">Save</Button>
      )}
      {save.isError && <span role="alert" className="text-xs text-critical">{errorMessage(save.error)}</span>}
    </form>
  )
}
