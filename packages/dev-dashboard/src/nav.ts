import type { ShellNavItem } from '@boon/ui'

/** Developer menu shared by admin and ops; paths are under /developer in both apps. Its own entry so the shells do not pull in the pages. */
export const developerNav: ShellNavItem[] = [
  { to: '/developer', label: 'Overview', icon: 'reports', end: true },
  { to: '/developer/systems', label: 'Systems', icon: 'users' },
  { to: '/developer/page-speed', label: 'Page speed', icon: 'search' },
  { to: '/developer/api', label: 'API', icon: 'transfer' },
  { to: '/developer/server', label: 'Server & database', icon: 'settings' },
  { to: '/developer/errors', label: 'Errors', icon: 'alert' },
]
