import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Outlet } from 'react-router'
import { AuthLayout, Button, Icon } from '@boon/ui'
import { fetchMe, logout, meQueryKey, type StaffUser } from '../lib/api.ts'

/** Full-screen notice for a signed-in role that cannot use this app at all. */
export function NoAppAccess({ name }: { name: string }) {
  const queryClient = useQueryClient()
  const signOut = useMutation({
    mutationFn: logout,
    onSettled: () => {
      queryClient.clear()
      queryClient.setQueryData(meQueryKey, null)
    },
  })
  return (
    <AuthLayout appName="Boon Baby staff" title="You don't have access to this app">
      <p className="text-center text-sm text-ink/70">Signed in as {name}. Ask the owner if you need access.</p>
      <Button variant="primary" size="lg" className="mt-6 w-full" onClick={() => signOut.mutate()} loading={signOut.isPending} loadingLabel="Logging out…">
        Log out
      </Button>
    </AuthLayout>
  )
}

/** Shown inside the layout when the signed-in role cannot use the page at this URL. */
export function NoPageAccess() {
  return (
    <div className="mx-auto flex max-w-6xl flex-col items-center rounded-xl border border-line bg-surface px-6 py-12 text-center shadow-card">
      <span className="mb-4 inline-flex size-12 items-center justify-center rounded-full bg-mist text-ink/50" aria-hidden="true">
        <Icon name="key" className="size-6" />
      </span>
      <h1 className="text-xl font-semibold">You don't have access to this page</h1>
      <p className="mt-1 text-sm text-ink/60">Use the menu to open a page you can use.</p>
    </div>
  )
}

/** Layout route: renders its child routes only when `allowed` passes for the signed-in user (loaded by Layout). */
export function RequireAccess({ allowed }: { allowed: (user: StaffUser) => boolean }) {
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe })
  return me.data && allowed(me.data) ? <Outlet /> : <NoPageAccess />
}
