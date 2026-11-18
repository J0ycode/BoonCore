import { HttpError } from "../middleware/error.js";
import { isTestMode, mainPrisma, prisma } from "./prisma.js";
import { open, seal, settingsKey } from "./settingsCrypto.js";

type Kind = "text" | "secret" | "bool" | "port" | "cashfreeEnv" | "phone" | "url" | "email" | "verification" | "languages";
type Def = {
  env: readonly string[];
  kind: Kind;
  group: "cashfree" | "smtp" | "whatsapp" | "sms" | "brand" | "google" | "r2";
  label: string;
  /** For "url" settings: the only hosts accepted. */
  hosts?: readonly string[];
};

/** Every editable service setting. A database row overrides the env vars, which keep working as before. */
export const SERVICE_SETTINGS = {
  "cashfree.appId": { env: ["CASHFREE_APP_ID"], kind: "text", group: "cashfree", label: "App ID" },
  "cashfree.secretKey": { env: ["CASHFREE_SECRET_KEY"], kind: "secret", group: "cashfree", label: "Secret key" },
  "cashfree.env": { env: ["CASHFREE_ENV"], kind: "cashfreeEnv", group: "cashfree", label: "Environment" },
  "cashfree.allowSandboxInProduction": {
    env: ["CASHFREE_ALLOW_SANDBOX_IN_PRODUCTION"],
    kind: "bool",
    group: "cashfree",
    label: "Allow sandbox on the live server",
  },
  "smtp.host": { env: ["SMTP_HOST"], kind: "text", group: "smtp", label: "Host (Gmail: smtp.gmail.com)" },
  "smtp.port": { env: ["SMTP_PORT"], kind: "port", group: "smtp", label: "Port (Gmail: 465)" },
  "smtp.user": { env: ["SMTP_USER"], kind: "text", group: "smtp", label: "Username (Gmail: the full Gmail address)" },
  "smtp.password": { env: ["SMTP_PASS"], kind: "secret", group: "smtp", label: "Password (Gmail: a 16-letter App Password, not the account password)" },
  "smtp.secure": { env: ["SMTP_SECURE"], kind: "bool", group: "smtp", label: "Use TLS from the start (port 465; Gmail: on)" },
  "smtp.from": { env: ["MAIL_FROM"], kind: "text", group: "smtp", label: "From address (e.g. Boon Baby <the Gmail address>; empty uses the username)" },
  "whatsapp.number": {
    env: ["WHATSAPP_NUMBER", "VITE_WHATSAPP_NUMBER"],
    kind: "phone",
    group: "whatsapp",
    label: "Business number (shown on the shop)",
  },
  "whatsapp.cloudToken": { env: ["WHATSAPP_CLOUD_API_TOKEN"], kind: "secret", group: "whatsapp", label: "Cloud API token" },
  "whatsapp.phoneNumberId": { env: ["WHATSAPP_PHONE_NUMBER_ID"], kind: "text", group: "whatsapp", label: "Cloud API phone number ID" },
  "sms.apiKey": { env: ["SMS_API_KEY"], kind: "secret", group: "sms", label: "SMS provider API key" },
  "seo.googleSiteVerification": {
    env: ["SEO_GOOGLE_SITE_VERIFICATION"],
    kind: "verification",
    group: "brand",
    label: "Google Search Console verification token",
  },
  "seo.bingSiteVerification": { env: ["SEO_BING_SITE_VERIFICATION"], kind: "verification", group: "brand", label: "Bing Webmaster verification token" },
  "social.instagram": { env: ["SOCIAL_INSTAGRAM"], kind: "url", group: "brand", label: "Instagram profile URL", hosts: ["instagram.com", "www.instagram.com"] },
  "social.facebook": { env: ["SOCIAL_FACEBOOK"], kind: "url", group: "brand", label: "Facebook page URL", hosts: ["facebook.com", "www.facebook.com"] },
  "social.youtube": { env: ["SOCIAL_YOUTUBE"], kind: "url", group: "brand", label: "YouTube channel URL", hosts: ["youtube.com", "www.youtube.com"] },
  "social.x": { env: ["SOCIAL_X"], kind: "url", group: "brand", label: "X (Twitter) profile URL", hosts: ["x.com", "www.x.com", "twitter.com", "www.twitter.com"] },
  "social.linkedin": { env: ["SOCIAL_LINKEDIN"], kind: "url", group: "brand", label: "LinkedIn page URL", hosts: ["linkedin.com", "www.linkedin.com", "in.linkedin.com"] },
  "social.whatsappChannel": {
    env: ["SOCIAL_WHATSAPP_CHANNEL"],
    kind: "url",
    group: "brand",
    label: "WhatsApp channel URL",
    hosts: ["whatsapp.com", "www.whatsapp.com"],
  },
  "brand.email": { env: ["BRAND_EMAIL"], kind: "email", group: "brand", label: "Customer service email" },
  "brand.address": { env: ["BRAND_ADDRESS"], kind: "text", group: "brand", label: "Business address (street, city, PIN)" },
  "brand.languages": { env: ["BRAND_LANGUAGES"], kind: "languages", group: "brand", label: "Support languages (en, hi)" },
  "seo.homeTitle": { env: ["SEO_HOME_TITLE"], kind: "text", group: "brand", label: "Homepage title in Google (about 50–60 characters)" },
  "seo.homeDescription": { env: ["SEO_HOME_DESCRIPTION"], kind: "text", group: "brand", label: "Homepage description in Google (about 120–160 characters)" },
  "seo.region": { env: ["SEO_REGION"], kind: "text", group: "brand", label: "Home state or region for local search (e.g. Kerala)" },
  "brand.openingHours": {
    env: ["BRAND_OPENING_HOURS"],
    kind: "text",
    group: "brand",
    label: "Shop opening hours for Google (e.g. Mo-Su 09:00-20:00, or Mo-Sa 09:00-20:00; Su 10:00-14:00)",
  },
  "google.clientId": { env: ["GOOGLE_CLIENT_ID"], kind: "text", group: "google", label: "OAuth client ID (…apps.googleusercontent.com)" },
  "google.clientSecret": { env: ["GOOGLE_CLIENT_SECRET"], kind: "secret", group: "google", label: "OAuth client secret" },
  "r2.accountId": { env: ["R2_ACCOUNT_ID"], kind: "text", group: "r2", label: "Cloudflare account ID" },
  "r2.accessKeyId": { env: ["R2_ACCESS_KEY_ID"], kind: "text", group: "r2", label: "R2 access key ID" },
  "r2.secretAccessKey": { env: ["R2_SECRET_ACCESS_KEY"], kind: "secret", group: "r2", label: "R2 secret access key" },
  "r2.bucket": { env: ["R2_BUCKET"], kind: "text", group: "r2", label: "Bucket name" },
} as const satisfies Record<string, Def>;

export type SettingKey = keyof typeof SERVICE_SETTINGS;
export const SETTING_KEYS = Object.keys(SERVICE_SETTINGS) as SettingKey[];
export type SettingSource = "database" | "environment" | null;
export type SettingChanges = Partial<Record<SettingKey, string | null>>;

/** Re-read from the database at most this often, so another API process picks up a save too. */
const TTL_MS = 60_000;
let cache = new Map<string, string>();
let loadedAt = 0;
let loading: Promise<void> | null = null;
let version = 0;

/** Bumped whenever the cached values may have changed; the mailer rebuilds its transport when it moves. */
export const settingsVersion = () => version;

export function requireSettingsKey(): Buffer {
  const key = settingsKey();
  if (!key) throw new Error("SETTINGS_ENCRYPTION_KEY is not set");
  return key;
}

/** Loads and decrypts every row. Throws when rows exist and the key is missing or wrong. */
export async function refreshServiceSettings() {
  // Always the live rows: the cache is shared by every request, test-mode ones included.
  const rows = await mainPrisma.serviceSetting.findMany();
  const next = new Map<string, string>();
  if (rows.length > 0) {
    const key = requireSettingsKey();
    for (const row of rows) next.set(row.key, open(row, key, row.key));
  }
  cache = next;
  loadedAt = Date.now();
  version += 1;
}

function refreshInBackground() {
  if (loading) return;
  loadedAt = Date.now();
  loading = refreshServiceSettings()
    .catch((err: unknown) => console.error("Service settings refresh failed:", err instanceof Error ? err.message : err))
    .finally(() => {
      loading = null;
    });
}

export type Lookup = (key: SettingKey) => string | undefined;

const envValue = (key: SettingKey) =>
  SERVICE_SETTINGS[key].env.map((name) => process.env[name]).find((v) => v !== undefined && v !== "");

/** The value in use: database setting if set, else the env var. Synchronous; serves the cache and refreshes it when stale. */
export function effective(key: SettingKey): { value: string | undefined; source: SettingSource } {
  if (Date.now() - loadedAt > TTL_MS) refreshInBackground();
  const db = cache.get(key);
  if (db !== undefined) return { value: db, source: "database" };
  const env = envValue(key);
  return { value: env, source: env === undefined ? null : "environment" };
}

export const setting: Lookup = (key) => effective(key).value;

/** A lookup with pending changes applied (null clears the database value), for validating a save before it happens. */
export const withChanges =
  (changes: SettingChanges): Lookup =>
  (key) => {
    if (!(key in changes)) return setting(key);
    return changes[key] ?? envValue(key);
  };

/** Writes the changes (null deletes the row) and reloads the cache so they apply at once. */
export async function saveServiceSettings(changes: SettingChanges, userId: number) {
  if (isTestMode()) throw new HttpError(403, "Test mode: service settings cannot be changed.");
  const key = requireSettingsKey();
  await prisma.$transaction(
    Object.entries(changes).map(([name, value]) =>
      value === null || value === undefined
        ? prisma.serviceSetting.deleteMany({ where: { key: name } })
        : prisma.serviceSetting.upsert({
            where: { key: name },
            create: { key: name, ...seal(value, key, name), updatedById: userId },
            update: { ...seal(value, key, name), updatedById: userId },
          }),
    ),
  );
  await refreshServiceSettings();
}

/** "set" plus the last 4 characters (only for secrets long enough that 4 characters reveal little). Never the whole secret. */
export function maskSecret(value: string | undefined): string | null {
  if (!value) return null;
  return value.length < 12 ? "set" : `set, ends ${value.slice(-4)}`;
}

/** Masked view of every setting for the ops page. */
export function describeSettings() {
  return SETTING_KEYS.map((key) => {
    const def: Def = SERVICE_SETTINGS[key];
    const { value, source } = effective(key);
    const secret = def.kind === "secret";
    return {
      key,
      group: def.group,
      label: def.label,
      kind: def.kind,
      env: def.env[0],
      secret,
      isSet: Boolean(value),
      source,
      value: secret ? null : (value ?? null),
      masked: secret ? maskSecret(value) : null,
    };
  });
}

/**
 * Startup rule. A malformed SETTINGS_ENCRYPTION_KEY always stops startup. With no stored settings the key is optional:
 * the API runs on env vars as before and saving a setting answers 503 until the key is added. Once settings are stored,
 * production refuses to start without the key or with the wrong one, because silently falling back to env values
 * would undo saved changes (for example rotated payment keys).
 */
export async function assertServiceSettings(production = process.env.NODE_ENV === "production") {
  const key = settingsKey();
  const stored = await prisma.serviceSetting.count();
  if (stored > 0 && !key) {
    const message = `${stored} stored service setting(s) need SETTINGS_ENCRYPTION_KEY`;
    if (production) throw new Error(message);
    console.warn(`${message}; using env values only`);
    loadedAt = Date.now();
    return;
  }
  try {
    await refreshServiceSettings();
  } catch (err) {
    if (production) throw new Error("Stored service settings cannot be decrypted: SETTINGS_ENCRYPTION_KEY is wrong", { cause: err });
    console.warn("Stored service settings cannot be decrypted with SETTINGS_ENCRYPTION_KEY; using env values only");
    loadedAt = Date.now();
  }
}

/** Test hook: forget the cache so the next read reloads it. */
export function resetServiceSettingsCache() {
  cache = new Map();
  loadedAt = 0;
  version += 1;
}
