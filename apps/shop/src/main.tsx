import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router'
import { registerSW } from 'virtual:pwa-register'
import { startPwa } from '@boon/ui/pwa'
import { StagingBanner } from '@boon/ui/staging'
import { PwaStatus } from './components/PwaStatus.tsx'
import './index.css'
import { router } from './router.tsx'

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 60_000, retry: 1 } },
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <StagingBanner />
      <PwaStatus />
    </QueryClientProvider>
  </StrictMode>,
)

// New versions apply by themselves, never during checkout or payment, nor while a field shows unsaved input.
startPwa(registerSW, window, { router, busy: () => window.location.pathname.startsWith('/checkout') })

// Web Vitals reporting loads after first render in its own chunk; the matches still describe the landing page.
const landing = router.state.matches
// Best-effort: a failed chunk load must not surface as an error for the visitor.
void import('@boon/ui/rum')
  .then(({ startRum }) => startRum({ app: 'shop', matches: landing, sample: import.meta.env.VITE_RUM_SAMPLE as string | undefined }))
  .catch(() => undefined)
