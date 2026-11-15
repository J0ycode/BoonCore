import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router'
import { errorMessage, fieldClass } from '../../components/shared.tsx'
import { Badge, Banner, Button, Card, DeleteButton, DeleteDialog, EmptyState, ErrorState, LoadingState, Page, PageLayout } from '@boon/ui'
import { CustomerDeleteDialog } from '../../components/CustomerDeleteDialog.tsx'
import { deleteCustomerNote, WALK_IN_PHONE } from '../../lib/deletes.ts'
import { formatDateTime, formatPaise } from '../../lib/format.ts'
import { signOutCustomer, updateCustomer } from '../../lib/credentials.ts'
import { addCustomerNote, channelLabel, fetchCustomer, setCustomerTags, type CustomerDetail, type CustomerRow } from '../../lib/ops.ts'

export function CustomerDetailPage() {
  const id = Number(useParams().id)
  const detail = useQuery({ queryKey: ['ops', 'customer', id], queryFn: () => fetchCustomer(id), enabled: id > 0 })
  const [deleteOpen, setDeleteOpen] = useState(false)
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  if (detail.isPending) return <Page title="Customer" backTo="/customers"><LoadingState /></Page>
  if (detail.isError) {
    return (
      <Page title="Customer" backTo="/customers">
        <Card><ErrorState message={errorMessage(detail.error)} onRetry={() => detail.refetch()} /></Card>
      </Page>
    )
  }
  const { customer, addresses, orders, channelTotals } = detail.data

  return (
    <Page
      title={customer.name}
      subtitle={`Customer since ${formatDateTime(customer.createdAt)}`}
      backTo="/customers"
      backLabel="Back to customers"
      secondaryActions={customer.phone !== WALK_IN_PHONE && <DeleteButton size="md" name={`customer ${customer.name}`} onClick={() => setDeleteOpen(true)} />}
    >
      <CustomerDeleteDialog
        customer={deleteOpen ? { id, name: customer.name, phone: customer.phone } : null}
        onClose={() => setDeleteOpen(false)}
        onDeleted={() => {
          // Leave first so the invalidation does not refetch a customer that may no longer exist.
          navigate('/customers', { replace: true })
          void queryClient.invalidateQueries({ queryKey: ['ops', 'customers'] })
          queryClient.removeQueries({ queryKey: ['ops', 'customer', id] })
        }}
      />
      <PageLayout
        main={
          <>
            <Card title="Summary">
              <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
                <Stat label="Lifetime value" value={formatPaise(customer.lifetimeValue)} />
                <Stat label="Orders" value={String(customer.orderCount)} />
                <Stat label="Last order" value={customer.lastOrderAt ? formatDateTime(customer.lastOrderAt) : '—'} />
                {channelTotals.map((c) => (
                  <Stat key={c.channel} label={channelLabel(c.channel)} value={`${formatPaise(c.revenue)} · ${c.orders} orders`} />
                ))}
              </dl>
            </Card>
            <Card title="Orders" flush>
              {orders.length === 0 ? (
                <EmptyState heading="No orders yet" />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-line text-ink/60">
                      <tr>
                        <th scope="col" className="px-4 py-2 font-medium">Order</th>
                        <th scope="col" className="px-4 py-2 font-medium">Date</th>
                        <th scope="col" className="px-4 py-2 font-medium">Channel</th>
                        <th scope="col" className="px-4 py-2 font-medium">Status</th>
                        <th scope="col" className="px-4 py-2 text-right font-medium">Items</th>
                        <th scope="col" className="px-4 py-2 text-right font-medium">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {orders.map((o) => (
                        <tr key={o.id} className="border-b border-ink/5 last:border-0">
                          <td className="px-4 py-2 font-medium">{o.orderNo}</td>
                          <td className="px-4 py-2">{formatDateTime(o.createdAt)}</td>
                          <td className="px-4 py-2">{channelLabel(o.channel)}</td>
                          <td className="px-4 py-2"><Badge>{o.status.replace(/_/g, ' ').toLowerCase()}</Badge></td>
                          <td className="px-4 py-2 text-right">{o.itemCount}</td>
                          <td className="px-4 py-2 text-right">{formatPaise(o.total)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
            <Notes id={id} notes={detail.data.notes} />
          </>
        }
        aside={
          <>
            <Account key={`${customer.name}|${customer.phone}|${customer.email}`} id={id} customer={customer} />
            <Tags key={customer.tags.join(',')} id={id} tags={customer.tags} />
            <Card title="Addresses">
              {addresses.length === 0 ? (
                <p className="text-sm text-ink/60">No saved addresses.</p>
              ) : (
                <ul className="space-y-3 text-sm">
                  {addresses.map((a) => (
                    <li key={a.id}>
                      <p className="font-medium">{a.name}{a.isDefault && <span className="text-ink/60"> (default)</span>}</p>
                      <p>{[a.line1, a.line2, a.landmark].filter(Boolean).join(', ')}</p>
                      <p>{a.city}, {a.state} {a.pincode}</p>
                      <p className="text-ink/60">{a.phone}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </>
        }
      />
    </Page>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-ink/60">{label}</dt>
      <dd className="font-semibold">{value}</dd>
    </div>
  )
}

function Notes({ id, notes }: { id: number; notes: CustomerDetail['notes'] }) {
  const queryClient = useQueryClient()
  const [text, setText] = useState('')
  const [removing, setRemoving] = useState<CustomerDetail['notes'][number] | null>(null)
  const add = useMutation({
    mutationFn: () => addCustomerNote(id, text.trim()),
    onSuccess: () => {
      setText('')
      queryClient.invalidateQueries({ queryKey: ['ops', 'customer', id] })
    },
  })
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (text.trim()) add.mutate()
  }
  return (
    <Card title="Notes">
      <form onSubmit={onSubmit} className="space-y-2">
        {add.isError && <Banner>{errorMessage(add.error)}</Banner>}
        <label htmlFor="note" className="sr-only">New note</label>
        <textarea
          id="note"
          rows={3}
          maxLength={2000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Add a note for the team"
          className={`${fieldClass} w-full`}
        />
        <Button type="submit" variant="primary" loading={add.isPending} disabled={!text.trim()}>Add note</Button>
      </form>
      {notes.length === 0 ? (
        <p className="mt-4 text-sm text-ink/60">No notes yet.</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {notes.map((n) => (
            <li key={n.id} className="flex items-start gap-2 border-l-2 border-line pl-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="whitespace-pre-wrap">{n.text}</p>
                <p className="mt-1 text-xs text-ink/60">{n.user?.name ?? 'Former staff'} · {formatDateTime(n.createdAt)}</p>
              </div>
              <DeleteButton name={`note from ${formatDateTime(n.createdAt)}`} onClick={() => setRemoving(n)} />
            </li>
          ))}
        </ul>
      )}
      <DeleteDialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title="Delete note"
        consequences={<p className="whitespace-pre-wrap border-l-2 border-line pl-3">{removing?.text}</p>}
        actionLabel="Delete note"
        onConfirm={async (v) => {
          await deleteCustomerNote(id, removing!.id, v)
          await queryClient.invalidateQueries({ queryKey: ['ops', 'customer', id] })
        }}
      />
    </Card>
  )
}

function Tags({ id, tags }: { id: number; tags: string[] }) {
  const queryClient = useQueryClient()
  const [text, setText] = useState(tags.join(', '))
  const [removing, setRemoving] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: () => setCustomerTags(id, text.split(',').map((t) => t.trim()).filter(Boolean)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['ops', 'customer', id] })
      queryClient.invalidateQueries({ queryKey: ['ops', 'customer-tags'] })
    },
  })
  return (
    <Card title="Tags">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          save.mutate()
        }}
        className="space-y-2"
      >
        {save.isError && <Banner>{errorMessage(save.error)}</Banner>}
        <label htmlFor="tags" className="block text-sm">Comma separated, e.g. vip, twins</label>
        <input id="tags" value={text} onChange={(e) => setText(e.target.value)} className={`${fieldClass} w-full`} />
        <Button type="submit" loading={save.isPending}>Save tags</Button>
      </form>
      {tags.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-2" aria-label="Current tags">
          {tags.map((t) => (
            <li key={t} className="inline-flex items-center gap-1 rounded-full border border-line pl-3 text-sm">
              {t}
              <DeleteButton name={`tag ${t}`} onClick={() => setRemoving(t)} />
            </li>
          ))}
        </ul>
      )}
      <DeleteDialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={`Remove tag ${removing ?? ''}`}
        credentials={false}
        consequences={<p>The tag is taken off this customer. Other customers keep it.</p>}
        actionLabel="Remove tag"
        onConfirm={async () => {
          await setCustomerTags(id, tags.filter((t) => t !== removing))
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: ['ops', 'customer', id] }),
            queryClient.invalidateQueries({ queryKey: ['ops', 'customer-tags'] }),
          ])
        }}
      />
    </Card>
  )
}

/** Contact details, editing (phone changes need the staff member's password) and signing the customer out of the shop. */
function Account({ id, customer }: { id: number; customer: CustomerRow }) {
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(customer.name)
  const [phone, setPhone] = useState(customer.phone.slice(-10))
  const [email, setEmail] = useState(customer.email ?? '')
  const [password, setPassword] = useState('')
  const [notice, setNotice] = useState('')
  const phoneChanged = phone.replace(/\D/g, '').slice(-10) !== customer.phone.slice(-10)

  const save = useMutation({
    mutationFn: () =>
      updateCustomer(id, { name, email, ...(phoneChanged ? { phone, currentPassword: password } : {}) }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['ops', 'customer', id] })
      setNotice('Saved.')
      setEditing(false)
    },
  })
  const signOut = useMutation({
    mutationFn: () => signOutCustomer(id),
    onSuccess: () => setNotice('Signed out of the shop on every device.'),
  })
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    setNotice('')
    save.mutate()
  }

  return (
    <Card title="Contact" actions={!editing && <Button variant="plain" onClick={() => { setNotice(''); setEditing(true) }}>Edit</Button>}>
      {notice && <Banner tone="success">{notice}</Banner>}
      {editing ? (
        <form onSubmit={onSubmit} className="grid gap-3">
          {save.isError && <Banner>{errorMessage(save.error)}</Banner>}
          <label className="grid gap-1 text-sm font-medium">
            Name
            <input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} className={fieldClass} />
          </label>
          <label className="grid gap-1 text-sm font-medium">
            Mobile (+91)
            <input
              required
              inputMode="numeric"
              pattern="[6-9][0-9]{9}"
              title="10-digit Indian mobile number"
              maxLength={10}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className={fieldClass}
            />
            <span className="font-normal text-ink/60">This is their shop login.</span>
          </label>
          <label className="grid gap-1 text-sm font-medium">
            Email (optional)
            <input type="email" maxLength={200} value={email} onChange={(e) => setEmail(e.target.value)} className={fieldClass} />
          </label>
          {phoneChanged && (
            <label className="grid gap-1 text-sm font-medium">
              Your password
              <input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={fieldClass} />
              <span className="font-normal text-ink/60">Required to change a phone number.</span>
            </label>
          )}
          <div className="flex gap-2">
            <Button type="submit" variant="primary" loading={save.isPending}>Save</Button>
            <Button onClick={() => setEditing(false)}>Cancel</Button>
          </div>
        </form>
      ) : (
        <>
          <p className="text-sm">{customer.phone}</p>
          {customer.email && <p className="text-sm">{customer.email}</p>}
        </>
      )}
      <div className="mt-4 border-t border-line pt-3">
        {signOut.isError && <Banner>{errorMessage(signOut.error)}</Banner>}
        <Button onClick={() => { setNotice(''); signOut.mutate() }} loading={signOut.isPending}>Sign out all devices</Button>
      </div>
    </Card>
  )
}
