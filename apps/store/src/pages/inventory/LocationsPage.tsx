import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useState, type FormEvent } from 'react'
import { Badge, Banner, Button, Card, DeleteButton, EmptyState, ErrorState, LoadingState, Page, ResponsiveTable } from '@boon/ui'
import { LocationDeleteDialog, useCanDelete } from '../../components/StoreDeleteDialogs.tsx'
import {
  createLocation,
  locationsQueryKey,
  updateLocation,
  type Location,
  type LocationInput,
  type LocationType,
} from '../../lib/inventory.ts'
import { Dialog, errorMessage, fieldClass, useLocations } from './shared.tsx'

const typeLabels: Record<LocationType, string> = { WAREHOUSE: 'Warehouse', STORE: 'Store', ONLINE: 'Website' }

export function LocationsPage() {
  const locations = useLocations()
  const [editing, setEditing] = useState<{ location: Location | null } | null>(null)
  const [deleting, setDeleting] = useState<{ id: number; name: string } | null>(null)
  const canDelete = useCanDelete()
  const queryClient = useQueryClient()

  return (
    <Page
      title="Locations"
      subtitle="Warehouses and shops that hold stock."
      backTo="/"
      backLabel="Stock"
      primaryAction={<Button variant="primary" onClick={() => setEditing({ location: null })}>Add location</Button>}
    >
      <Card flush>
        {locations.isPending ? (
          <LoadingState label="Loading locations…" />
        ) : locations.isError ? (
          <ErrorState onRetry={() => locations.refetch()} />
        ) : locations.data.length === 0 ? (
          <EmptyState heading="No locations yet">Add each shop that holds stock.</EmptyState>
        ) : (
          <ResponsiveTable
            label="Locations"
            rows={locations.data}
            rowKey={(l) => l.id}
            columns={[
              {
                id: 'name',
                header: 'Name',
                cell: (l) => (
                  <span className="font-medium">
                    {l.name}
                    {l.code === 'MAIN' && <span className="block text-xs font-normal text-ink/60">Receives all stock</span>}
                    {l.type === 'ONLINE' && <span className="block text-xs font-normal text-ink/60">Stock the website sells</span>}
                  </span>
                ),
              },
              {
                id: 'code',
                header: 'Code',
                cell: (l) => (
                  <span className="font-mono text-xs">
                    {l.code}
                    {l.billPrefix && <span className="block text-ink/60">Bills {l.billPrefix}-00001</span>}
                  </span>
                ),
              },
              { id: 'type', header: 'Type', cell: (l) => typeLabels[l.type] },
              {
                id: 'contact',
                header: 'Contact',
                cell: (l) => (
                  <span className="text-ink/80">
                    {l.address && <span className="block">{l.address}</span>}
                    {l.phone && <span className="block text-ink/60">{l.phone}</span>}
                  </span>
                ),
              },
              { id: 'status', header: 'Status', cell: (l) => <Badge tone={l.active ? 'success' : 'neutral'}>{l.active ? 'Active' : 'Inactive'}</Badge> },
            ]}
            card={{
              primary: (l) => l.name,
              secondary: (l) =>
                [l.code, typeLabels[l.type], l.code === 'MAIN' ? 'Receives all stock' : l.type === 'ONLINE' ? 'Stock the website sells' : null, l.address, l.phone]
                  .filter(Boolean)
                  .join(' · '),
              trailing: (l) => <Badge tone={l.active ? 'success' : 'neutral'}>{l.active ? 'Active' : 'Inactive'}</Badge>,
            }}
            rowActionsLabel="Actions"
            rowActions={(l) => (
              <div className="flex items-center justify-end gap-1">
                {l.type !== 'ONLINE' && (
                  <Button variant="plain" onClick={() => setEditing({ location: l })}>
                    Edit<span className="sr-only"> {l.name}</span>
                  </Button>
                )}
                {canDelete && l.type !== 'ONLINE' && l.code !== 'MAIN' && <DeleteButton name={l.name} onClick={() => setDeleting({ id: l.id, name: l.name })} />}
              </div>
            )}
          />
        )}
      </Card>
      <Dialog
        open={editing !== null}
        title={editing?.location ? `Edit ${editing.location.name}` : 'Add location'}
        onClose={() => setEditing(null)}
        dismissible={false}
      >
        {editing && <LocationForm location={editing.location} onDone={() => setEditing(null)} />}
      </Dialog>
      <LocationDeleteDialog
        location={deleting}
        onClose={() => setDeleting(null)}
        onDone={() => void queryClient.invalidateQueries({ queryKey: locationsQueryKey })}
      />
    </Page>
  )
}

function LocationForm({ location, onDone }: { location: Location | null; onDone: () => void }) {
  const queryClient = useQueryClient()
  const formId = useId()
  const isMain = location?.code === 'MAIN'
  const [form, setForm] = useState<LocationInput>({
    name: location?.name ?? '',
    code: location?.code ?? '',
    type: location?.type ?? 'STORE',
    address: location?.address ?? '',
    phone: location?.phone ?? '',
    slug: location?.slug ?? '',
    billPrefix: location?.billPrefix ?? '',
    active: location?.active ?? true,
  })
  const save = useMutation({
    mutationFn: (input: LocationInput) => (location ? updateLocation(location.id, input) : createLocation(input)),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: locationsQueryKey })
      onDone()
    },
  })
  const set = <K extends keyof LocationInput>(key: K, value: LocationInput[K]) => setForm((f) => ({ ...f, [key]: value }))

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    save.mutate(form)
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3 text-sm">
      <div>
        <label htmlFor={`${formId}-name`} className="mb-1 block font-medium">Name</label>
        <input id={`${formId}-name`} required maxLength={80} value={form.name} onChange={(e) => set('name', e.target.value)} className={`${fieldClass} w-full`} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor={`${formId}-code`} className="mb-1 block font-medium">Code</label>
          <input
            id={`${formId}-code`}
            required
            pattern="[A-Za-z0-9\-]{2,20}"
            title="2-20 letters, digits or dashes"
            readOnly={isMain}
            aria-describedby={isMain ? `${formId}-code-help` : undefined}
            value={form.code}
            onChange={(e) => set('code', e.target.value.toUpperCase())}
            className={`${fieldClass} w-full font-mono read-only:bg-mist`}
          />
          {isMain && <p id={`${formId}-code-help`} className="mt-1 text-xs text-ink/60">All stock is received at MAIN. Its code is fixed.</p>}
        </div>
        <div>
          <label htmlFor={`${formId}-type`} className="mb-1 block font-medium">Type</label>
          <select id={`${formId}-type`} value={form.type} onChange={(e) => set('type', e.target.value as LocationType)} className={`${fieldClass} w-full`}>
            <option value="STORE">Store</option>
            <option value="WAREHOUSE">Warehouse</option>
          </select>
        </div>
      </div>
      <div>
        <label htmlFor={`${formId}-address`} className="mb-1 block font-medium">Address <span className="font-normal text-ink/60">(optional)</span></label>
        <input id={`${formId}-address`} maxLength={300} value={form.address ?? ''} onChange={(e) => set('address', e.target.value)} className={`${fieldClass} w-full`} />
      </div>
      <div>
        <label htmlFor={`${formId}-phone`} className="mb-1 block font-medium">Phone <span className="font-normal text-ink/60">(optional)</span></label>
        <input id={`${formId}-phone`} type="tel" maxLength={20} value={form.phone ?? ''} onChange={(e) => set('phone', e.target.value)} className={`${fieldClass} w-full`} />
      </div>
      {form.type === 'STORE' && (
        <div>
          <label htmlFor={`${formId}-slug`} className="mb-1 block font-medium">Shop page address <span className="font-normal text-ink/60">(optional)</span></label>
          <input
            id={`${formId}-slug`}
            maxLength={80}
            pattern="[a-z0-9]+(-[a-z0-9]+)*"
            title="Lowercase letters, digits and single dashes"
            aria-describedby={`${formId}-slug-help`}
            value={form.slug ?? ''}
            onChange={(e) => set('slug', e.target.value.toLowerCase())}
            className={`${fieldClass} w-full font-mono`}
          />
          <p id={`${formId}-slug-help`} className="mt-1 text-xs text-ink/60">
            www.boonbaby.in/stores/{form.slug || '…'}. Leave empty to make one from the name and town. Changing it breaks links already shared.
          </p>
        </div>
      )}
      {form.type === 'STORE' && (
        <div>
          <label htmlFor={`${formId}-bill-prefix`} className="mb-1 block font-medium">Bill number prefix</label>
          <input
            id={`${formId}-bill-prefix`}
            maxLength={11}
            pattern="[A-Z]{2,8}[0-9]{0,3}"
            title="2-8 capital letters, then up to 3 digits, e.g. POSB1"
            aria-describedby={`${formId}-bill-prefix-help`}
            value={form.billPrefix ?? ''}
            onChange={(e) => set('billPrefix', e.target.value.toUpperCase())}
            className={`${fieldClass} w-full font-mono`}
          />
          <p id={`${formId}-bill-prefix-help`} className="mt-1 text-xs text-ink/60">
            Bills here are numbered {form.billPrefix || '…'}-00001, {form.billPrefix || '…'}-00002 and so on. The till refuses sales until this is set.
            Each shop needs its own prefix; POS, POSR, BB and BBW… are kept for other numbers.
          </p>
        </div>
      )}
      {!isMain && (
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={form.active} onChange={(e) => set('active', e.target.checked)} />
          Active
        </label>
      )}
      {save.isError && <Banner title="Location not saved">{errorMessage(save.error)}</Banner>}
      <div className="flex justify-end gap-2">
        <Button onClick={onDone}>Cancel</Button>
        <Button type="submit" variant="primary" loading={save.isPending} loadingLabel="Saving…">Save</Button>
      </div>
    </form>
  )
}
