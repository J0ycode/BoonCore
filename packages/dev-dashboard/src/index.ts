import type { ShellNavItem } from '@boon/ui'
export { DevDashboardProvider, type DevRequest } from './api.tsx'
export { APP_FILTERS, APPS, devQuery, parseAppFilter, type AppFilter, type AppTag } from './dev.ts'
export { DevApiPage } from './pages/ApiPage.tsx'
export { DevErrorsPage } from './pages/ErrorsPage.tsx'
export { DevOverviewPage } from './pages/OverviewPage.tsx'
export { DevPageSpeedPage } from './pages/PageSpeedPage.tsx'
export { DevServerPage } from './pages/ServerPage.tsx'
export { DevSystemsPage } from './pages/SystemsPage.tsx'

/** Developer menu shared by admin and ops; paths are under /developer in both apps. */
export const developerNav: ShellNavItem[] = [
  { to: '/developer', label: 'Overview', icon: 'reports', end: true },
  { to: '/developer/systems', label: 'Systems', icon: 'users' },
  { to: '/developer/page-speed', label: 'Page speed', icon: 'search' },
  { to: '/developer/api', label: 'API', icon: 'transfer' },
  { to: '/developer/server', label: 'Server & database', icon: 'settings' },
  { to: '/developer/errors', label: 'Errors', icon: 'alert' },
]
