import { request } from './api.ts'

export type SecretView = { isSet: boolean; masked: string | null; fromEnv: boolean }
export type ChallengeStatus = 'pending' | 'awaiting_confirm' | 'verified' | 'denied' | 'failed' | 'expired' | 'mismatch'

export type WhatsAppAdmin = {
  settings: {
    enabled: boolean
    businessNumber: string | null
    phoneNumberId: string | null
    wabaId: string | null
    verifyToken: string | null
    replyEnabled: boolean
    replyText: string
    accessToken: SecretView
    appSecret: SecretView
    fromEnv: { accessToken: boolean; appSecret: boolean; phoneNumberId: boolean; verifyToken: boolean }
    secretKeySet: boolean
    undecryptable: string[]
  }
  status: { configured: boolean; loginAvailable: boolean; webhookUrl: string; lastWebhookAt: string | null; ignoredMessages: number }
  counts: { today: number; month: number; verifiedToday: number; verifiedMonth: number }
  log: { id: string; phone: string; createdAt: string; status: ChallengeStatus; verifiedAt: string | null }[]
}

export type WhatsAppChanges = Partial<{
  enabled: boolean
  businessNumber: string | null
  phoneNumberId: string | null
  wabaId: string | null
  verifyToken: string | null
  accessToken: string | null
  appSecret: string | null
  replyEnabled: boolean
  replyText: string | null
}>

export type TestResult = { ok: true; displayNumber: string | null; verifiedName: string | null; qualityRating: string | null } | { ok: false; error: string }

export const whatsappQueryKey = ['whatsapp-admin']
export const fetchWhatsApp = () => request<WhatsAppAdmin>('GET', '/whatsapp')
export const saveWhatsApp = (changes: WhatsAppChanges) => request<{ ok: true }>('PUT', '/whatsapp', changes)
export const testWhatsApp = () => request<TestResult>('POST', '/whatsapp/test')

/** 24 random bytes as hex, made in the browser. */
export function generateVerifyToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(24))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}
