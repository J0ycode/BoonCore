import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Navigate, Outlet, useLocation } from 'react-router'
import { developerNav } from '@boon/dev-dashboard'
import { AppShell, ErrorState, FullPageState, LoadingState, roleLabel, type ShellNavItem } from '@boon/ui'
import { canUseOps } from '../lib/access.ts'
import { fetchMe, logout, meQueryKey } from '../lib/api.ts'
import { NoAppAccess } from './NoAccess.tsx'

const nav: ShellNavItem[] = [
  { to: '/', label: 'Customers', icon: 'users', end: true },
  { to: '/reports', label: 'Reports', icon: 'reports' },
  { to: '/staff', label: 'Staff & roles', icon: 'user' },
]

const securityNav: ShellNavItem[] = [
  { to: '/settings', label: 'Service keys', icon: 'settings', end: true },
  { to: '/settings/vault', label: 'Hosting vault', icon: 'key' },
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

  return (
    <AppShell
      appName="Ops"
      navLabel="Boon Baby Ops"
      sections={[
        { id: 'main', items: nav },
        { id: 'security', label: 'Settings & security', items: securityNav },
        // Ops is DEVELOPER/OWNER-only (canUseOps above), which is exactly who may see the developer dashboard.
        { id: 'developer', label: 'Developer', items: developerNav },
      ]}
      user={{ name: me.data.name, role: roleLabel(me.data.role) }}
      onLogout={() => signOut.mutate()}
      loggingOut={signOut.isPending}
    >
      <Outlet />
    </AppShell>
  )
}
