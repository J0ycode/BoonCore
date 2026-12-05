import { otpLoginEnabled } from "../../lib/config.js";
import { Prisma } from "../../generated/prisma/client.js";
import { mainPrisma, prisma } from "../../lib/prisma.js";
import { setting } from "../../lib/serviceSettings.js";
import { open, seal, type Sealed } from "../../lib/settingsCrypto.js";
import { HttpError } from "../../middleware/error.js";

export const DEFAULT_REPLY_TEXT = "You're logged in to Boon Baby ✅";
export const EXPIRED_REPLY_TEXT = "Code expired, please try again on the website";
const SECRETS = ["accessToken", "appSecret"] as const;
export type SecretName = (typeof SECRETS)[number];

/** Parses WHATSAPP_SECRET_KEY (base64 of 32 bytes). Null when unset; throws when malformed. */
export function whatsappKey(raw = process.env.WHATSAPP_SECRET_KEY): Buffer | null {
  const value = raw?.trim();
  if (!value) return null;
  const key = Buffer.from(value, "base64");
  if (key.length !== 32 || key.toString("base64") !== value) {
    throw new Error("WHATSAPP_SECRET_KEY must be 32 random bytes in base64 (44 characters)");
  }
  return key;
}

export const sealSecret = (name: SecretName, value: string, key: Buffer) => seal(value, key, `whatsapp.${name}`);
export const openSecret = (name: SecretName, sealed: Sealed, key: Buffer) => open(sealed, key, `whatsapp.${name}`);

const isSealed = (v: unknown): v is Sealed =>
  typeof v === "object" && v !== null && ["ciphertext", "iv", "authTag"].every((k) => typeof (v as Record<string, unknown>)[k] === "string");

type Row = Awaited<ReturnType<typeof readRow>>;
const readRow = (client = mainPrisma) => client.whatsAppConfig.findUnique({ where: { id: 1 } });

export type WhatsAppConfig = {
  enabled: boolean;
  businessNumber: string | null;
  phoneNumberId: string | null;
  wabaId: string | null;
  verifyToken: string | null;
  accessToken: string | null;
  appSecret: string | null;
  replyEnabled: boolean;
  replyText: string;
  lastWebhookAt: Date | null;
  ignoredMessages: number;
  /** Which values come from env vars (they override the database). */
  fromEnv: { accessToken: boolean; appSecret: boolean; phoneNumberId: boolean; verifyToken: boolean };
  /** A stored secret exists but cannot be decrypted (key missing or wrong). */
  undecryptable: SecretName[];
};

const env = (name: string) => process.env[name]?.trim() || null;

function decrypt(row: Row, name: SecretName, undecryptable: SecretName[]): string | null {
  const sealed = row?.[name];
  if (!isSealed(sealed)) return null;
  try {
    const key = whatsappKey();
    if (key) return openSecret(name, sealed, key);
  } catch {
    // Wrong or malformed key: reported on the admin page, treated as unset.
  }
  undecryptable.push(name);
  return null;
}

function build(row: Row): WhatsAppConfig {
  const undecryptable: SecretName[] = [];
  const dbAccess = decrypt(row, "accessToken", undecryptable);
  const dbSecret = decrypt(row, "appSecret", undecryptable);
  const number = setting("whatsapp.number")?.replace(/\D/g, "") || null;
  return {
    enabled: row?.enabled ?? false,
    businessNumber: number,
    phoneNumberId: env("WHATSAPP_PHONE_NUMBER_ID") ?? row?.phoneNumberId ?? null,
    wabaId: row?.wabaId ?? null,
    verifyToken: env("WHATSAPP_VERIFY_TOKEN") ?? row?.verifyToken ?? null,
    accessToken: env("WHATSAPP_ACCESS_TOKEN") ?? dbAccess,
    appSecret: env("WHATSAPP_APP_SECRET") ?? dbSecret,
    replyEnabled: row?.replyEnabled ?? true,
    replyText: row?.replyText || DEFAULT_REPLY_TEXT,
    lastWebhookAt: row?.lastWebhookAt ?? null,
    ignoredMessages: row?.ignoredMessages ?? 0,
    fromEnv: {
      accessToken: Boolean(env("WHATSAPP_ACCESS_TOKEN")),
      appSecret: Boolean(env("WHATSAPP_APP_SECRET")),
      phoneNumberId: Boolean(env("WHATSAPP_PHONE_NUMBER_ID")),
      verifyToken: Boolean(env("WHATSAPP_VERIFY_TOKEN")),
    },
    undecryptable,
  };
}

const TTL_MS = 30_000;
let cached: WhatsAppConfig | null = null;
let loadedAt = 0;

/** Current config, read from the database at most every 30 s (saves refresh it at once). */
export async function getConfig(): Promise<WhatsAppConfig> {
  if (!cached || Date.now() - loadedAt > TTL_MS) {
    cached = build(await readRow());
    loadedAt = Date.now();
  }
  return cached;
}

/** Synchronous view for the public settings; null until first loaded (then refreshed in the background). */
export function cachedConfig(): WhatsAppConfig | null {
  if (!cached || Date.now() - loadedAt > TTL_MS) {
    loadedAt = Date.now();
    getConfig().catch((err: unknown) => console.error("WhatsApp config load failed:", err instanceof Error ? err.message : err));
  }
  return cached;
}

export function resetConfigCache() {
  cached = null;
  loadedAt = 0;
}

/** Webhook can be verified and messages trusted. */
export const webhookReady = (c: WhatsAppConfig) => Boolean(c.appSecret && c.verifyToken && c.phoneNumberId);
/** The shop may offer "Verify on WhatsApp". */
export const loginAvailable = (c: WhatsAppConfig | null) => Boolean(otpLoginEnabled() && c && c.enabled && c.businessNumber && webhookReady(c));

export type ConfigChanges = {
  enabled?: boolean;
  phoneNumberId?: string | null;
  wabaId?: string | null;
  verifyToken?: string | null;
  accessToken?: string | null;
  appSecret?: string | null;
  replyEnabled?: boolean;
  replyText?: string | null;
};

export async function saveConfig(changes: ConfigChanges) {
  const data: Prisma.WhatsAppConfigUncheckedCreateInput = { id: 1 };
  const { accessToken, appSecret, ...plain } = changes;
  Object.assign(data, plain);
  for (const [name, value] of [
    ["accessToken", accessToken],
    ["appSecret", appSecret],
  ] as const) {
    if (value === undefined) continue;
    if (value === null) {
      data[name] = Prisma.DbNull;
      continue;
    }
    const key = whatsappKey();
    if (!key) throw new HttpError(503, "WHATSAPP_SECRET_KEY is not set on the server, so secrets cannot be saved. Set the env vars instead.");
    data[name] = sealSecret(name, value, key);
  }
  const { id: _id, ...update } = data;
  await prisma.whatsAppConfig.upsert({ where: { id: 1 }, create: data, update });
  resetConfigCache();
}

export async function touchWebhook(ignored = 0) {
  await prisma.whatsAppConfig.upsert({
    where: { id: 1 },
    create: { id: 1, lastWebhookAt: new Date(), ignoredMessages: ignored },
    update: { lastWebhookAt: new Date(), ...(ignored > 0 && { ignoredMessages: { increment: ignored } }) },
  });
  if (cached) {
    cached.lastWebhookAt = new Date();
    cached.ignoredMessages += ignored;
  }
}
