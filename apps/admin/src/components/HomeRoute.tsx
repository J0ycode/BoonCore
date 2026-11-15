import { useQuery } from '@tanstack/react-query'
import { Navigate } from 'react-router'
import { canUse, homePath } from '../lib/access.ts'
import { fetchMe, meQueryKey } from '../lib/api.ts'
import { DashboardPage } from '../pages/DashboardPage.tsx'
import { NoPageAccess } from './NoAccess.tsx'

/** The index route: the dashboard for full-access roles, otherwise the first page the role may use. */
export function HomeRoute() {
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe })
  if (!me.data) return <NoPageAccess />
  if (canUse(me.data, 'dashboard')) return <DashboardPage />
  const home = homePath(me.data)
  return home ? <Navigate to={home} replace /> : <NoPageAccess />
}
