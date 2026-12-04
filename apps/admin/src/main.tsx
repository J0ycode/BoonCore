import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router'
import { registerSW } from 'virtual:pwa-register'
import { PwaStatus, StagingBanner, badgesKey } from '@boon/ui'
import { startPwa } from '@boon/ui/pwa'
import { ensureTabSession } from '@boon/ui/tab-session'
import { DevDashboardProvider, type DevRequest } from '@boon/dev-dashboard/provider'
import './index.css'
import { isUnauthorized, meQueryKey, request } from './lib/api.ts'
import { router } from './router.tsx'

/** Any 401 means the staff session is gone: clear it so the auth guard sends the user to login. */
const onError = (err: unknown) => {
  if (isUnauthorized(err)) queryClient.setQueryData(meQueryKey, null)
}

const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError }),
  // Any change may clear or add waiting work, so the nav badges refetch after every successful mutation.
  mutationCache: new MutationCache({ onError, onSuccess: () => void queryClient.invalidateQueries({ queryKey: badgesKey }) }),
  defaultOptions: { queries: { staleTime: 30_000, retry: (count, err) => !isUnauthorized(err) && count < 1 } },
})

/** Developer dashboard reads go through this app's client, so a 401 is handled like any other request. */
const devRequest: DevRequest = (path) => request('GET', path)

// Staff are signed out once every tab of the app has closed; the app loads after that check.
void ensureTabSession(() => request('POST', '/auth/end-tab-session')).then(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <DevDashboardProvider request={devRequest}>
          <RouterProvider router={router} />
          <StagingBanner />
          <PwaStatus />
        </DevDashboardProvider>
      </QueryClientProvider>
    </StrictMode>,
  ),
)

// New versions apply by themselves, waiting while a form shows unsaved input.
startPwa(registerSW, window, { router })

// Web Vitals reporting loads after first render in its own chunk; the matches still describe the landing page.
const landing = router.state.matches
// Best-effort: a failed chunk load must not surface as an error for staff.
void import('@boon/ui/rum')
  .then(({ startRum }) => startRum({ app: 'admin', matches: landing, sample: import.meta.env.VITE_RUM_SAMPLE as string | undefined }))
  .catch(() => undefined)
