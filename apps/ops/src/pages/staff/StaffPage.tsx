import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { errorMessage, fieldClass } from '../../components/shared.tsx'
import { Badge, Banner, Button, Card, EmptyState, ErrorState, LoadingState, Page } from '@boon/ui'
import { fetchMe, meQueryKey, type StaffRole } from '../../lib/api.ts'
import { signOutStaff } from '../../lib/credentials.ts'
import {
  createStaff,
  fetchLocations,
  fetchStaff,
  locationsQueryKey,
  resetStaffPassword,
  roleLabel,
  STAFF_ROLES,
  staffQueryKey,
  updateStaff,
  type Staff,
} from '../../lib/ops.ts'

const dateTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })
const APP_LABELS: Record<string, string> = { shop: 'Shop', admin: 'Admin', store: 'Store', pos: 'POS', ops: 'Ops' }
const appLabel = (app: string | null) => (app ? (APP_LABELS[app] ?? 'Other') : '')

export function StaffPage() {
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe }).data
  const staff = useQuery({ queryKey: staffQueryKey, queryFn: fetchStaff })
  const [editing, setEditing] = useState<number | 'new' | null>(null)

  // Layout only renders this page for a signed-in DEVELOPER or OWNER.
  if (!me) return <LoadingState />
  const isDeveloper = me.role === 'DEVELOPER'

  const selected = typeof editing === 'number' ? staff.data?.find((s) => s.id === editing) : undefined

  return (
    <Page
      title="Staff & roles"
      subtitle="Who can sign in, what they can do and which shops they work at."
      primaryAction={<Button variant="primary" onClick={() => setEditing('new')}>Add staff</Button>}
    >
      {editing !== null && (editing === 'new' || selected) && (
        <StaffForm key={editing} staff={selected} isSelf={selected?.id === me.id} isDeveloper={isDeveloper} onDone={() => setEditing(null)} />
      )}
      <Card flush>
        {staff.isPending ? (
          <LoadingState />
        ) : staff.isError ? (
          <ErrorState onRetry={() => staff.refetch()} />
        ) : staff.data.length === 0 ? (
          <EmptyState heading="No staff yet" />
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line text-ink/60">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">Name</th>
                <th scope="col" className="px-4 py-2 font-medium">Login ID</th>
                <th scope="col" className="px-4 py-2 font-medium">Role</th>
                <th scope="col" className="px-4 py-2 font-medium">Shops</th>
                <th scope="col" className="px-4 py-2 font-medium">Status</th>
                <th scope="col" className="px-4 py-2 font-medium">Last login</th>
                <th scope="col" className="px-4 py-2 font-medium">Last seen</th>
                <th scope="col" className="px-4 py-2"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {staff.data.map((s) => (
                <tr key={s.id} className="border-b border-ink/5 last:border-0">
                  <td className="px-4 py-2 font-medium">{s.name}{s.id === me.id && <span className="text-ink/60"> (you)</span>}</td>
                  <td className="px-4 py-2">{s.username}</td>
                  <td className="px-4 py-2">{roleLabel(s.role)}</td>
                  <td className="px-4 py-2">{s.locations.map((l) => l.name).join(', ') || <span className="text-ink/50">None</span>}</td>
                  <td className="px-4 py-2">
                    {s.active ? <Badge tone="success">Active</Badge> : <Badge tone="critical">Inactive</Badge>}
                  </td>
                  <td className="px-4 py-2 whitespace-nowrap">
                    {s.lastLoginAt ? (
                      <>{dateTime.format(new Date(s.lastLoginAt))}<span className="block text-xs text-ink/60">{appLabel(s.lastLoginApp)}</span></>
                    ) : (
                      <span className="text-ink/50">Never</span>
                    )}
                  </td>
                  <td className="px-4 py-2 whitespace-nowrap">
                    {s.lastSeenAt ? dateTime.format(new Date(s.lastSeenAt)) : <span className="text-ink/50">Never</span>}
                  </td>
                  <td className="px-4 py-2 text-right">
                    {(isDeveloper || s.role !== 'DEVELOPER') && (
                      <Button variant="plain" onClick={() => setEditing(s.id)} aria-label={`Edit ${s.name}`}>Edit</Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </Page>
  )
}

function StaffForm({ staff, isSelf, isDeveloper, onDone }: { staff?: Staff; isSelf: boolean; isDeveloper: boolean; onDone: () => void }) {
  const queryClient = useQueryClient()
  const locations = useQuery({ queryKey: locationsQueryKey, queryFn: fetchLocations, staleTime: 60_000 })
  const [name, setName] = useState(staff?.name ?? '')
  const [username, setUsername] = useState(staff?.username ?? '')
  const [email, setEmail] = useState(staff?.email ?? '')
  const [role, setRole] = useState<StaffRole>(staff?.role ?? 'STAFF')
  const [active, setActive] = useState(staff?.active ?? true)
  const [locationIds, setLocationIds] = useState<number[]>(staff?.locations.map((l) => l.id) ?? [])
  const [password, setPassword] = useState('')
  const [notice, setNotice] = useState('')

  const save = useMutation({
    mutationFn: () => {
      // Shop assignments only apply to STAFF; other roles work across every location.
      const input = { name, username, email, role, active, locationIds: role === 'STAFF' ? locationIds : [] }
      return staff ? updateStaff(staff.id, input) : createStaff({ ...input, password })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: staffQueryKey })
      onDone()
    },
  })
  const reset = useMutation({
    mutationFn: () => resetStaffPassword(staff!.id, password),
    onSuccess: () => {
      setPassword('')
      setNotice('Password changed. Their other sessions have been signed out.')
    },
  })

  const signOut = useMutation({
    mutationFn: () => signOutStaff(staff!.id),
    onSuccess: () => setNotice(isSelf ? 'Your other sessions have been signed out.' : `${staff!.name} has been signed out everywhere.`),
  })

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    save.mutate()
  }
  const toggleLocation = (id: number) =>
    setLocationIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]))

  return (
    <Card title={staff ? `Edit ${staff.name}` : 'Add staff'}>
      <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2">
        {save.isError && <div className="sm:col-span-2"><Banner>{errorMessage(save.error)}</Banner></div>}
        <label className="grid gap-1 text-sm font-medium">
          Name
          <input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} className={fieldClass} />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Login ID
          <input
            required
            pattern="[A-Za-z0-9._@\-]{3,64}"
            title="3-64 letters, digits or . _ - @"
            autoCapitalize="none"
            spellCheck={false}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            className={fieldClass}
          />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Email (optional)
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={fieldClass} />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Role
          <select value={role} onChange={(e) => setRole(e.target.value as StaffRole)} disabled={isSelf} className={fieldClass}>
            {STAFF_ROLES.filter((r) => isDeveloper || r.value !== 'DEVELOPER').map((r) => (
              <option key={r.value} value={r.value}>{r.label}</option>
            ))}
          </select>
          <span className="font-normal text-ink/60">
            {isSelf ? 'You cannot change your own role.' : STAFF_ROLES.find((r) => r.value === role)?.hint}
          </span>
        </label>
        {role === 'STAFF' && (
          <fieldset className="sm:col-span-2">
            <legend className="text-sm font-medium">Shops</legend>
            <p className="text-sm text-ink/60">The shops they can sell at and see stock for. Leave all unticked to allow any shop.</p>
            {locations.isPending ? (
              <LoadingState label="Loading shops…" />
            ) : locations.isError ? (
              <ErrorState message="Could not load shops." onRetry={() => locations.refetch()} />
            ) : (
              <div className="mt-1 flex flex-wrap gap-x-5 gap-y-2">
                {locations.data.filter((l) => l.type === 'STORE').map((l) => (
                  <label key={l.id} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={locationIds.includes(l.id)} onChange={() => toggleLocation(l.id)} />
                    {l.name}
                  </label>
                ))}
              </div>
            )}
          </fieldset>
        )}
        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={active} disabled={isSelf} onChange={(e) => setActive(e.target.checked)} />
          Active (can sign in)
        </label>
        {!staff && (
          <label className="grid gap-1 text-sm font-medium sm:col-span-2">
            Password
            <input
              type="password"
              required
              minLength={6}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={fieldClass}
            />
          </label>
        )}
        <div className="flex gap-2 sm:col-span-2">
          <Button type="submit" variant="primary" loading={save.isPending}>{staff ? 'Save changes' : 'Add staff'}</Button>
          <Button onClick={onDone}>Cancel</Button>
        </div>
      </form>
      {staff && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            setNotice('')
            reset.mutate()
          }}
          className="mt-6 border-t border-line pt-4"
        >
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <Button
              onClick={() => {
                setNotice('')
                signOut.mutate()
              }}
              loading={signOut.isPending}
            >
              Sign out everywhere
            </Button>
            <span className="text-sm text-ink/60">Ends every session on every app{isSelf ? ' except this one' : ''}.</span>
          </div>
          {signOut.isError && <Banner>{errorMessage(signOut.error)}</Banner>}
          <h3 className="text-sm font-semibold">Reset password</h3>
          {reset.isError && <Banner>{errorMessage(reset.error)}</Banner>}
          {notice && <Banner tone="success">{notice}</Banner>}
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <label className="grid gap-1 text-sm font-medium">
              New password
              <input
                type="password"
                required
                minLength={6}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={fieldClass}
              />
            </label>
            <Button type="submit" loading={reset.isPending}>Set password</Button>
          </div>
        </form>
      )}
    </Card>
  )
}
