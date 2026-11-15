import { describe, expect, it } from 'vitest'
import { settingSummary } from './credentials.ts'
import { checkVerifier, deriveVaultKey, makeVerifier, newSalt, openEntry, openText, sealEntry } from './vaultCrypto.ts'

describe('settingSummary', () => {
  it('never shows a secret, only the masked hint and source', () => {
    expect(settingSummary({ secret: true, isSet: true, source: 'database', value: null, masked: 'set, ends 1234' })).toBe(
      'set, ends 1234 · from database',
    )
    expect(settingSummary({ secret: true, isSet: true, source: 'environment', value: 'leaked', masked: null })).toBe(
      'set · from environment',
    )
    expect(settingSummary({ secret: false, isSet: true, source: 'environment', value: 'smtp.test', masked: null })).toBe(
      'smtp.test · from environment',
    )
    expect(settingSummary({ secret: true, isSet: false, source: null, value: null, masked: null })).toBe('Not set')
  })
})

describe('vault crypto', () => {
  // Fewer iterations keep the test fast; the app always uses VAULT_ITERATIONS (600,000).
  const iterations = 1000

  it('derives, encrypts and decrypts; a wrong passphrase fails', async () => {
    const salt = newSalt()
    const key = await deriveVaultKey('correct horse battery', salt, iterations)
    const fields = { title: 'Bluehost', url: 'https://bluehost.com', username: 'owner', password: 'p@ss', notes: '' }
    const blob = await sealEntry(key, fields)
    expect(blob.ciphertext).not.toContain('Bluehost')
    expect(await openEntry(key, blob)).toEqual(fields)

    const verifier = await makeVerifier(key)
    expect(await checkVerifier(key, verifier)).toBe(true)
    const wrong = await deriveVaultKey('wrong passphrase', salt, iterations)
    expect(await checkVerifier(wrong, verifier)).toBe(false)
    await expect(openText(wrong, blob)).rejects.toThrow()
  })

  it('uses a fresh IV for every encryption', async () => {
    const key = await deriveVaultKey('pass', newSalt(), iterations)
    const fields = { title: 'a', url: '', username: '', password: '', notes: '' }
    const [a, b] = await Promise.all([sealEntry(key, fields), sealEntry(key, fields)])
    expect(a.iv).not.toBe(b.iv)
    expect(a.ciphertext).not.toBe(b.ciphertext)
  })
})
