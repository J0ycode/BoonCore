import { useEffect, useId, useState, type FormEvent } from 'react'
import { useLocation } from 'react-router'
import { Avatar } from '../components/Avatar.tsx'
import { LoginForm, MOBILE_RE } from '../components/LoginForm.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { MyOrders } from './OrderPage.tsx'
import { errorMessage, type Address } from '../lib/api.ts'
import { stateForPincode } from '../lib/pincode.ts'
import { useAddresses, useLogout, useMe, type AddressInput } from '../lib/shop.ts'

const STATES = [
  'Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chandigarh', 'Chhattisgarh',
  'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir',
  'Jharkhand', 'Karnataka', 'Kerala', 'Ladakh', 'Lakshadweep', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya',
  'Mizoram', 'Nagaland', 'Odisha', 'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura',
  'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
]
const PINCODE_RE = /^[1-9]\d{5}$/
const MAX_ADDRESSES = 20
const field = 'field mt-1'
type TextKey = 'name' | 'phone' | 'line1' | 'line2' | 'landmark' | 'city' | 'state' | 'pincode'
type FormState = Record<TextKey, string> & { isDefault: boolean }

const toForm = (a?: Address): FormState => ({
  name: a?.name ?? '',
  phone: a ? a.phone.replace(/^\+91/, '') : '',
  line1: a?.line1 ?? '',
  line2: a?.line2 ?? '',
  landmark: a?.landmark ?? '',
  city: a?.city ?? '',
  state: a?.state ?? '',
  pincode: a?.pincode ?? '',
  isDefault: a?.isDefault ?? false,
})

function validate(f: FormState): string | null {
  if (!f.name.trim()) return 'Enter the recipient name.'
  if (!MOBILE_RE.test(f.phone)) return 'Enter a valid 10-digit mobile number starting with 6-9.'
  if (!f.line1.trim()) return 'Enter the address.'
  if (!f.city.trim()) return 'Enter the city.'
  if (!STATES.includes(f.state)) return 'Choose a state.'
  if (!PINCODE_RE.test(f.pincode)) return 'Enter a valid 6-digit pincode.'
  return null
}

const digits = (max: number) => (v: string) => v.replace(/\D/g, '').slice(0, max)

export function AddressForm({ address, onDone }: { address?: Address; onDone: (saved?: Address) => void }) {
  const id = useId()
  const { save } = useAddresses(true)
  const [f, setF] = useState(() => toForm(address))
  const [error, setError] = useState<string | null>(null)

  const change = (k: TextKey, value: string) => {
    const next = { ...f, [k]: value }
    // A complete PIN suggests its state (offline table); the customer can still pick another.
    const suggested = k === 'pincode' ? stateForPincode(value) : null
    if (suggested && STATES.includes(suggested)) next.state = suggested
    setF(next)
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const invalid = validate(f)
    setError(invalid)
    if (invalid) return
    const input: AddressInput = {
      ...f,
      name: f.name.trim(),
      phone: `+91${f.phone}`,
      line2: f.line2.trim() || null,
      landmark: f.landmark.trim() || null,
    }
    save.mutate({ id: address?.id, input }, { onSuccess: (res) => onDone(res?.address), onError: (err) => setError(errorMessage(err)) })
  }

  const text = (
    k: TextKey,
    label: string,
    opts: { autoComplete?: string; required?: boolean; maxLength?: number; inputMode?: 'numeric'; clean?: (v: string) => string } = {},
  ) => (
    <div>
      <label htmlFor={`${id}-${k}`} className="text-sm font-medium">{label}</label>
      <input
        id={`${id}-${k}`}
        className={field}
        value={f[k]}
        onChange={(e) => change(k, opts.clean ? opts.clean(e.target.value) : e.target.value)}
        maxLength={opts.maxLength ?? 120}
        autoComplete={opts.autoComplete}
        required={opts.required}
        inputMode={opts.inputMode}
      />
    </div>
  )

  return (
    <form
      onSubmit={submit}
      noValidate
      aria-label={address ? 'Edit address' : 'New address'}
      className="mt-4 grid gap-3 rounded-card border border-line p-5 sm:grid-cols-2"
    >
      {text('name', 'Full name', { autoComplete: 'name', required: true, maxLength: 80 })}
      {text('phone', 'Mobile number (10 digits)', { autoComplete: 'tel-national', required: true, inputMode: 'numeric', clean: digits(10) })}
      <div className="sm:col-span-2">{text('line1', 'House / flat, street', { autoComplete: 'address-line1', required: true })}</div>
      {text('line2', 'Area (optional)', { autoComplete: 'address-line2' })}
      {text('landmark', 'Landmark (optional)')}
      {text('pincode', 'Pincode', { autoComplete: 'postal-code', required: true, inputMode: 'numeric', clean: digits(6) })}
      {text('city', 'City', { autoComplete: 'address-level2', required: true, maxLength: 60 })}
      <div>
        <label htmlFor={`${id}-state`} className="text-sm font-medium">State</label>
        <select id={`${id}-state`} className={field} value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })} required>
          <option value="">Select state</option>
          {STATES.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
      </div>
      {/* The API rejects un-defaulting the current default; pick another address as default instead. */}
      {!address?.isDefault && (
        <label className="flex items-center gap-2 self-end text-sm">
          <input
            type="checkbox"
            checked={f.isDefault}
            onChange={(e) => setF({ ...f, isDefault: e.target.checked })}
            className="size-4 accent-night"
          />
          Make this my default address
        </label>
      )}
      <p role="alert" className="text-sm text-berry-700 sm:col-span-2">{error}</p>
      <div className="flex gap-3 sm:col-span-2">
        <button type="submit" disabled={save.isPending} className="btn-primary">
          {save.isPending ? 'Saving…' : 'Save address'}
        </button>
        <button type="button" onClick={() => onDone()} className="btn-secondary">Cancel</button>
      </div>
    </form>
  )
}

function Addresses() {
  const { list, remove } = useAddresses(true)
  const [editing, setEditing] = useState<number | 'new' | null>(null)
  const [error, setError] = useState<string | null>(null)

  const del = (a: Address) => {
    if (!window.confirm(`Delete the address for ${a.name}?`)) return
    setError(null)
    remove.mutate(a.id, { onError: (err) => setError(errorMessage(err)) })
  }

  return (
    <section aria-labelledby="addr-title" className="mt-10">
      <div className="flex items-center justify-between">
        <h2 id="addr-title" className="type-h2 text-xl sm:text-2xl">Saved addresses</h2>
        {editing === null && list.isSuccess && list.data.length < MAX_ADDRESSES && (
          <button type="button" onClick={() => setEditing('new')} className="btn-secondary">Add address</button>
        )}
      </div>
      <p role="alert" className="mt-2 text-sm text-berry-700 empty:hidden">{error}</p>
      {editing === 'new' && <AddressForm onDone={() => setEditing(null)} />}
      {list.isPending ? (
        <p aria-busy className="mt-4 text-muted">Loading addresses…</p>
      ) : list.isError ? (
        <p className="mt-4 text-muted">Could not load addresses. Please try again.</p>
      ) : list.data.length === 0 ? (
        editing !== 'new' && <p className="mt-4 text-muted">No saved addresses yet.</p>
      ) : (
        <ul className="mt-4 grid gap-4 sm:grid-cols-2">
          {list.data.map((a) =>
            editing === a.id ? (
              <li key={a.id} className="sm:col-span-2">
                <AddressForm address={a} onDone={() => setEditing(null)} />
              </li>
            ) : (
              <li key={a.id} className="card flex flex-col p-5 text-sm">
                <p className="font-semibold">
                  {a.name}
                  {a.isDefault && <span className="ml-2 rounded-pill bg-leaf-50 px-2.5 py-0.5 text-xs font-medium text-leaf-700">Default</span>}
                </p>
                <p className="mt-1 text-muted">
                  {[a.line1, a.line2, a.landmark, a.city, `${a.state} ${a.pincode}`].filter(Boolean).join(', ')}
                </p>
                <p className="mt-1 text-muted">{a.phone}</p>
                <div className="mt-auto flex gap-4 pt-3">
                  <button type="button" onClick={() => setEditing(a.id)} className="min-h-11 font-medium underline underline-offset-4">
                    Edit<span className="sr-only"> address for {a.name}</span>
                  </button>
                  <button type="button" onClick={() => del(a)} disabled={remove.isPending} className="min-h-11 font-medium text-berry-700 underline underline-offset-4">
                    Delete<span className="sr-only"> address for {a.name}</span>
                  </button>
                </div>
              </li>
            ),
          )}
        </ul>
      )}
    </section>
  )
}

export function AccountPage() {
  const me = useMe()
  const logout = useLogout()
  const { hash } = useLocation()
  const signedIn = Boolean(me.data)

  useEffect(() => {
    // "My orders" links to /account#orders; jump there once the signed-in page has rendered.
    if (signedIn && hash) document.getElementById(hash.slice(1))?.scrollIntoView()
  }, [signedIn, hash])

  if (me.isPending) return <p aria-busy className="container-page py-20 text-center text-muted">Loading…</p>
  if (me.isError) return <p className="container-page py-20 text-center text-muted">Could not load your account. Please refresh the page to try again.</p>
  if (!me.data) {
    return (
      <div className="container-page py-14">
        <LoginForm />
      </div>
    )
  }

  const c = me.data
  return (
    <>
      <PageHeader
        narrow
        eyebrow="My account"
        title={
          <span className="flex items-center gap-4">
            <Avatar customer={c} size="lg" />
            <span className="min-w-0 break-words">Hi, {c.name}</span>
          </span>
        }
        subtitle={[c.phone, c.email].filter(Boolean).join(' · ')}
        actions={
          <button type="button" onClick={() => logout.mutate()} disabled={logout.isPending} className="btn-secondary">
            {logout.isPending ? 'Logging out…' : 'Log out'}
          </button>
        }
      />
      <div className="container-page pb-10 pt-2">
        <div className="mx-auto max-w-3xl">
        {logout.isError && <p role="alert" className="alert-error mt-6">Could not log out. Please try again.</p>}
        <MyOrders />
        <Addresses />
        </div>
      </div>
    </>
  )
}
