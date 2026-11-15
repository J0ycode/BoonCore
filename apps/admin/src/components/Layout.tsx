import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Navigate, Outlet, useLocation } from 'react-router'
import { developerNav } from '@boon/dev-dashboard'
import { AppShell, ErrorState, FullPageState, LoadingState, roleLabel, type IconName, type ShellNavSection } from '@boon/ui'
import { canUse, homePath, type Area } from '../lib/access.ts'
import { fetchMe, logout, meQueryKey } from '../lib/api.ts'
import { NoAppAccess } from './NoAccess.tsx'

const nav: { to: string; label: string; area: Area; icon: IconName; end?: boolean }[] = [
  { to: '/', label: 'Home', area: 'dashboard', icon: 'home', end: true },
  { to: '/orders', label: 'Orders', area: 'orders', icon: 'orders' },
  { to: '/products', label: 'Products', area: 'products', icon: 'products' },
  { to: '/otp-requests', label: 'OTP requests', area: 'otp', icon: 'otp' },
  { to: '/settings', label: 'Settings', area: 'settings', icon: 'settings' },
]

const contentNav: { to: string; label: string; icon: IconName }[] = [
  { to: '/content/banners', label: 'Banners', icon: 'content' },
  { to: '/content/homepage', label: 'Homepage', icon: 'homepage' },
  { to: '/content/pages', label: 'Pages', icon: 'pages' },
  { to: '/content/blog', label: 'Blog', icon: 'blog' },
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
  if (!homePath(me.data)) {
    return <NoAppAccess name={me.data.name} />
  }
  const user = me.data
  const sections: ShellNavSection[] = [{ id: 'main', items: nav.filter((item) => canUse(user, item.area)) }]
  if (canUse(user, 'content')) sections.push({ id: 'content', label: 'Content', items: contentNav })
  if (canUse(user, 'developer')) sections.push({ id: 'developer', label: 'Developer', items: developerNav })

  return (
    <AppShell
      appName="Website admin"
      navLabel="Main"
      sections={sections}
      user={{ name: user.name, role: roleLabel(user.role) }}
      onLogout={() => signOut.mutate()}
      loggingOut={signOut.isPending}
      notifications={user.role === 'DEVELOPER' ? 'developer' : user.role === 'OWNER' ? 'owner' : undefined}
    >
      <Outlet />
    </AppShell>
  )
}
