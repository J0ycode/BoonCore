import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Button } from '@boon/ui'
import { inventoryQueryKey, updateThreshold, type InventoryLevel } from '../../lib/inventory.ts'
import { errorMessage, fieldClass, variantName } from './shared.tsx'

/** Levels table shared by the inventory and low-stock pages. Without `onAdjust` it is read-only. */
export function LevelsTable({ items, showLocation, onAdjust }: {
  items: InventoryLevel[]
  showLocation?: boolean
  onAdjust?: (level: InventoryLevel) => void
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Stock levels</caption>
        <thead className="border-b border-line bg-mist/70 text-xs font-semibold text-ink/70">
          <tr>
            <th scope="col" className="px-4 py-2">Variant</th>
            <th scope="col" className="px-4 py-2">SKU</th>
            {showLocation && <th scope="col" className="px-4 py-2">Location</th>}
            <th scope="col" className="px-4 py-2 text-right">On hand</th>
            <th scope="col" className="px-4 py-2">Low-stock alert at</th>
            {onAdjust && <th scope="col" className="px-4 py-2"><span className="sr-only">Actions</span></th>}
          </tr>
        </thead>
        <tbody>
          {items.map((level) => (
            <tr key={level.id} className="border-b border-ink/5 last:border-0 hover:bg-mist/60">
              <td className="px-4 py-2 font-medium">{variantName(level.variant)}</td>
              <td className="px-4 py-2 font-mono text-xs text-ink/70">{level.variant.sku}</td>
              {showLocation && <td className="px-4 py-2 text-ink/80">{level.location.name}</td>}
              <td
                className={`px-4 py-2 text-right tabular-nums ${level.quantity <= level.lowStockThreshold ? 'font-semibold text-critical' : ''}`}
              >
                {level.quantity}
              </td>
              <td className="px-4 py-2 tabular-nums">
                {onAdjust ? <ThresholdForm key={level.lowStockThreshold} level={level} /> : level.lowStockThreshold}
              </td>
              {onAdjust && (
                <td className="px-4 py-2 text-right">
                  <Button variant="plain" onClick={() => onAdjust(level)}>
                    Adjust<span className="sr-only"> {level.variant.sku}</span>
                  </Button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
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
