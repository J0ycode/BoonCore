import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Navigate, Outlet, useLocation, useOutletContext } from 'react-router'
import { AppShell, EmptyState, ErrorState, FullPageState, Icon, LoadingState, roleLabel, type ShellNavItem } from '@boon/ui'
import { fetchMe, logout, meQueryKey } from '../lib/api.ts'
import { canUsePos } from '../lib/access.ts'
import { fetchShops, shopsQueryKey, type Shop } from '../lib/pos.ts'
import { NoAppAccess } from './NoAccess.tsx'
import { ShiftCheckOut } from './ShiftCheckOut.tsx'
import { StockBell } from './StockBell.tsx'
import { setShopId, useShopId } from '../lib/shop.ts'

/** Every POS page outside the till; the till's own StatusBar carries the same links. */
export const nav: ShellNavItem[] = [
  { to: '/', label: 'Till', icon: 'till', end: true },
  { to: '/sales', label: 'Sales', icon: 'receipt' },
  { to: '/day', label: 'Day close', icon: 'dayClose' },
  { to: '/stock', label: 'Stock', icon: 'stock' },
  { to: '/attendance', label: 'Attendance', icon: 'check' },
]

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

function ShopPicker({ shops }: { shops: Shop[] }) {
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
              className="flex min-h-20 w-full items-start gap-3 rounded-xl border border-line bg-white p-5 text-left shadow-card hover:border-night"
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

  // The till is one full-screen billing workspace with its own status bar, so it skips the app shell.
  if (location.pathname === '/' && shop) return <Outlet context={shop} />

  const onAccountPage = location.pathname.startsWith('/account')
  let content
  if (onAccountPage) content = <Outlet context={shop} />
  else if (shops.isPending) content = <LoadingState label="Loading shops…" />
  else if (shops.isError) content = <ErrorState onRetry={() => shops.refetch()} />
  else if (!shop) content = <ShopPicker shops={shops.data} />
  else content = <Outlet context={shop} />

  return (
    <AppShell
      layout="topbar"
      appName="POS"
      navLabel="Till"
      sections={[{ id: 'main', items: nav }]}
      user={{ name: me.data.name, role: `Cashier · ${roleLabel(me.data.role)}` }}
      onLogout={() => signOut.mutate()}
      loggingOut={signOut.isPending}
      notifications={me.data.role === 'DEVELOPER' ? 'developer' : me.data.role === 'OWNER' ? 'owner' : undefined}
      topBarExtra={
        <>
          <ShiftCheckOut user={me.data} />
          {shop && <StockBell shopId={shop.id} />}
          {shop && (
          <div className="flex min-w-0 items-center gap-1 rounded-lg bg-mist py-1 pr-1 pl-3">
            <span className="hidden max-w-40 truncate text-sm font-semibold sm:inline">{shop.name}</span>
            <button
              type="button"
              onClick={() => setShopId(null)}
              className="min-h-11 rounded-md px-3 text-sm font-medium text-indigo hover:bg-white"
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
