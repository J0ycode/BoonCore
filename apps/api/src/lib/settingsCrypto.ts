import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export type Sealed = { ciphertext: string; iv: string; authTag: string };

/** Parses SETTINGS_ENCRYPTION_KEY: base64 of exactly 32 bytes. Returns null when unset; throws when malformed. */
export function settingsKey(raw = process.env.SETTINGS_ENCRYPTION_KEY): Buffer | null {
  const value = raw?.trim();
  if (!value) return null;
  const key = Buffer.from(value, "base64");
  if (key.length !== 32 || key.toString("base64") !== value) {
    throw new Error("SETTINGS_ENCRYPTION_KEY must be 32 random bytes in base64 (44 characters)");
  }
  return key;
}

/** AES-256-GCM with a random 12-byte IV. `aad` (the setting key) binds the ciphertext to its row, so rows cannot be swapped. */
export function seal(plaintext: string, key: Buffer, aad: string): Sealed {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return { ciphertext: ciphertext.toString("base64"), iv: iv.toString("base64"), authTag: cipher.getAuthTag().toString("base64") };
}

/** Throws when the key is wrong or the ciphertext, IV, tag or `aad` were altered. */
export function open(sealed: Sealed, key: Buffer, aad: string): string {
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(sealed.iv, "base64"));
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(Buffer.from(sealed.authTag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(sealed.ciphertext, "base64")), decipher.final()]).toString("utf8");
}
