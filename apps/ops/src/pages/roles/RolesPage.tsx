import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { errorMessage } from '../../components/shared.tsx'
import { Badge, Banner, Button, Card, Checkbox, Dialog, EmptyState, ErrorState, Field, FieldGroup, Input, LoadingState, Page, Select, type BadgeTone } from '@boon/ui'
import { ApiError, fetchMe, meQueryKey, type StaffRole } from '../../lib/api.ts'
import { signOutStaff } from '../../lib/credentials.ts'
import { createStaff, fetchLocations, fetchStaff, locationsQueryKey, roleLabel, STAFF_ROLES, staffQueryKey, updateStaff, type Staff } from '../../lib/ops.ts'
import { diffRoleForm, emptyRoleForm, generatePassword, hasPinRole, roleFormFrom, type RoleFormValues } from '../../lib/roles.ts'

const dateTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })
const APP_LABELS: Record<string, string> = { shop: 'Shop', admin: 'Admin', store: 'Store', pos: 'POS', ops: 'Ops' }
const appLabel = (app: string | null) => (app ? (APP_LABELS[app] ?? 'Other') : '')
const ROLE_TONES: Record<StaffRole, BadgeTone> = { DEVELOPER: 'new', OWNER: 'info', STORE_STAFF: 'attention', STAFF: 'neutral' }

export function RolesPage() {
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe }).data
  const staff = useQuery({ queryKey: staffQueryKey, queryFn: fetchStaff })
  const [editing, setEditing] = useState<number | 'new' | null>(null)
  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState<StaffRole | ''>('')

  // The route guard only renders this page for a signed-in DEVELOPER.
  if (!me) return <LoadingState />

  const selected = typeof editing === 'number' ? staff.data?.find((s) => s.id === editing) : undefined
  const q = search.trim().toLowerCase()
  const rows = (staff.data ?? []).filter(
    (s) =>
      (!roleFilter || s.role === roleFilter) &&
      (!q || s.name.toLowerCase().includes(q) || s.username.includes(q) || (s.email ?? '').includes(q)),
  )

  return (
    <Page
      title="Roles"
      subtitle="Every account's login ID, password, role and shops: developers, owners and staff."
      primaryAction={<Button variant="primary" onClick={() => setEditing('new')}>New user</Button>}
    >
      <Dialog open={editing !== null} title={selected ? `Edit ${selected.name}` : 'New user'} onClose={() => setEditing(null)} size="lg">
        {editing !== null && (editing === 'new' || selected) && (
          <RoleForm key={editing} staff={selected} isSelf={selected?.id === me.id} onDone={() => setEditing(null)} />
        )}
      </Dialog>
      <div className="mb-4 flex flex-wrap gap-3">
        <Field label="Search" className="min-w-56 flex-1">
          <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, login ID or email" />
        </Field>
        <Field label="Role">
          <Select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value as StaffRole | '')}>
            <option value="">All roles</option>
            {STAFF_ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </Select>
        </Field>
      </div>
      <Card flush>
        {staff.isPending ? (
          <LoadingState />
        ) : staff.isError ? (
          <ErrorState onRetry={() => staff.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState heading={staff.data.length === 0 ? 'No users yet' : 'No users match'} />
        ) : (
          <div className="overflow-x-auto">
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
                {rows.map((s) => (
                  <tr key={s.id} className="border-b border-ink/5 last:border-0">
                    <td className="px-4 py-2 font-medium">{s.name}{s.id === me.id && <span className="text-ink/60"> (you)</span>}</td>
                    <td className="px-4 py-2">{s.username}</td>
                    <td className="px-4 py-2"><Badge tone={ROLE_TONES[s.role]}>{roleLabel(s.role)}</Badge></td>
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
                      <Button variant="plain" onClick={() => setEditing(s.id)} aria-label={`Edit ${s.name}`}>Edit</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </Page>
  )
}

function RoleForm({ staff, isSelf, onDone }: { staff?: Staff; isSelf: boolean; onDone: () => void }) {
  const queryClient = useQueryClient()
  const locations = useQuery({ queryKey: locationsQueryKey, queryFn: fetchLocations, staleTime: 60_000 })
  const [values, setValues] = useState<RoleFormValues>(() => (staff ? roleFormFrom(staff) : emptyRoleForm()))
  const [currentPassword, setCurrentPassword] = useState('')
  const [generated, setGenerated] = useState('')
  const [copied, setCopied] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [notice, setNotice] = useState('')

  const result = diffRoleForm(staff, values)
  const problems = submitted ? result.problems : {}
  const set = <K extends keyof RoleFormValues>(key: K, value: RoleFormValues[K]) => setValues((v) => ({ ...v, [key]: value }))

  const save = useMutation({
    mutationFn: () => {
      const confirm = result.sensitive ? { currentPassword } : {}
      return staff ? updateStaff(staff.id, { ...result.changes, ...confirm }) : createStaff({ ...result.changes, currentPassword })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: staffQueryKey })
      if (isSelf) queryClient.invalidateQueries({ queryKey: meQueryKey })
      onDone()
    },
  })
  const signOut = useMutation({
    mutationFn: () => signOutStaff(staff!.id),
    onSuccess: () => setNotice(isSelf ? 'Your other sessions have been signed out.' : `${staff!.name} has been signed out everywhere.`),
  })

  const saveError = save.error instanceof ApiError ? save.error : null
  const loginIdTaken = saveError?.status === 409
  const nothingChanged = !!staff && Object.keys(result.changes).length === 0

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    setSubmitted(true)
    if (Object.keys(result.problems).length > 0 || nothingChanged || (result.sensitive && !currentPassword)) return
    save.mutate()
  }
  const toggleLocation = (id: number) =>
    set('locationIds', values.locationIds.includes(id) ? values.locationIds.filter((x) => x !== id) : [...values.locationIds, id])
  const onGenerate = () => {
    const password = generatePassword()
    set('password', password)
    setGenerated(password)
    setCopied(false)
  }
  const onCopy = async () => {
    await navigator.clipboard.writeText(generated)
    setCopied(true)
  }

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-4">
      {save.isError && !loginIdTaken && <Banner>{errorMessage(save.error)}</Banner>}
      {notice && <Banner tone="success">{notice}</Banner>}
      {signOut.isError && <Banner>{errorMessage(signOut.error)}</Banner>}
      <FieldGroup>
        <Field label="Name" error={problems.name}>
          <Input maxLength={80} value={values.name} onChange={(e) => set('name', e.target.value)} />
        </Field>
        <Field
          label="Login ID"
          help="3-64 letters, digits or . _ - @. Changing it signs them out."
          error={problems.username ?? (loginIdTaken ? saveError.message : undefined)}
        >
          <Input autoCapitalize="none" spellCheck={false} value={values.username} onChange={(e) => set('username', e.target.value)} />
        </Field>
        <Field label="Email (optional)" error={problems.email}>
          <Input type="email" value={values.email} onChange={(e) => set('email', e.target.value)} />
        </Field>
        <Field label="Role" help={isSelf ? 'You cannot change your own role.' : STAFF_ROLES.find((r) => r.value === values.role)?.hint}>
          <Select value={values.role} disabled={isSelf} onChange={(e) => set('role', e.target.value as StaffRole)}>
            {STAFF_ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </Select>
        </Field>
      </FieldGroup>
      <fieldset>
        <legend className="text-sm font-medium">Assigned shops</legend>
        <p className="text-sm text-ink/60">
          Staff and Store staff use the POS only at these shops (none ticked = no shop until an owner approves a Shop access request). Owners and developers work at every shop.
        </p>
        {locations.isPending ? (
          <LoadingState label="Loading shops…" />
        ) : locations.isError ? (
          <ErrorState message="Could not load shops." onRetry={() => locations.refetch()} />
        ) : (
          <div className="mt-1 flex flex-wrap gap-x-5 gap-y-2">
            {locations.data.filter((l) => l.type === 'STORE').map((l) => (
              <Checkbox key={l.id} label={l.name} checked={values.locationIds.includes(l.id)} onChange={() => toggleLocation(l.id)} />
            ))}
          </div>
        )}
      </fieldset>
      <Checkbox
        label="Active (can sign in)"
        help={isSelf ? 'You cannot deactivate yourself.' : 'Deactivating signs them out everywhere.'}
        checked={values.active}
        disabled={isSelf}
        onChange={(e) => set('active', e.target.checked)}
      />
      <div className="grid gap-2">
        <div className="flex flex-wrap items-end gap-2">
          <Field
            label={staff ? 'New password' : 'Password'}
            help={staff ? 'Leave empty to keep the current password. Setting one signs them out.' : 'At least 6 characters.'}
            error={problems.password}
            className="min-w-56 flex-1"
          >
            <Input
              type="password"
              autoComplete="new-password"
              value={values.password}
              onChange={(e) => {
                set('password', e.target.value)
                setGenerated('')
              }}
            />
          </Field>
          <Button onClick={onGenerate}>Generate</Button>
        </div>
        {generated && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-mist px-3 py-2 text-sm">
            <span>New password, shown only now:</span>
            <code className="font-mono font-semibold" aria-label="Generated password">{generated}</code>
            <Button variant="plain" onClick={onCopy}>{copied ? 'Copied' : 'Copy'}</Button>
          </div>
        )}
      </div>
      {staff && hasPinRole(values.role) && (
        <div className="flex flex-wrap items-end gap-3">
          <Field
            label="Attendance PIN"
            help={
              staff.hasAttendancePin
                ? 'A PIN is set. Enter 4 to 6 digits to change it. Used when the owner requires a PIN for kiosk attendance.'
                : 'No PIN set. Enter 4 to 6 digits. Used when the owner requires a PIN for kiosk attendance.'
            }
            error={problems.attendancePin}
            className="min-w-56 flex-1"
          >
            <Input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={6}
              value={values.attendancePin}
              disabled={values.clearAttendancePin}
              onChange={(e) => set('attendancePin', e.target.value.replace(/\D/g, ''))}
            />
          </Field>
          {staff.hasAttendancePin && (
            <Checkbox
              label="Clear the PIN"
              checked={values.clearAttendancePin}
              onChange={(e) => {
                set('clearAttendancePin', e.target.checked)
                if (e.target.checked) set('attendancePin', '')
              }}
            />
          )}
        </div>
      )}
      {result.sensitive && (
        <Field
          label="Your password"
          help={staff ? 'Needed to change the login ID, role, password or attendance PIN, or to deactivate.' : 'Needed to add a user.'}
          error={submitted && !currentPassword ? 'Enter your password to confirm' : undefined}
        >
          <Input type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} />
        </Field>
      )}
      {submitted && nothingChanged && <p className="text-sm text-ink/60" role="status">Nothing to save.</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="primary" loading={save.isPending}>{staff ? 'Save changes' : 'Add user'}</Button>
        <Button onClick={onDone}>Cancel</Button>
        {staff && (
          <Button
            className="ml-auto"
            onClick={() => {
              setNotice('')
              signOut.mutate()
            }}
            loading={signOut.isPending}
          >
            Sign out everywhere
          </Button>
        )}
      </div>
    </form>
  )
}
