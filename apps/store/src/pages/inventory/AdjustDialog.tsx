import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useState, type FormEvent } from 'react'
import { Banner, Button } from '@boon/ui'
import { adjustStock, inventoryQueryKey, type AdjustInput, type LocationRef, type VariantRef } from '../../lib/inventory.ts'
import { Dialog, errorMessage, fieldClass, VariantPicker, variantName } from './shared.tsx'

type Mode = 'receive' | 'adjust' | 'set'

/** Changes one variant's quantity at one location. With no variant given, the user picks one by SKU first. */
export function AdjustDialog({ open, location, variant: given, quantity, onClose }: {
  open: boolean
  location: LocationRef
  variant: VariantRef | null
  quantity: number
  onClose: () => void
}) {
  return (
    <Dialog open={open} title={`Adjust stock at ${location.name}`} onClose={onClose} dismissible={false}>
      <AdjustForm key={given?.id ?? 'pick'} location={location} given={given} quantity={quantity} onClose={onClose} />
    </Dialog>
  )
}

function AdjustForm({ location, given, quantity, onClose }: {
  location: LocationRef
  given: VariantRef | null
  quantity: number
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const ids = { mode: useId(), amount: useId(), note: useId() }
  const [picked, setPicked] = useState<VariantRef | null>(null)
  const variant = given ?? picked
  const current = given ? quantity : 0
  const [mode, setMode] = useState<Mode>('receive')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')

  const save = useMutation({
    mutationFn: adjustStock,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: inventoryQueryKey })
      onClose()
    },
  })

  const n = Number(amount)
  const valid =
    amount.trim() !== '' &&
    Number.isInteger(n) &&
    (mode === 'receive' ? n > 0 : mode === 'adjust' ? n !== 0 : n >= 0)
  const result = mode === 'set' ? n : current + n

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (!variant || !valid) return
    const base = { locationId: location.id, variantId: variant.id, note: note.trim() || undefined }
    const input: AdjustInput =
      mode === 'set'
        ? { ...base, reason: 'ADJUST', setTo: n }
        : { ...base, reason: mode === 'receive' ? 'RECEIVE' : 'ADJUST', delta: n }
    save.mutate(input)
  }

  if (!variant) {
    return (
      <div className="space-y-4">
        <VariantPicker label="Find a variant to adjust" onPick={setPicked} />
        <div className="flex justify-end">
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </div>
    )
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4 text-sm">
      <p>
        <span className="font-medium">{variantName(variant)}</span>
        <span className="ml-2 font-mono text-xs text-ink/60">{variant.sku}</span>
        {given && <span className="block text-ink/60">On hand: {current}</span>}
      </p>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor={ids.mode} className="mb-1 block font-medium">Change</label>
          <select id={ids.mode} className={`${fieldClass} w-full`} value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
            <option value="receive">Receive (add)</option>
            <option value="adjust">Adjust by (+/−)</option>
            <option value="set">Set quantity to</option>
          </select>
        </div>
        <div>
          <label htmlFor={ids.amount} className="mb-1 block font-medium">Quantity</label>
          <input
            id={ids.amount}
            type="number"
            inputMode="numeric"
            step={1}
            min={mode === 'adjust' ? undefined : mode === 'receive' ? 1 : 0}
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className={`${fieldClass} w-full tabular-nums`}
          />
        </div>
      </div>
      <div>
        <label htmlFor={ids.note} className="mb-1 block font-medium">Note <span className="font-normal text-ink/60">(optional)</span></label>
        <input id={ids.note} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} className={`${fieldClass} w-full`} />
      </div>
      {valid && given && (
        <p className={result < 0 ? 'text-critical' : 'text-ink/70'}>
          New quantity: <span className="tabular-nums font-medium">{result}</span>
        </p>
      )}
      {save.isError && <Banner title="Stock not changed">{errorMessage(save.error)}</Banner>}
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={!valid} loading={save.isPending} loadingLabel="Saving…">
          Save
        </Button>
      </div>
    </form>
  )
}
