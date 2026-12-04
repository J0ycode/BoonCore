import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Navigate, Outlet, useLocation } from 'react-router'
import { AppShell, ErrorState, FullPageState, LoadingState, badgesQuery, roleLabel, withPrefetch, type ShellNavItem, type ShellNavSection } from '@boon/ui'
import { canManageStock } from '../lib/access.ts'
import { fetchMe, logout, meQueryKey } from '../lib/api.ts'
import { canManagePurchases } from '../lib/purchases.ts'
import { preloads } from '../pages.ts'
import { ShiftCheckOut } from './ShiftCheckOut.tsx'

/** `manage` entries are hidden from read-only (STAFF) users. */
const nav: (ShellNavItem & { manage: boolean })[] = [
  { to: '/', label: 'Stock', icon: 'stock', end: true, manage: false },
  { to: '/low-stock', label: 'Low stock', icon: 'lowStock', manage: false },
  { to: '/products', label: 'Products', icon: 'products', manage: true },
  { to: '/products/add', label: 'Add product', icon: 'plus', manage: true },
  { to: '/products/import', label: 'Import stock', icon: 'download', manage: true },
  { to: '/labels', label: 'Print labels', icon: 'receipt', manage: true },
  { to: '/movements', label: 'History', icon: 'history', manage: true },
  { to: '/locations', label: 'Locations', icon: 'location', manage: true },
]

/** Transfers, return requests and the send-back form live together. Badge keys match GET /api/admin/badges?app=store. */
const transfersNav: ShellNavItem[] = [
  { to: '/transfers', label: 'Transfers', icon: 'transfer', badgeKey: 'transfers' },
  { to: '/transfers?tab=returns', label: 'Return requests', icon: 'history', badgeKey: 'returnRequests' },
  { to: '/transfers/return-request', label: 'Ask a shop to send back', icon: 'back' },
]

/** The menu a user sees, in order. STAFF (read-only) never see the store side. */
export function storeSections({ canManage, canPurchase }: { canManage: boolean; canPurchase: boolean }): ShellNavSection[] {
  const more: ShellNavItem[] = [
    ...(canManage ? [{ to: '/online-orders', label: 'Online orders', icon: 'orders', badgeKey: 'toPack' } satisfies ShellNavItem] : []),
    ...(canManage ? [{ to: '/notifications', label: 'Notifications', icon: 'bell', badgeKey: 'notifications' } satisfies ShellNavItem] : []),
    // Dealer bills are owner/developer only (the API returns 403 to everyone else).
    ...(canPurchase ? [{ to: '/purchase-bills', label: 'Purchase bills', icon: 'receipt', badgeKey: 'billsDue' } satisfies ShellNavItem] : []),
    ...(canPurchase ? [{ to: '/purchase-bills/returns', label: 'Return supplier products', icon: 'back' } satisfies ShellNavItem] : []),
    { to: '/damaged', label: 'Damaged products', icon: 'back' },
    { to: '/attendance', label: 'Attendance', icon: 'check', badgeKey: 'attendance', badgeDot: true },
  ]
  return [
    { id: 'main', items: nav.filter((item) => canManage || !item.manage).map(({ manage: _manage, ...item }) => item) },
    ...(canManage ? [{ id: 'transfers', label: 'Transfers', items: transfersNav }] : []),
    { id: 'more', label: canManage ? 'Requests & admin' : undefined, items: more },
  ]
}

/** Phone bottom bar (4 tabs, then More): Products, Stock, Transfers, Bills; others fill in for roles without them. */
export function storeTabs(sections: ShellNavSection[]): ShellNavItem[] {
  const all = sections.flatMap((s) => s.items)
  const order = ['/products', '/', '/transfers', '/purchase-bills', '/notifications', '/low-stock', '/attendance']
  return order.flatMap((to) => all.filter((item) => item.to === to)).slice(0, 4)
}

export function Layout() {
  const location = useLocation()
  const queryClient = useQueryClient()
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe })
  const badges = useQuery(badgesQuery('store', undefined, !!me.data))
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
  const sections = withPrefetch(storeSections({ canManage: canManageStock(me.data), canPurchase: canManagePurchases(me.data) }), preloads)

  return (
    <AppShell
      appName="Store system"
      navLabel="Boon Baby Store"
      sections={sections}
      tabs={storeTabs(sections)}
      badges={badges.data}
      user={{ name: me.data.name, role: roleLabel(me.data.role), testMode: me.data.testMode, tester: me.data.tester }}
      onLogout={() => signOut.mutate()}
      loggingOut={signOut.isPending}
      notifications={me.data.role === 'DEVELOPER' ? 'developer' : me.data.role === 'OWNER' ? 'owner' : undefined}
      topBarExtra={<ShiftCheckOut user={me.data} />}
    >
      <Outlet />
    </AppShell>
  )
}
