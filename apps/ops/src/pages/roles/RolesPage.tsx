import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { errorMessage } from '../../components/shared.tsx'
import { Badge, Banner, Button, Card, Checkbox, DeleteDialog, Dialog, EmptyState, ErrorState, Field, FieldGroup, Input, LoadingState, Page, ResponsiveTable, Select, Toolbar, type BadgeTone } from '@boon/ui'
import { ApiError, fetchMe, meQueryKey, request, type StaffRole } from '../../lib/api.ts'
import { signOutStaff } from '../../lib/credentials.ts'
import { createStaff, deleteStaff, fetchLocations, fetchStaff, locationsQueryKey, roleLabel, STAFF_ROLES, staffQueryKey, updateStaff, type Staff } from '../../lib/ops.ts'
import { diffRoleForm, emptyRoleForm, generatePassword, hasPinRole, roleFormFrom, type RoleFormValues } from '../../lib/roles.ts'

const dateTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })
const APP_LABELS: Record<string, string> = { shop: 'Shop', admin: 'Admin', store: 'Store', pos: 'POS', ops: 'Ops' }
const appLabel = (app: string | null) => (app ? (APP_LABELS[app] ?? 'Other') : '')
const ROLE_TONES: Record<StaffRole, BadgeTone> = { DEVELOPER: 'new', OWNER: 'info', STORE_STAFF: 'attention', STAFF: 'neutral', TEST: 'attention' }

export function RolesPage() {
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe }).data
  const staff = useQuery({ queryKey: staffQueryKey, queryFn: fetchStaff })
  const [editing, setEditing] = useState<number | 'new' | null>(null)
  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState<StaffRole | ''>('')
  const [showDeleted, setShowDeleted] = useState(false)
  const [deleting, setDeleting] = useState<Staff | null>(null)
  const [resetOpen, setResetOpen] = useState(false)

  // The route guard only renders this page for a signed-in DEVELOPER.
  if (!me) return <LoadingState />

  const selected = typeof editing === 'number' ? staff.data?.find((s) => s.id === editing) : undefined
  const q = search.trim().toLowerCase()
  const rows = (staff.data ?? []).filter(
    (s) =>
      showDeleted === (s.deletedAt !== null) &&
      (!roleFilter || s.role === roleFilter) &&
      (!q || s.name.toLowerCase().includes(q) || s.username.includes(q) || (s.email ?? '').includes(q)),
  )

  return (
    <Page
      title="Roles"
      subtitle="Every account's login ID, password, role and shops: developers, owners and staff."
      primaryAction={<Button variant="primary" onClick={() => setEditing('new')}>New user</Button>}
      secondaryActions={me.testMode ? undefined : <Button onClick={() => setResetOpen(true)}>Reset test copy</Button>}
    >
      <ResetTestCopyDialog open={resetOpen} onClose={() => setResetOpen(false)} />
      <Dialog open={editing !== null} title={selected ? `Edit ${selected.name}` : 'New user'} onClose={() => setEditing(null)} size="lg" dismissible={false}>
        {editing !== null && (editing === 'new' || selected) && (
          <RoleForm key={editing} staff={selected} isSelf={selected?.id === me.id} onDone={() => setEditing(null)} />
        )}
      </Dialog>
      <StaffDeleteDialog staff={deleting} onClose={() => setDeleting(null)} />
      <Toolbar
        search={search}
        onSearch={setSearch}
        searchLabel="Search users"
        searchPlaceholder="Name, login ID or email"
        activeFilters={(roleFilter ? 1 : 0) + (showDeleted ? 1 : 0)}
        onClearFilters={() => {
          setRoleFilter('')
          setShowDeleted(false)
        }}
        filters={
          <>
            <Field label="Show">
              <Select value={showDeleted ? 'deleted' : ''} onChange={(e) => setShowDeleted(e.target.value === 'deleted')}>
                <option value="">Current users</option>
                <option value="deleted">Deleted users</option>
              </Select>
            </Field>
            <Field label="Role">
              <Select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value as StaffRole | '')}>
                <option value="">All roles</option>
                {STAFF_ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </Select>
            </Field>
          </>
        }
      />
      <Card flush>
        {staff.data && rows.length === 0 ? (
          <EmptyState heading={staff.data.length === 0 ? 'No users yet' : showDeleted ? 'No deleted users match' : 'No users match'} />
        ) : (
          <ResponsiveTable
            label="Users"
            rows={staff.data ? rows : undefined}
            rowKey={(s) => s.id}
            loading={staff.isPending}
            error={staff.isError}
            onRetry={() => staff.refetch()}
            columns={[
              { id: 'name', header: 'Name', cell: (s) => <span className="font-medium">{s.name}{s.id === me.id && <span className="font-normal text-ink/60"> (you)</span>}</span> },
              { id: 'code', header: 'Code', cell: (s) => s.staffCode ?? <span className="text-ink/50">—</span> },
              { id: 'login', header: 'Login ID', cell: (s) => (s.deletedAt ? <span className="text-ink/50">Freed</span> : s.username) },
              { id: 'role', header: 'Role', cell: (s) => <Badge tone={ROLE_TONES[s.role]}>{roleLabel(s.role)}</Badge> },
              { id: 'shops', header: 'Shops', cell: (s) => s.locations.map((l) => l.name).join(', ') || <span className="text-ink/50">None</span> },
              { id: 'status', header: 'Status', cell: (s) => (s.deletedAt ? <Badge tone="critical">Deleted</Badge> : s.active ? <Badge tone="success">Active</Badge> : <Badge tone="critical">Inactive</Badge>) },
              {
                id: 'login-at',
                header: 'Last login',
                className: 'whitespace-nowrap',
                cell: (s) =>
                  s.lastLoginAt ? (
                    <>{dateTime.format(new Date(s.lastLoginAt))}<span className="block text-xs text-ink/60">{appLabel(s.lastLoginApp)}</span></>
                  ) : (
                    <span className="text-ink/50">Never</span>
                  ),
              },
              {
                id: 'seen',
                header: 'Last seen',
                className: 'whitespace-nowrap',
                cell: (s) => (s.lastSeenAt ? dateTime.format(new Date(s.lastSeenAt)) : <span className="text-ink/50">Never</span>),
              },
            ]}
            card={{
              primary: (s) => <>{s.name}{s.id === me.id && <span className="font-normal text-ink/60"> (you)</span>}</>,
              secondary: (s) =>
                [
                  s.deletedAt ? `Deleted ${dateTime.format(new Date(s.deletedAt))}` : s.username,
                  s.locations.map((l) => l.name).join(', ') || 'No shops',
                  s.lastLoginAt ? `Last login ${dateTime.format(new Date(s.lastLoginAt))} ${appLabel(s.lastLoginApp)}`.trim() : 'Never logged in',
                ].join(' · '),
              trailing: (s) => (
                <>
                  <Badge tone={ROLE_TONES[s.role]}>{roleLabel(s.role)}</Badge>
                  {!s.active && <Badge tone="critical">{s.deletedAt ? 'Deleted' : 'Inactive'}</Badge>}
                </>
              ),
            }}
            rowActionsLabel="Actions"
            rowActions={(s) =>
              s.deletedAt ? null : (
                <>
                  <Button variant="plain" onClick={() => setEditing(s.id)} aria-label={`Edit ${s.name}`}>Edit</Button>
                  {s.id !== me.id && (
                    <Button variant="plain" onClick={() => setDeleting(s)} aria-label={`Delete ${s.name}`}>Delete</Button>
                  )}
                </>
              )
            }
          />
        )}
      </Card>
    </Page>
  )
}

/** Type-the-name confirmation. The API decides between removing the account and closing it (see deleteStaff). */
function StaffDeleteDialog({ staff, onClose }: { staff: Staff | null; onClose: () => void }) {
  const queryClient = useQueryClient()
  if (staff === null) return null
  return (
    <DeleteDialog
      open
      onClose={onClose}
      title={`Delete ${staff.name}`}
      confirmText={staff.name}
      consequences={
        <>
          <p>{staff.name} is signed out everywhere and can never log in again. Their shops, PIN and notification devices are removed, and their login ID and email can be given to someone else.</p>
          <p>If they ever logged in or appear on bills, reports, attendance or other records, their name stays on those records and they move to Deleted users. An account with no history is removed completely.</p>
        </>
      }
      actionLabel="Delete user"
      onConfirm={async (v) => {
        await deleteStaff(staff.id, { confirm: v.confirm, reason: v.reason, password: v.password })
        await queryClient.invalidateQueries({ queryKey: staffQueryKey })
        onClose()
      }}
    />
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
  // A taken staff code is a 409 too; it shows under its own field.
  const codeTaken = saveError?.status === 409 && saveError.message.startsWith('Staff code')
  const loginIdTaken = saveError?.status === 409 && !codeTaken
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
      {save.isError && !loginIdTaken && !codeTaken && <Banner>{errorMessage(save.error)}</Banner>}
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
        <Field
          label="Staff code"
          help={staff ? 'Printed on POS bills, e.g. "Billed: 0307". Two digits, 01 to 99.' : 'Printed on POS bills. Leave empty to take the next free code.'}
          error={problems.staffCode ?? (codeTaken ? saveError.message : undefined)}
        >
          <Input inputMode="numeric" maxLength={2} value={values.staffCode} onChange={(e) => set('staffCode', e.target.value)} className="w-24" />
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

/** Rebuilds the test copy (the sandbox database Test logins work in) from today's live data. */
function ResetTestCopyDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const reset = useMutation({ mutationFn: () => request<{ lastResetAt: string | null }>('POST', '/ops/test-sandbox/reset') })
  const close = () => {
    reset.reset()
    onClose()
  }
  return (
    <Dialog open={open} title="Reset test copy" onClose={close} dismissible={!reset.isPending}>
      <div className="space-y-4 text-sm">
        {reset.isSuccess ? (
          <Banner tone="success">The test copy now matches today&apos;s live data.</Banner>
        ) : (
          <p>
            Test logins work in a copy of the shop data. Resetting copies today&apos;s live data into it again. Everything done in test mode so far is
            thrown away. Live data is not changed.
          </p>
        )}
        {reset.isError && <Banner>{errorMessage(reset.error)}</Banner>}
        <div className="flex justify-end gap-2">
          <Button onClick={close} disabled={reset.isPending}>{reset.isSuccess ? 'Done' : 'Cancel'}</Button>
          {!reset.isSuccess && (
            <Button variant="primary" loading={reset.isPending} loadingLabel="Copying…" onClick={() => reset.mutate()}>
              Reset test copy
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  )
}
