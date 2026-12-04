import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Navigate, Outlet, useLocation, useOutletContext } from 'react-router'
import { AppShell, EmptyState, ErrorState, FullPageState, Icon, LoadingState, badgesQuery, roleLabel, withPrefetch, type ShellNavItem } from '@boon/ui'
import { fetchMe, logout, meQueryKey } from '../lib/api.ts'
import { canUsePos, isShopStaff } from '../lib/access.ts'
import { fetchShops, shopsQueryKey, type Shop } from '../lib/pos.ts'
import { preloads } from '../pages.ts'
import { NoAppAccess } from './NoAccess.tsx'
import { ShiftCheckOut } from './ShiftCheckOut.tsx'
import { ShopAccessRequests } from './ShopAccessRequests.tsx'
import { StockBell } from './StockBell.tsx'
import { setShopId, useShopId } from '../lib/shop.ts'

/** One menu for every POS page, the till included. Badge keys match GET /api/admin/badges?app=pos. */
export const nav: ShellNavItem[] = [
  { to: '/', label: 'Till', icon: 'till', end: true },
  { to: '/stock', label: 'Stock', icon: 'stock', badgeKey: 'stock' },
  { to: '/sales', label: 'Sales', icon: 'receipt' },
  { to: '/attendance', label: 'Attendance', icon: 'check', badgeKey: 'attendance', badgeDot: true },
  { to: '/day', label: 'Day close', icon: 'dayClose' },
  { to: '/stock-verification', label: 'Stock verification', icon: 'inventory' },
  { to: '/damaged', label: 'Damaged products', icon: 'back' },
  // Shop customers only; website customers are in the website admin and everyone is in ops.
  { to: '/customers', label: 'Customers', icon: 'users' },
  { to: '/notifications', label: 'Notifications', icon: 'bell', badgeKey: 'notifications' },
]

/** Phone bottom bar: Till, Stock, Sales, Attendance, then More. */
export const tabs: ShellNavItem[] = nav.slice(0, 4)

/** The shop chosen on this device; available to every page under the layout. */
export const useShop = () => useOutletContext<Shop>()

/** Signs out and forgets every cached query, so the next person starts clean. */
export function useSignOut() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: logout,
    onSettled: () => {
      queryClient.clear()
      queryClient.setQueryData(meQueryKey, null)
    },
  })
}

/** shopStaff: STAFF and STORE_STAFF, who see only their shops here and can ask for access to the others. */
function ShopPicker({ shops, shopStaff }: { shops: Shop[]; shopStaff: boolean }) {
  if (shops.length === 0 && shopStaff) {
    return (
      <div className="mx-auto max-w-2xl py-4">
        <EmptyState heading="No shop assigned to you" icon="location">
          Ask the owner to assign you a shop, or request access to one below.
        </EmptyState>
        <ShopAccessRequests />
      </div>
    )
  }
  if (shops.length === 0) {
    return (
      <EmptyState heading="No shops yet" icon="location">
        Ask an admin to add an active shop location (type Store) in the store system.
      </EmptyState>
    )
  }
  return (
    <div className="mx-auto max-w-2xl py-4">
      <h1 className="text-xl font-semibold">Which shop is this till in?</h1>
      <p className="mt-1 text-sm text-ink/60">This device remembers the choice. You can change it later from the top bar.</p>
      <ul className="mt-5 grid gap-3 sm:grid-cols-2">
        {shops.map((shop) => (
          <li key={shop.id}>
            <button
              type="button"
              onClick={() => setShopId(shop.id)}
              className="flex min-h-20 w-full items-start gap-3 rounded-xl border border-line bg-surface p-5 text-left shadow-card hover:border-night"
            >
              <Icon name="location" className="mt-0.5 size-6 text-ink/60" />
              <span className="min-w-0">
                <span className="block text-lg font-semibold">{shop.name}</span>
                <span className="block text-sm text-ink/60">{shop.address ?? shop.code}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {shopStaff && <ShopAccessRequests />}
    </div>
  )
}

export function Layout() {
  const location = useLocation()
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe })
  const shops = useQuery({ queryKey: shopsQueryKey, queryFn: fetchShops, enabled: !!me.data && canUsePos(me.data), staleTime: 300_000 })
  const shopId = useShopId()
  const shop = shops.data?.find((s) => s.id === shopId)
  const signOut = useSignOut()
  const badges = useQuery(badgesQuery('pos', shop?.id, !!me.data && !!shop))
  const queryClient = useQueryClient()
  const [refreshing, setRefreshing] = useState(false)
  // Refetches server data only. The open bill lives in component state and localStorage, so it is never touched.
  const refresh = () => {
    setRefreshing(true)
    queryClient.invalidateQueries().finally(() => setRefreshing(false))
  }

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
  if (!canUsePos(me.data)) {
    return <NoAppAccess name={me.data.name} />
  }

  // The till uses the same shell and menu as every page, in a compact density that keeps room for billing.
  const onTill = location.pathname === '/' && Boolean(shop)
  const sections = withPrefetch([{ id: 'main', items: nav }], preloads)

  const onAccountPage = location.pathname.startsWith('/account')
  let content
  if (onAccountPage) content = <Outlet context={shop} />
  else if (shops.isPending) content = <LoadingState label="Loading shops…" />
  else if (shops.isError) content = <ErrorState onRetry={() => shops.refetch()} />
  else if (!shop) content = <ShopPicker shops={shops.data} shopStaff={isShopStaff(me.data)} />
  else content = <Outlet context={shop} />

  return (
    <AppShell
      appName="POS"
      navLabel="POS"
      sections={sections}
      tabs={sections[0].items.slice(0, tabs.length)}
      badges={badges.data}
      density={onTill ? 'compact' : 'comfortable'}
      compactExtra={shop && <StockBell shopId={shop.id} />}
      user={{ name: me.data.name, role: `Cashier · ${roleLabel(me.data.role)}`, testMode: me.data.testMode, tester: me.data.tester }}
      onLogout={() => signOut.mutate()}
      loggingOut={signOut.isPending}
      notifications={me.data.role === 'DEVELOPER' ? 'developer' : me.data.role === 'OWNER' ? 'owner' : undefined}
      topBarExtra={
        <>
          <ShiftCheckOut user={me.data} />
          {shop && (
          <div className="flex min-w-0 items-center gap-1 rounded-lg bg-mist py-1 pl-1 pr-3">
            <button
              type="button"
              onClick={refresh}
              disabled={refreshing}
              aria-label="Refresh data"
              className="min-h-11 rounded-md px-3 text-sm font-medium text-indigo hover:bg-surface disabled:opacity-60"
            >
              {refreshing ? 'Refreshing…' : 'Refresh'}
            </button>
            <span className="hidden max-w-40 truncate text-sm font-semibold sm:inline">{shop.name}</span>
            <button
              type="button"
              onClick={() => setShopId(null)}
              className="min-h-11 rounded-md px-3 text-sm font-medium text-indigo hover:bg-surface"
            >
              Change shop
            </button>
          </div>
          )}
        </>
      }
    >
      {content}
    </AppShell>
  )
}
