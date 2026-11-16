import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Navigate, Outlet, useLocation } from 'react-router'
import { AppShell, ErrorState, FullPageState, LoadingState, roleLabel, type IconName } from '@boon/ui'
import { canManageStock } from '../lib/access.ts'
import { fetchMe, logout, meQueryKey } from '../lib/api.ts'
import { canManagePurchases } from '../lib/purchases.ts'
import { fetchStoreNotifications, notificationsNavLabel, storeNotificationsKey } from '../lib/stockRequests.ts'
import { ShiftCheckOut } from './ShiftCheckOut.tsx'

/** `manage` entries are hidden from read-only (STAFF) users. */
const nav: { to: string; label: string; icon: IconName; end?: boolean; manage: boolean }[] = [
  { to: '/', label: 'Stock', icon: 'stock', end: true, manage: false },
  { to: '/low-stock', label: 'Low stock', icon: 'lowStock', manage: false },
  { to: '/products', label: 'Products', icon: 'products', manage: true },
  { to: '/labels', label: 'Print labels', icon: 'receipt', manage: true },
  { to: '/transfers', label: 'Transfers', icon: 'transfer', manage: true },
  { to: '/movements', label: 'History', icon: 'history', manage: true },
  { to: '/locations', label: 'Locations', icon: 'location', manage: true },
]

export function Layout() {
  const location = useLocation()
  const queryClient = useQueryClient()
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe })
  // Shop requests and receipts; the badge sits in the nav label (STAFF never see the store side).
  const stockNotes = useQuery({
    queryKey: storeNotificationsKey,
    queryFn: fetchStoreNotifications,
    enabled: !!me.data && canManageStock(me.data),
    refetchInterval: 30_000,
  })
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
  const canManage = canManageStock(me.data)

  return (
    <AppShell
      appName="Store system"
      navLabel="Boon Baby Store"
      sections={[
        {
          id: 'main',
          items: [
            ...nav.filter((item) => canManage || !item.manage),
            ...(canManage ? [{ to: '/notifications', label: notificationsNavLabel(stockNotes.data?.unread ?? 0), icon: 'bell' as const }] : []),
            // Dealer bills are owner/developer only (the API returns 403 to everyone else).
            ...(canManagePurchases(me.data) ? [{ to: '/purchase-bills', label: 'Purchase bills', icon: 'receipt' as const }] : []),
            { to: '/attendance', label: 'Attendance', icon: 'check' as const },
          ],
        },
      ]}
      user={{ name: me.data.name, role: roleLabel(me.data.role) }}
      onLogout={() => signOut.mutate()}
      loggingOut={signOut.isPending}
      notifications={me.data.role === 'DEVELOPER' ? 'developer' : me.data.role === 'OWNER' ? 'owner' : undefined}
      topBarExtra={<ShiftCheckOut user={me.data} />}
    >
      <Outlet />
    </AppShell>
  )
}
