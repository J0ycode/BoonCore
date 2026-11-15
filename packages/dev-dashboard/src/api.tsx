import { createContext, useContext, type ReactNode } from 'react'

/**
 * GET against /api/admin<path>, supplied by the host app so its own session handling (401 to login, ApiError) applies.
 * Kept generic over the response type because each developer endpoint returns a different shape.
 */
export type DevRequest = <T>(path: string) => Promise<T>

const DevRequestContext = createContext<DevRequest | null>(null)

export function DevDashboardProvider({ request, children }: { request: DevRequest; children: ReactNode }) {
  return <DevRequestContext.Provider value={request}>{children}</DevRequestContext.Provider>
}

export function useDevRequest(): DevRequest {
  const request = useContext(DevRequestContext)
  if (!request) throw new Error('Developer pages must be rendered inside <DevDashboardProvider>')
  return request
}
