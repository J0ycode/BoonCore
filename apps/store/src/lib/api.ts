import { signOutPushEndpoint } from '@boon/ui'

export type StaffRole = 'DEVELOPER' | 'OWNER' | 'STORE_STAFF' | 'STAFF'
/** allowedLocationIds: shops a STAFF member may use; null means every location. */
export type StaffUser = {
  id: number | string
  name: string
  username: string
  role: StaffRole
  canSendOtp: boolean
  allowedLocationIds: number[] | null
}

export type OtpRequest = {
  id: number | string
  name: string
  phone: string
  otp: string
  createdAt: string
  expiresAt: string
  sentAt: string | null
  waLink: string
}

export class ApiError extends Error {
  status: number
  retryAfterSeconds?: number
  constructor(status: number, message: string, retryAfterSeconds?: number) {
    super(message)
    this.status = status
    this.retryAfterSeconds = retryAfterSeconds
  }
}

/** Calls /api/admin<path>. A FormData body is sent as multipart (the browser sets the boundary); anything else as JSON. */
export async function request<T>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<T> {
  const isForm = body instanceof FormData
  const res = await fetch(`/api/admin${path}`, {
    method,
    credentials: 'same-origin',
    headers: body === undefined || isForm ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  })
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string; retryAfterSeconds?: number } | null
    throw new ApiError(res.status, data?.error ?? res.statusText, data?.retryAfterSeconds)
  }
  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

export const isUnauthorized = (err: unknown) => err instanceof ApiError && err.status === 401

/** Current staff user, or null when the session is missing or expired. */
export async function fetchMe(): Promise<StaffUser | null> {
  try {
    return (await request<{ user: StaffUser }>('GET', '/auth/me')).user
  } catch (err) {
    if (isUnauthorized(err)) return null
    throw err
  }
}

export const login = async (username: string, password: string) =>
  (await request<{ user: StaffUser }>('POST', '/auth/login', { username, password })).user

// A computer sends its push endpoint so its notifications stop on sign-out; a phone keeps them.
export const logout = async () => request<void>('POST', '/auth/logout', { pushEndpoint: (await signOutPushEndpoint()) ?? undefined })

export const fetchOtpRequests = async () =>
  (await request<{ requests: OtpRequest[] }>('GET', '/otp-requests')).requests

export const markOtpSent = (id: OtpRequest['id']) =>
  request<void>('POST', `/otp-requests/${encodeURIComponent(String(id))}/mark-sent`)

export const meQueryKey = ['admin', 'me'] as const

export const changePassword = (currentPassword: string, newPassword: string) =>
  request<void>('POST', '/auth/password', { currentPassword, newPassword })
