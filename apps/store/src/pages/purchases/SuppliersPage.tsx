import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Badge, Banner, Button, Card, Dialog, EmptyState, ErrorState, Field, FieldGroup, Input, LoadingState, Page, ResponsiveTable, Textarea } from '@boon/ui'
import { createSupplier, fetchSuppliers, suppliersQueryKey, updateSupplier, type Supplier, type SupplierInput } from '../../lib/purchases.ts'
import { errorMessage, fieldClass } from '../inventory/shared.tsx'

const blank: SupplierInput = { name: '', gstin: null, phone: null, email: null, address: null, notes: null }
const orNull = (s: string) => s.trim() || null

function SupplierDialog({ supplier, onClose }: { supplier: Supplier | 'new'; onClose: () => void }) {
  const queryClient = useQueryClient()
  const [form, setForm] = useState<SupplierInput>(supplier === 'new' ? blank : { name: supplier.name, gstin: supplier.gstin, phone: supplier.phone, email: supplier.email, address: supplier.address, notes: supplier.notes })
  const save = useMutation({
    mutationFn: () => (supplier === 'new' ? createSupplier(form) : updateSupplier(supplier.id, form)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: suppliersQueryKey })
      onClose()
    },
  })
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (form.name.trim().length >= 2) save.mutate()
  }
  const text = (key: keyof SupplierInput) => ({ value: form[key] ?? '', onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: key === 'name' ? e.target.value : orNull(e.target.value) }) })
  return (
    <Dialog open title={supplier === 'new' ? 'New supplier' : `Edit ${supplier.name}`} onClose={onClose} dismissible={false}>
      <form onSubmit={onSubmit} className="grid gap-3">
        <Field label="Name"><Input {...text('name')} maxLength={160} required /></Field>
        <FieldGroup>
          <Field label="GSTIN" help="15 characters, e.g. 32AABCS1234F1Z0">
            <Input value={form.gstin ?? ''} onChange={(e) => setForm({ ...form, gstin: orNull(e.target.value.toUpperCase()) })} maxLength={15} />
          </Field>
          <Field label="Phone"><Input {...text('phone')} inputMode="tel" maxLength={20} /></Field>
          <Field label="Email"><Input {...text('email')} type="email" maxLength={120} /></Field>
          <Field label="Address"><Input {...text('address')} maxLength={300} /></Field>
        </FieldGroup>
        <Field label="Notes"><Textarea {...text('notes')} rows={2} maxLength={1000} /></Field>
        {save.isError && <Banner tone="critical">{errorMessage(save.error)}</Banner>}
        <div className="flex gap-2">
          <Button type="submit" variant="primary" disabled={form.name.trim().length < 2} loading={save.isPending} loadingLabel="Saving…">Save</Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  )
}

export function SuppliersPage() {
  const [q, setQ] = useState('')
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<Supplier | 'new' | null>(null)
  const suppliers = useQuery({ queryKey: [...suppliersQueryKey, search], queryFn: () => fetchSuppliers(search || undefined) })

  return (
    <Page
      title="Suppliers"
      subtitle="Dealers your purchase bills come from. New ones are added from a bill's GSTIN automatically."
      backTo="/purchase-bills"
      backLabel="Purchase bills"
      primaryAction={<Button variant="primary" icon="plus" onClick={() => setEditing('new')}>New supplier</Button>}
    >
      <Card flush>
        <form
          role="search"
          className="flex gap-2 border-b border-line p-4"
          onSubmit={(e) => {
            e.preventDefault()
            setSearch(q.trim())
          }}
        >
          <label htmlFor="supplier-search" className="sr-only">Search suppliers</label>
          <input id="supplier-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, GSTIN or phone" className={`${fieldClass} flex-1`} />
          <Button type="submit">Search</Button>
        </form>
        {suppliers.isPending ? (
          <LoadingState label="Loading suppliers…" />
        ) : suppliers.isError ? (
          <ErrorState onRetry={() => suppliers.refetch()} />
        ) : suppliers.data.length === 0 ? (
          <EmptyState heading={search ? 'No suppliers match' : 'No suppliers yet'} icon="users">
            {search ? 'Try a different search.' : 'Upload a bill or add a supplier.'}
          </EmptyState>
        ) : (
          <ResponsiveTable
            label="Suppliers"
            rows={suppliers.data}
            rowKey={(s) => s.id}
            columns={[
              { id: 'name', header: 'Name', cell: (s) => <span className="font-medium">{s.name}<span className="block text-xs font-normal text-ink/60">{s.address}</span></span> },
              { id: 'gstin', header: 'GSTIN', cell: (s) => <span className="font-mono text-xs">{s.gstin ?? '—'}</span> },
              { id: 'phone', header: 'Phone', cell: (s) => s.phone ?? '—' },
              { id: 'bills', header: 'Bills', numeric: true, cell: (s) => s.bills },
              { id: 'layout', header: 'Layout', cell: (s) => (s.hasTemplate ? <Badge tone="success">Learnt</Badge> : <Badge>Not yet</Badge>) },
            ]}
            card={{
              primary: (s) => s.name,
              secondary: (s) => [s.gstin, s.phone, `${s.bills} bills`, s.address].filter(Boolean).join(' · '),
              trailing: (s) => (s.hasTemplate ? <Badge tone="success">Learnt</Badge> : <Badge>Not yet</Badge>),
            }}
            rowActionsLabel="Edit"
            rowActions={(s) => <Button size="sm" onClick={() => setEditing(s)} aria-label={`Edit ${s.name}`}>Edit</Button>}
          />
        )}
      </Card>
      {editing && <SupplierDialog key={editing === 'new' ? 'new' : editing.id} supplier={editing} onClose={() => setEditing(null)} />}
    </Page>
  )
}
