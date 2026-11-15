import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Navigate, Outlet, useLocation } from 'react-router'
import { developerNav } from '@boon/dev-dashboard'
import { AppShell, ErrorState, FullPageState, LoadingState, roleLabel, type ShellNavItem } from '@boon/ui'
import { canUseOps, isDeveloper } from '../lib/access.ts'
import { fetchMe, logout, meQueryKey } from '../lib/api.ts'
import { NoAppAccess } from './NoAccess.tsx'

const nav: ShellNavItem[] = [
  { to: '/dashboard', label: 'Ops dashboard', icon: 'home' },
  { to: '/', label: 'Customers', icon: 'users', end: true },
  { to: '/reports', label: 'Reports', icon: 'reports', end: true },
  { to: '/reports/cash', label: 'Cash & expenses', icon: 'till' },
  { to: '/roles', label: 'Roles', icon: 'user' },
]

const attendanceNav: ShellNavItem[] = [
  { to: '/attendance', label: 'Approvals', icon: 'check', end: true },
  { to: '/attendance/report', label: 'Monthly report', icon: 'reports' },
]

/** Hidden from OWNER; the router shows the no-access page and the API answers 403 for them. */
const developerOnly = new Set(['/roles', '/settings', '/settings/vault', '/settings/audit'])

const securityNav: ShellNavItem[] = [
  { to: '/settings', label: 'Service keys', icon: 'settings', end: true },
  { to: '/settings/vault', label: 'Hosting vault', icon: 'key' },
  { to: '/settings/pos', label: 'POS settings', icon: 'till' },
  { to: '/settings/audit', label: 'Audit log', icon: 'history' },
]

export function Layout() {
  const location = useLocation()
  const queryClient = useQueryClient()
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe })
  const signOut = useMutation({
    mutationFn: logout,
    onSettled: () => {
      queryClient.clear()
      queryClient.setQueryData(meQueryKey, null)
    },
  })

  if (me.isPending) {
    return (
      <FullPageState>
        <LoadingState />
      </FullPageState>
    )
  }
  if (me.isError) {
    return (
      <FullPageState>
        <ErrorState message="Could not reach the server." onRetry={() => me.refetch()} />
      </FullPageState>
    )
  }
  if (!me.data) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />
  }
  if (!canUseOps(me.data)) {
    return <NoAppAccess name={me.data.name} />
  }
  const developer = isDeveloper(me.data)
  const visible = (items: ShellNavItem[]) => (developer ? items : items.filter((item) => !developerOnly.has(item.to)))

  return (
    <AppShell
      appName="Ops"
      navLabel="Boon Baby Ops"
      sections={[
        { id: 'main', items: visible(nav) },
        { id: 'attendance', label: 'Attendance', items: attendanceNav },
        { id: 'security', label: 'Settings & security', items: visible(securityNav) },
        ...(developer ? [{ id: 'developer', label: 'Developer', items: developerNav }] : []),
      ]}
      user={{ name: me.data.name, role: roleLabel(me.data.role) }}
      onLogout={() => signOut.mutate()}
      loggingOut={signOut.isPending}
      notifications={me.data.role === 'DEVELOPER' ? 'developer' : me.data.role === 'OWNER' ? 'owner' : undefined}
    >
      <Outlet />
    </AppShell>
  )
}
