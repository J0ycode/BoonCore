import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Banner, Button, Card, controlClass, EmptyState, ErrorState, LoadingState, Page } from '@boon/ui'
import { webCategoriesQueryKey } from '../../lib/products.ts'
import {
  createWebSub,
  deleteWebSub,
  fetchWebTree,
  renameWebCategory,
  reorderWebSubs,
  webTreeKey,
  webUnplacedKey,
  type WebMain,
} from '../../lib/webCategories.ts'
import { UnplacedProductsPanel } from './UnplacedProductsPanel.tsx'

const fieldClass = `${controlClass} w-full py-2`
const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong. Try again.')

/** Inline rename: a labelled text field with Save and Cancel. */
function RenameForm({ label, initial, busy, onSave, onCancel }: { label: string; initial: string; busy: boolean; onSave: (name: string) => void; onCancel: () => void }) {
  const [name, setName] = useState(initial)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    onSave(name.trim())
  }
  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
      <label className="sr-only" htmlFor={`rename-${label}`}>New name for {label}</label>
      <input id={`rename-${label}`} className={`${controlClass} py-1.5`} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      <Button type="submit" size="sm" variant="primary" disabled={name.trim().length < 2} loading={busy} loadingLabel="Saving…">Save</Button>
      <Button type="button" size="sm" onClick={onCancel}>Cancel</Button>
    </form>
  )
}

function MainCard({ main, onError }: { main: WebMain; onError: (text: string) => void }) {
  const queryClient = useQueryClient()
  const [renaming, setRenaming] = useState<number | null>(null)
  const [newName, setNewName] = useState('')
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: webTreeKey }),
      queryClient.invalidateQueries({ queryKey: webCategoriesQueryKey }),
      queryClient.invalidateQueries({ queryKey: webUnplacedKey }),
    ])
  const after = { onSuccess: refresh, onError: (err: unknown) => onError(errorText(err)) }
  const rename = useMutation({ mutationFn: ({ id, name }: { id: number; name: string }) => renameWebCategory(id, name), ...after })
  const create = useMutation({ mutationFn: (name: string) => createWebSub(name, main.id), ...after })
  const remove = useMutation({ mutationFn: deleteWebSub, ...after })
  const reorder = useMutation({ mutationFn: (ids: number[]) => reorderWebSubs(main.id, ids), ...after })

  const move = (index: number, by: -1 | 1) => {
    const ids = main.children.map((c) => c.id)
    ;[ids[index], ids[index + by]] = [ids[index + by], ids[index]]
    reorder.mutate(ids)
  }
  const add = (e: FormEvent) => {
    e.preventDefault()
    create.mutate(newName.trim(), { onSuccess: () => setNewName('') })
  }
  const saveRename = (id: number) => (name: string) => rename.mutate({ id, name }, { onSuccess: () => setRenaming(null) })

  return (
    <Card
      title={renaming === main.id ? undefined : main.name}
      subtitle={`/c/${main.slug} · main category`}
      actions={renaming === main.id ? undefined : <Button size="sm" onClick={() => setRenaming(main.id)}>Rename</Button>}
    >
      <div className="px-4 pb-4">
        {renaming === main.id && (
          <div className="pb-3">
            <RenameForm label={main.name} initial={main.name} busy={rename.isPending} onSave={saveRename(main.id)} onCancel={() => setRenaming(null)} />
          </div>
        )}
        {main.children.length === 0 ? (
          <p className="text-sm text-ink/70">No subcategories yet.</p>
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {main.children.map((sub, i) => (
              <li key={sub.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                {renaming === sub.id ? (
                  <RenameForm label={sub.name} initial={sub.name} busy={rename.isPending} onSave={saveRename(sub.id)} onCancel={() => setRenaming(null)} />
                ) : (
                  <>
                    <span className="min-w-0">
                      <span className="font-medium">{sub.name}</span>
                      <span className="ml-2 text-xs text-ink/60">{sub._count.products} filed directly</span>
                    </span>
                    <span className="flex flex-wrap gap-1">
                      <Button size="sm" aria-label={`Move ${sub.name} up`} disabled={i === 0 || reorder.isPending} onClick={() => move(i, -1)}>↑</Button>
                      <Button size="sm" aria-label={`Move ${sub.name} down`} disabled={i === main.children.length - 1 || reorder.isPending} onClick={() => move(i, 1)}>↓</Button>
                      <Button size="sm" onClick={() => setRenaming(sub.id)}>Rename</Button>
                      <Button
                        size="sm"
                        variant="critical"
                        disabled={remove.isPending}
                        onClick={() => {
                          if (window.confirm(`Delete "${sub.name}"? Its products and store mappings lose this website category.`)) remove.mutate(sub.id)
                        }}
                      >
                        Delete
                      </Button>
                    </span>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        <form onSubmit={add} className="mt-3 flex flex-wrap items-end gap-2">
          <label className="grow text-sm font-medium">
            New subcategory in {main.name}
            <input className={`${fieldClass} mt-1`} value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={80} />
          </label>
          <Button type="submit" disabled={newName.trim().length < 2} loading={create.isPending} loadingLabel="Adding…">Add</Button>
        </form>
      </div>
    </Card>
  )
}

/** Website categories: the 4 mains and their subcategories, plus online products that still need one. */
export function WebCategoriesPage() {
  const tree = useQuery({ queryKey: webTreeKey, queryFn: fetchWebTree })
  const [error, setError] = useState<string | null>(null)

  return (
    <Page title="Website categories" subtitle="The website menu shows these 4 main categories. Subcategories appear as filters on each main category page.">
      {error && <Banner title="Not saved">{error}</Banner>}
      {tree.isPending ? (
        <LoadingState label="Loading website categories…" />
      ) : tree.isError ? (
        <ErrorState onRetry={() => tree.refetch()} />
      ) : tree.data.length === 0 ? (
        <EmptyState heading="No website categories">The main categories are added by the database migration.</EmptyState>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            {tree.data.map((main) => (
              <MainCard key={main.id} main={main} onError={setError} />
            ))}
          </div>
        </>
      )}
      <UnplacedProductsPanel />
    </Page>
  )
}
