import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { Banner, Button, Card, controlClass, EmptyState, ErrorState, LoadingState, Page } from '@boon/ui'
import { webCategoriesQueryKey } from '../../lib/products.ts'
import {
  createWebSub,
  deleteWebSub,
  fetchUnplaced,
  fetchWebMapping,
  fetchWebTree,
  mapStoreCategory,
  renameWebCategory,
  reorderWebSubs,
  webMappingKey,
  webTreeKey,
  webUnplacedKey,
  type WebMain,
} from '../../lib/webCategories.ts'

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

function MappingCard({ tree }: { tree: WebMain[] }) {
  const queryClient = useQueryClient()
  const mapping = useQuery({ queryKey: webMappingKey, queryFn: fetchWebMapping })
  const save = useMutation({
    mutationFn: ({ id, webCategoryId }: { id: number; webCategoryId: number | null }) => mapStoreCategory(id, webCategoryId),
    onSuccess: () =>
      Promise.all([queryClient.invalidateQueries({ queryKey: webMappingKey }), queryClient.invalidateQueries({ queryKey: webUnplacedKey })]),
  })

  return (
    <Card title="Store category → website category" subtitle="Products without their own website category are shown where their store category points. Store and POS categories do not change.">
      <div className="px-4 pb-4">
        {save.isError && <Banner title="Mapping not saved">{errorText(save.error)}</Banner>}
        {mapping.isPending ? (
          <LoadingState label="Loading store categories…" />
        ) : mapping.isError ? (
          <ErrorState onRetry={() => mapping.refetch()} />
        ) : mapping.data.length === 0 ? (
          <p className="text-sm text-ink/70">No store categories yet.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-ink/70">
                <th scope="col" className="py-2 pr-3 font-medium">Store category</th>
                <th scope="col" className="py-2 font-medium">Website category</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {mapping.data.map((c) => (
                <tr key={c.id}>
                  <th scope="row" className="py-2 pr-3 text-left font-normal">
                    {c.parent ? `${c.parent.name} › ` : ''}
                    {c.name}
                  </th>
                  <td className="py-2">
                    <select
                      aria-label={`Website category for ${c.name}`}
                      className={fieldClass}
                      value={c.webCategoryId ?? ''}
                      disabled={save.isPending}
                      onChange={(e) => save.mutate({ id: c.id, webCategoryId: e.target.value ? Number(e.target.value) : null })}
                    >
                      <option value="">Not on the website menu</option>
                      {tree.map((main) => (
                        <optgroup key={main.id} label={main.name}>
                          <option value={main.id}>{main.name}</option>
                          {main.children.map((sub) => (
                            <option key={sub.id} value={sub.id}>{main.name} › {sub.name}</option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </Card>
  )
}

function UnplacedBanner() {
  const unplaced = useQuery({ queryKey: webUnplacedKey, queryFn: fetchUnplaced })
  if (unplaced.isPending || unplaced.isError || unplaced.data.count === 0) return null
  const { count, products } = unplaced.data
  return (
    <Banner tone="warning" title={`${count} online ${count === 1 ? 'product has' : 'products have'} no website category`}>
      <p>They open by link and search but are on no category page. Map their store category below, or set a website category on the product.</p>
      <details className="mt-2">
        <summary className="cursor-pointer">Show {count > products.length ? `the first ${products.length}` : 'them'}</summary>
        <ul className="mt-1 list-disc pl-5">
          {products.map((p) => (
            <li key={p.id}>
              <Link className="underline" to={`/products/${p.id}`}>{p.name}</Link> <span className="text-ink/70">(store: {p.category.name})</span>
            </li>
          ))}
        </ul>
      </details>
    </Banner>
  )
}

/** Website categories: the 4 mains and their subcategories, plus how store categories map onto them. */
export function WebCategoriesPage() {
  const tree = useQuery({ queryKey: webTreeKey, queryFn: fetchWebTree })
  const [error, setError] = useState<string | null>(null)

  return (
    <Page title="Website categories" subtitle="The website menu shows these 4 main categories. Subcategories appear as filters on each main category page.">
      <UnplacedBanner />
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
          <MappingCard tree={tree.data} />
        </>
      )}
    </Page>
  )
}
