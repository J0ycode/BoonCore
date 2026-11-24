import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Banner, Button, Card, ErrorState } from '@boon/ui'
import { formatDateTime } from '../../lib/format.ts'
import {
  deleteSavedLabelList,
  fetchSavedLabelList,
  fetchSavedLabels,
  saveLabelList,
  savedLabelsQueryKey,
  timeLeft,
  type SavedLabelSettings,
} from '../../lib/labels.ts'

type Loaded = Awaited<ReturnType<typeof fetchSavedLabelList>>

/** Saves the current label list under a name for 48 hours, and lists saved ones to load back, print or delete. */
export function SavedLabelsCard({
  items,
  settings,
  userId,
  canDeleteAny,
  onLoad,
}: {
  items: { variantId: number; quantity: number }[]
  settings: SavedLabelSettings
  userId: number
  canDeleteAny: boolean
  onLoad: (loaded: Loaded) => void
}) {
  const queryClient = useQueryClient()
  const [name, setName] = useState('')
  const [savedName, setSavedName] = useState<string | null>(null)
  const list = useQuery({ queryKey: savedLabelsQueryKey, queryFn: fetchSavedLabels, refetchInterval: 60_000 })

  const save = useMutation({
    mutationFn: () => saveLabelList({ name: name.trim(), items, settings }),
    onSuccess: ({ batch }) => {
      setSavedName(batch.name)
      setName('')
      void queryClient.invalidateQueries({ queryKey: savedLabelsQueryKey })
    },
  })
  const open = useMutation({ mutationFn: fetchSavedLabelList, onSuccess: onLoad })
  const remove = useMutation({
    mutationFn: deleteSavedLabelList,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: savedLabelsQueryKey }),
  })

  const onSave = (e: FormEvent) => {
    e.preventDefault()
    setSavedName(null)
    save.mutate()
  }

  const now = list.dataUpdatedAt || Date.now()
  return (
    <Card title="Saved labels" subtitle="Lists are kept for 48 hours. Opening one uses each size's current name, MRP and barcode.">
      <form onSubmit={onSave} className="flex flex-wrap items-end gap-2" aria-label="Save this label list">
        <label className="min-w-48 flex-1 text-sm font-medium">
          List name
          <input
            className="mt-1 w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-sm"
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. New arrivals rack"
            autoComplete="off"
          />
        </label>
        <Button type="submit" disabled={!items.length || !name.trim()} loading={save.isPending} loadingLabel="Saving…">
          Save list
        </Button>
      </form>
      {!items.length && <p className="mt-1 text-xs text-ink/60">Add sizes with at least one label to save a list.</p>}
      {savedName && <p role="status" className="mt-2 text-sm text-ink/70">Saved "{savedName}".</p>}
      {save.isError && <div className="mt-2"><Banner>{save.error.message}</Banner></div>}
      {open.isError && <div className="mt-2"><Banner>{open.error.message}</Banner></div>}
      {remove.isError && <div className="mt-2"><Banner>{remove.error.message}</Banner></div>}

      <div className="mt-4">
        {list.isPending ? (
          <p className="text-sm text-ink/60">Loading saved labels…</p>
        ) : list.isError ? (
          <ErrorState message={list.error.message} onRetry={() => void list.refetch()} />
        ) : list.data.batches.length === 0 ? (
          <p className="text-sm text-ink/70">No saved label lists.</p>
        ) : (
          <ul className="divide-y divide-line rounded-md border border-line">
            {list.data.batches.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 text-sm">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{b.name}</span>
                  <span className="text-xs text-ink/60">
                    {b.sizes} size{b.sizes === 1 ? '' : 's'} · {b.createdByName} · {formatDateTime(b.createdAt)} · {timeLeft(b.expiresAt, now)}
                  </span>
                </span>
                <span className="flex gap-2">
                  <Button size="sm" loading={open.isPending && open.variables === b.id} loadingLabel="Opening…" onClick={() => open.mutate(b.id)}>
                    Open
                  </Button>
                  {(canDeleteAny || b.createdById === userId) && (
                    <Button
                      variant="plain"
                      size="sm"
                      loading={remove.isPending && remove.variables === b.id}
                      loadingLabel="Deleting…"
                      onClick={() => {
                        if (window.confirm(`Delete the saved label list "${b.name}"?`)) remove.mutate(b.id)
                      }}
                    >
                      Delete
                    </Button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  )
}
