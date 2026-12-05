import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Navigate, Outlet, useLocation } from 'react-router'
import { developerNav } from '@boon/dev-dashboard/nav'
import { AppShell, ErrorState, FullPageState, LoadingState, badgesQuery, roleLabel, withPrefetch, type ShellNavItem, type ShellNavSection } from '@boon/ui'
import { canUse, homePath, type Area } from '../lib/access.ts'
import { fetchMe, logout, meQueryKey, type StaffUser } from '../lib/api.ts'
import { preloads } from '../pages.ts'
import { NoAppAccess } from './NoAccess.tsx'

/** Badge keys match GET /api/admin/badges?app=admin. */
const nav: (ShellNavItem & { area: Area })[] = [
  { to: '/', label: 'Home', area: 'dashboard', icon: 'home', end: true },
  { to: '/orders', label: 'Orders', area: 'orders', icon: 'orders', badgeKey: 'orders' },
  { to: '/refunds', label: 'Refunds', area: 'orders', icon: 'receipt', badgeKey: 'refunds' },
  { to: '/back-in-stock', label: 'Back in stock', area: 'orders', icon: 'bell' },
  // Website customers only; shop customers are in the POS and everyone is in ops.
  { to: '/customers', label: 'Customers', area: 'orders', icon: 'users' },
  // Website discount codes; same owner/developer access as orders.
  { to: '/coupons', label: 'Coupons', area: 'orders', icon: 'products' },
  { to: '/products', label: 'Products', area: 'products', icon: 'products' },
  { to: '/products?tab=from-store', label: 'From store', area: 'products', icon: 'inventory', badgeKey: 'fromStore' },
  { to: '/website-categories', label: 'Website categories', area: 'products', icon: 'products', badgeKey: 'webCategories' },
  { to: '/otp-requests', label: 'OTP requests', area: 'otp', icon: 'otp', badgeKey: 'otp' },
  // Campaign plans, scripts, captions and images; owner and developer.
  { to: '/marketing', label: 'Marketing', area: 'marketing', icon: 'calendar' },
  { to: '/settings', label: 'Settings', area: 'settings', icon: 'settings' },
  // Cloud API login settings, status and log; owner and developer.
  { to: '/whatsapp', label: 'WhatsApp', area: 'settings', icon: 'otp' },
]

const contentNav: ShellNavItem[] = [
  { to: '/content/banners', label: 'Banners', icon: 'content' },
  { to: '/content/homepage', label: 'Homepage', icon: 'homepage' },
  { to: '/content/pages', label: 'Pages', icon: 'pages' },
  { to: '/content/blog', label: 'Blog', icon: 'blog' },
]

/** The menu for this user's role, in order. */
export function adminSections(user: StaffUser): ShellNavSection[] {
  const sections: ShellNavSection[] = [{ id: 'main', items: nav.filter((item) => canUse(user, item.area)).map(({ area: _area, ...item }) => item) }]
  if (canUse(user, 'content')) sections.push({ id: 'content', label: 'Content', items: contentNav })
  if (canUse(user, 'developer')) sections.push({ id: 'developer', label: 'Developer', items: developerNav })
  return sections
}

/** Phone bottom bar (4 tabs, then More): Orders, Products, From store, Content. */
export function adminTabs(sections: ShellNavSection[]): ShellNavItem[] {
  const all = sections.flatMap((s) => s.items)
  const content = all.find((i) => i.to === '/content/banners')
  const picks = ['/orders', '/products', '/products?tab=from-store'].flatMap((to) => all.filter((i) => i.to === to))
  return [...picks, ...(content ? [{ ...content, label: 'Content' }] : []), ...all.filter((i) => i.to === '/otp-requests' || i.to === '/')].slice(0, 4)
}

export function Layout() {
  const location = useLocation()
  const queryClient = useQueryClient()
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe })
  const badges = useQuery(badgesQuery('admin', undefined, !!me.data && !!homePath(me.data)))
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
  if (!homePath(me.data)) {
    return <NoAppAccess name={me.data.name} />
  }
  const user = me.data
  const sections = withPrefetch(adminSections(user), preloads)

  return (
    <AppShell
      appName="Website admin"
      navLabel="Main"
      sections={sections}
      tabs={adminTabs(sections)}
      badges={badges.data}
      user={{ name: user.name, role: roleLabel(user.role), testMode: user.testMode, tester: user.tester }}
      onLogout={() => signOut.mutate()}
      loggingOut={signOut.isPending}
      notifications={user.role === 'DEVELOPER' ? 'developer' : user.role === 'OWNER' ? 'owner' : undefined}
    >
      <Outlet />
    </AppShell>
  )
}
