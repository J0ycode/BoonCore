import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { Banner, Button, Card, Field, Icon, Select, Textarea } from '@boon/ui'
import { billQueryKey, fetchFolders, fileBills, foldersQueryKey, purchasesQueryKey, saveBillNotes, type Bill } from '../../lib/purchases.ts'
import { errorMessage } from '../inventory/shared.tsx'

/** The bill's custom folders and the owner's note. Works in any status: a verified bill can still be filed. */
export function BillFiling({ bill }: { bill: Bill }) {
  const queryClient = useQueryClient()
  const [folderId, setFolderId] = useState('')
  const folders = useQuery({ queryKey: foldersQueryKey, queryFn: fetchFolders })
  const refresh = () => void queryClient.invalidateQueries({ queryKey: purchasesQueryKey })
  const file = useMutation({
    mutationFn: ({ id, remove }: { id: number; remove: boolean }) => fileBills(id, [bill.id], remove),
    onSuccess: () => {
      setFolderId('')
      refresh()
    },
  })
  const notes = useMutation({
    mutationFn: (text: string) => saveBillNotes(bill.id, text),
    onSuccess: (saved) => {
      queryClient.setQueryData(billQueryKey(bill.id), saved)
      refresh()
    },
  })
  const onNotes = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    notes.mutate(String(new FormData(e.currentTarget).get('notes') ?? ''))
  }
  const available = (folders.data ?? []).filter((f) => !bill.folders.some((b) => b.id === f.id))

  return (
    <Card title="Folders and note">
      <div className="grid gap-4">
        <div className="grid gap-2">
          {bill.folders.length ? (
            <ul aria-label="Folders this bill is in" className="flex flex-wrap gap-2">
              {bill.folders.map((f) => (
                <li key={f.id} className="inline-flex items-center gap-1 rounded-full border border-line-strong bg-mist py-0.5 pr-1 pl-3 text-sm">
                  <Link to={`/purchase-bills?browse=folders&folder=${f.id}`} className="hover:underline">{f.name}</Link>
                  <button
                    type="button"
                    aria-label={`Take out of ${f.name}`}
                    disabled={file.isPending}
                    onClick={() => file.mutate({ id: f.id, remove: true })}
                    className="inline-flex size-7 items-center justify-center rounded-full hover:bg-surface"
                  >
                    <Icon name="close" className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink/60">Not in any folder.</p>
          )}
          {folders.isError ? (
            <Banner tone="warning">Folders could not be loaded.</Banner>
          ) : folders.data && folders.data.length === 0 ? (
            <p className="text-sm text-ink/60">Create folders from <Link to="/purchase-bills?browse=folders" className="text-indigo hover:underline">My folders</Link> in the bills archive.</p>
          ) : (
            available.length > 0 && (
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Add to folder">
                  <Select value={folderId} onChange={(e) => setFolderId(e.target.value)}>
                    <option value="">Choose folder…</option>
                    {available.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                  </Select>
                </Field>
                <Button disabled={!folderId} loading={file.isPending} loadingLabel="Adding…" onClick={() => file.mutate({ id: Number(folderId), remove: false })}>Add</Button>
              </div>
            )
          )}
          {file.isError && <Banner tone="critical">{errorMessage(file.error, 'The folder could not be changed. Try again.')}</Banner>}
        </div>
        <form onSubmit={onNotes} className="grid gap-2">
          <Field label="Note" help="Searchable in the bills archive, e.g. why it was returned or where the paper copy is">
            <Textarea key={bill.notes ?? ''} name="notes" rows={3} maxLength={2000} defaultValue={bill.notes ?? ''} />
          </Field>
          {notes.isError && <Banner tone="critical">{errorMessage(notes.error, 'The note could not be saved. Try again.')}</Banner>}
          <div className="flex items-center gap-3">
            <Button type="submit" loading={notes.isPending} loadingLabel="Saving…">Save note</Button>
            {notes.isSuccess && <span role="status" className="text-sm text-ink/70">Saved</span>}
          </div>
        </form>
      </div>
    </Card>
  )
}
