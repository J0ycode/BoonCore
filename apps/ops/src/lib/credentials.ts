import { request } from './api.ts'
import type { SealedBlob } from './vaultCrypto.ts'

export type SettingKind = 'text' | 'secret' | 'bool' | 'port' | 'cashfreeEnv' | 'phone' | 'url' | 'email' | 'verification' | 'languages'
export type SettingGroup = 'cashfree' | 'smtp' | 'whatsapp' | 'sms' | 'brand' | 'google' | 'r2'

/** As returned by the API: secrets never carry `value`, only `masked`. */
export type ServiceSetting = {
  key: string
  group: SettingGroup
  label: string
  kind: SettingKind
  env: string
  secret: boolean
  isSet: boolean
  source: 'database' | 'environment' | null
  value: string | null
  masked: string | null
}

export const SETTING_GROUPS: { id: SettingGroup; title: string; subtitle: string; test?: 'cashfree' | 'smtp' }[] = [
  { id: 'cashfree', title: 'Cashfree payments', subtitle: 'Keys from the Cashfree dashboard. Changes apply to checkout at once.', test: 'cashfree' },
  {
    id: 'smtp',
    title: 'Email (SMTP)',
    subtitle:
      'Staff emails (daily summary) and customer login codes; customers get no order emails. Gmail: host smtp.gmail.com, port 465, TLS on, username = the Gmail address, password = a Google App Password (Google account › Security › 2-Step Verification › App passwords). Leave the host unset to log emails instead of sending.',
    test: 'smtp',
  },
  { id: 'whatsapp', title: 'WhatsApp', subtitle: 'The number on the shop chat button. Cloud API fields are stored for later use.' },
  { id: 'sms', title: 'SMS', subtitle: 'Stored for a future SMS provider; not used yet.' },
  {
    id: 'google',
    title: 'Google sign-in (customers)',
    subtitle: 'OAuth client from Google Cloud Console › APIs & Services › Credentials (type: Web application). "Continue with Google" shows on the shop once both are set.',
  },
  {
    id: 'r2',
    title: 'Cloudflare R2 backups',
    subtitle: 'An R2 API token with Object Read & Write on one bucket. Nightly backups stay off until all four are set; see Backups.',
  },
  {
    id: 'brand',
    title: 'Brand & SEO',
    subtitle: 'Search engine verification, social profiles and contact details shown to Google. The phone number comes from Store settings.',
  },
]

/** One line describing a setting without revealing a secret: "set, ends 1234 · from database". */
export function settingSummary(s: Pick<ServiceSetting, 'secret' | 'isSet' | 'source' | 'value' | 'masked'>): string {
  if (!s.isSet) return 'Not set'
  const shown = s.secret ? (s.masked ?? 'set') : (s.value ?? '')
  return `${shown} · from ${s.source === 'database' ? 'database' : 'environment'}`
}

export const settingsQueryKey = ['ops', 'settings'] as const
export const fetchSettings = async () => (await request<{ settings: ServiceSetting[] }>('GET', '/ops/settings')).settings
/** null clears the database value so the server's env var applies again. */
export const saveSettings = async (currentPassword: string, values: Record<string, string | null>) =>
  (await request<{ settings: ServiceSetting[] }>('PUT', '/ops/settings', { currentPassword, values })).settings
/** Sends a real email; with no address the API uses the signed-in staff member's email. */
export const sendTestEmail = (to?: string) => request<{ ok: boolean; message: string }>('POST', '/ops/settings/test-email', to ? { to } : {})
/** Must be added to the Google OAuth client's authorised redirect URIs. */
export const fetchGoogleRedirectUri = async () => (await request<{ googleRedirectUri: string }>('GET', '/ops/settings')).googleRedirectUri
export const testConnection = (service: 'cashfree' | 'smtp') =>
  request<{ ok: boolean; message: string }>('POST', `/ops/settings/test/${service}`)

export type VaultMeta = { salt: string; iterations: number; verifier: SealedBlob; updatedAt: string }
export type VaultRecord = SealedBlob & { id: number; createdAt: string; updatedAt: string }
export type VaultData = { vault: VaultMeta | null; entries: VaultRecord[] }
export type VaultKeyInput = { salt: string; iterations: number; verifier: SealedBlob }

export const vaultQueryKey = ['ops', 'vault'] as const
export const fetchVault = () => request<VaultData>('GET', '/ops/vault')
export const setupVault = (input: VaultKeyInput) => request<VaultData>('POST', '/ops/vault/setup', input)
export const rekeyVault = (input: VaultKeyInput & { entries: (SealedBlob & { id: number })[] }) =>
  request<VaultData>('PUT', '/ops/vault/passphrase', input)
export const createVaultEntry = async (blob: SealedBlob) =>
  (await request<{ entry: VaultRecord }>('POST', '/ops/vault/entries', blob)).entry
export const updateVaultEntry = async (id: number, blob: SealedBlob) =>
  (await request<{ entry: VaultRecord }>('PUT', `/ops/vault/entries/${id}`, blob)).entry
export const deleteVaultEntry = (id: number) => request<void>('DELETE', `/ops/vault/entries/${id}`)

export type AuditRow = {
  id: number
  action: string
  targetType: string
  targetId: string | null
  fields: string[]
  ip: string | null
  createdAt: string
  actor: { id: number; name: string } | null
}
export const fetchAudit = (page: number) =>
  request<{ entries: AuditRow[]; total: number; page: number; pageSize: number }>('GET', `/ops/audit?page=${page}`)

export const signOutStaff = (id: number) => request<void>('POST', `/ops/staff/${id}/sign-out`)
export const signOutCustomer = (id: number) => request<void>('POST', `/ops/customers/${id}/sign-out`)
export const updateCustomer = (id: number, input: { name?: string; phone?: string; email?: string; currentPassword?: string }) =>
  request<unknown>('PATCH', `/ops/customers/${id}`, input)
