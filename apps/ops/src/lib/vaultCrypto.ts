/**
 * Zero-knowledge vault crypto, browser only (WebCrypto). The key is derived from the vault passphrase with
 * PBKDF2-SHA256 and never leaves the page; the server only ever receives ciphertext, IVs, the salt and iteration count.
 */

export const VAULT_ITERATIONS = 600_000
/** Encrypted with the vault key and stored as the verifier: decrypting it proves the passphrase is right. */
const VERIFIER_TEXT = 'boon-baby-vault-v1'

export type SealedBlob = { ciphertext: string; iv: string }
export type VaultFields = { title: string; url: string; username: string; password: string; notes: string }

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export function toBase64(bytes: Uint8Array) {
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary)
}
export const fromBase64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))

/** A fresh random 16-byte salt, base64. */
export const newSalt = () => toBase64(crypto.getRandomValues(new Uint8Array(16)))

/** PBKDF2-SHA256 → non-extractable AES-GCM 256 key. */
export async function deriveVaultKey(passphrase: string, salt: string, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: fromBase64(salt), iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

/** AES-GCM with a random 12-byte IV per call. */
export async function sealText(key: CryptoKey, text: string): Promise<SealedBlob> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(text)))
  return { ciphertext: toBase64(ciphertext), iv: toBase64(iv) }
}

/** Throws when the key is wrong or the blob was altered. */
export async function openText(key: CryptoKey, blob: SealedBlob): Promise<string> {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(blob.iv) }, key, fromBase64(blob.ciphertext))
  return decoder.decode(plain)
}

export const sealEntry = (key: CryptoKey, fields: VaultFields) => sealText(key, JSON.stringify(fields))

export async function openEntry(key: CryptoKey, blob: SealedBlob): Promise<VaultFields> {
  const data = JSON.parse(await openText(key, blob)) as Partial<VaultFields>
  const str = (v: unknown) => (typeof v === 'string' ? v : '')
  return { title: str(data.title), url: str(data.url), username: str(data.username), password: str(data.password), notes: str(data.notes) }
}

export const makeVerifier = (key: CryptoKey) => sealText(key, VERIFIER_TEXT)

/** True when `key` decrypts the verifier, i.e. the passphrase is correct. */
export async function checkVerifier(key: CryptoKey, verifier: SealedBlob): Promise<boolean> {
  try {
    return (await openText(key, verifier)) === VERIFIER_TEXT
  } catch {
    return false
  }
}
