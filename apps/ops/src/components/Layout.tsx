import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Navigate, Outlet, useLocation } from 'react-router'
import { developerNav } from '@boon/dev-dashboard/nav'
import { AppShell, ErrorState, FullPageState, LoadingState, badgesQuery, roleLabel, withPrefetch, type ShellNavItem, type ShellNavSection } from '@boon/ui'
import { canUseOps, isDeveloper } from '../lib/access.ts'
import { fetchMe, logout, meQueryKey } from '../lib/api.ts'
import { preloads } from '../pages.ts'
import { NoAppAccess } from './NoAccess.tsx'

/** Badge keys match GET /api/admin/badges?app=ops. */
const nav: ShellNavItem[] = [
  { to: '/dashboard', label: 'Ops dashboard', icon: 'home', badgeKey: 'notifications' },
  { to: '/', label: 'Customers', icon: 'users', end: true },
  { to: '/reports', label: 'Reports', icon: 'reports', end: true },
  { to: '/bills', label: 'Bills', icon: 'receipt' },
  { to: '/reports/cash', label: 'Cash & expenses', icon: 'till' },
  { to: '/reports/day-close', label: 'Day close', icon: 'dayClose' },
  { to: '/reports/staff', label: 'Staff performance', icon: 'users' },
]

/** Staff: logins and roles, attendance approvals and reports, and shop access requests together. */
const staffNav: ShellNavItem[] = [
  { to: '/roles', label: 'Staff & roles', icon: 'user' },
  { to: '/attendance', label: 'Attendance approvals', icon: 'check', end: true, badgeKey: 'attendance' },
  { to: '/attendance/report', label: 'Monthly report', icon: 'reports' },
  { to: '/shop-access', label: 'Shop access', icon: 'key', badgeKey: 'shopAccess' },
]

/** Hidden from OWNER; the router shows the no-access page and the API answers 403 for them. */
const developerOnly = new Set(['/roles', '/settings', '/settings/vault', '/settings/audit', '/dashboard?severity=SECURITY'])

const securityNav: ShellNavItem[] = [
  { to: '/dashboard?severity=SECURITY', label: 'Security alerts', icon: 'alert', badgeKey: 'security' },
  { to: '/settings', label: 'Service keys', icon: 'settings', end: true },
  { to: '/settings/vault', label: 'Hosting vault', icon: 'key' },
  { to: '/settings/pos', label: 'POS settings', icon: 'till' },
  { to: '/settings/daily-email', label: 'Daily email', icon: 'bell' },
  { to: '/settings/backups', label: 'Backups', icon: 'download' },
  { to: '/settings/uptime', label: 'Uptime', icon: 'check' },
  { to: '/settings/testers', label: 'Testers', icon: 'key' },
  { to: '/settings/widgets', label: 'Widget keys', icon: 'key' },
  { to: '/settings/audit', label: 'Audit log', icon: 'history' },
]

/** The menu for this role, in order. */
export function opsSections(developer: boolean): ShellNavSection[] {
  const visible = (items: ShellNavItem[]) => (developer ? items : items.filter((item) => !developerOnly.has(item.to)))
  return [
    { id: 'main', items: visible(nav) },
    { id: 'staff', label: 'Staff', items: visible(staffNav) },
    { id: 'security', label: 'Settings & security', items: visible(securityNav) },
    ...(developer ? [{ id: 'developer', label: 'Developer', items: [...developerNav, { to: '/developer/releases', label: 'Releases', icon: 'history' } satisfies ShellNavItem] }] : []),
  ]
}

/** Phone bottom bar (4 tabs, then More): Dashboard, Staff, Attendance, Reports. Owners (no Roles page) get Customers for Staff. */
export function opsTabs(sections: ShellNavSection[]): ShellNavItem[] {
  const all = sections.flatMap((s) => s.items)
  const find = (to: string) => all.find((i) => i.to === to)
  const dashboard = find('/dashboard')
  const roles = find('/roles')
  const customers = find('/')
  const attendance = find('/attendance')
  const reports = find('/reports')
  return [
    dashboard && { ...dashboard, label: 'Dashboard' },
    roles ? { ...roles, label: 'Staff' } : customers,
    attendance && { ...attendance, label: 'Attendance' },
    reports,
  ].filter((i): i is ShellNavItem => Boolean(i))
}

export function Layout() {
  const location = useLocation()
  const queryClient = useQueryClient()
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe })
  const badges = useQuery(badgesQuery('ops', undefined, !!me.data && canUseOps(me.data)))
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
  const sections = withPrefetch(opsSections(isDeveloper(me.data)), preloads)

  return (
    <AppShell
      appName="Ops"
      navLabel="Boon Baby Ops"
      sections={sections}
      tabs={opsTabs(sections)}
      badges={badges.data}
      user={{ name: me.data.name, role: roleLabel(me.data.role), testMode: me.data.testMode, tester: me.data.tester }}
      onLogout={() => signOut.mutate()}
      loggingOut={signOut.isPending}
      notifications={me.data.role === 'DEVELOPER' ? 'developer' : me.data.role === 'OWNER' ? 'owner' : undefined}
    >
      <Outlet />
    </AppShell>
  )
}
