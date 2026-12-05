import { cachedConfig, loginAvailable } from "../whatsapp/config.js";
import nodemailer from "nodemailer";
import { z } from "zod";
import { commerce, otpLoginEnabled, paymentConfigProblem } from "../../lib/config.js";
import { getMailer, mailConfigured, smtpTransportOptions } from "../../lib/mailer.js";
import {
  SERVICE_SETTINGS,
  SETTING_KEYS,
  setting,
  withChanges,
  type SettingChanges,
  type SettingKey,
} from "../../lib/serviceSettings.js";
import { settingsKey } from "../../lib/settingsCrypto.js";
import { indianPhone } from "../../lib/validators.js";
import { HttpError } from "../../middleware/error.js";
import { cashfreeApi, CashfreeError } from "../payments/cashfree.js";
import { emailLoginAvailable } from "../auth/emailOtp.js";
import { googleConfigured } from "../auth/google.js";
import { currentPassword } from "./reauth.js";

const text = z.string().trim().min(1).max(500);
const valueSchemas = {
  text,
  secret: z.string().trim().min(1).max(4000),
  bool: z.enum(["true", "false"]),
  port: z.string().trim().regex(/^\d{1,5}$/).refine((s) => Number(s) >= 1 && Number(s) <= 65535, "Port must be 1-65535"),
  cashfreeEnv: z.enum(["sandbox", "production"]),
  // Stored as digits with the country code, the form wa.me links use.
  phone: indianPhone.transform((s) => s.slice(1)),
  // Checked per key against its host list in valueSchema.
  url: z.string().trim().max(500),
  email: z.string().trim().toLowerCase().email().max(254),
  // The content="…" token Google and Bing give for the HTML meta tag method.
  verification: z.string().trim().regex(/^[A-Za-z0-9_-]{8,100}$/, "Paste only the content value from the meta tag"),
  languages: z
    .string()
    .trim()
    .toLowerCase()
    .transform((s) => [...new Set(s.split(/[\s,]+/).filter(Boolean))])
    .pipe(z.array(z.enum(["en", "hi"])).min(1))
    .transform((list) => list.join(",")),
} as const;

/** An https URL on one of the given hosts, with no credentials. */
export const httpsUrlOn = (hosts: readonly string[]) =>
  valueSchemas.url.refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === "https:" && !url.username && !url.password && hosts.includes(url.hostname.toLowerCase());
    } catch {
      return false;
    }
  }, `Enter an https:// link on ${hosts[0]}`);

function valueSchema(key: SettingKey): z.ZodType<string> {
  const def: { kind: keyof typeof valueSchemas; hosts?: readonly string[] } = SERVICE_SETTINGS[key];
  return def.kind === "url" ? httpsUrlOn(def.hosts ?? []) : valueSchemas[def.kind];
}

/** null clears the database value so the env var applies again. Unknown keys are rejected. */
export const settingsSaveBody = z
  .object({
    currentPassword,
    values: z
      .object(
        Object.fromEntries(
          SETTING_KEYS.map((key) => [key, valueSchema(key).nullable().optional()]),
        ) as Record<string, z.ZodType<string | null | undefined>>,
      )
      .strict()
      .refine((v) => Object.keys(v).length > 0, "Nothing to save"),
  })
  .strict();

/** Rejects saves that need the encryption key when it is missing, or that would break the live payment rules. */
export function assertSavable(changes: SettingChanges, production = process.env.NODE_ENV === "production") {
  if (!settingsKey()) throw new HttpError(503, "SETTINGS_ENCRYPTION_KEY is not configured on the server, so settings cannot be saved");
  const touchesPayments = Object.keys(changes).some((k) => k.startsWith("cashfree."));
  if (production && touchesPayments) {
    const problem = paymentConfigProblem(withChanges(changes));
    if (problem) throw new HttpError(400, `Not saved: ${problem}`);
  }
}

export type ConnectionResult = { ok: boolean; message: string };

/**
 * Fetches an order id that cannot exist. Cashfree answers 404 when the keys are valid and 401 when they are not,
 * so nothing is created or changed.
 */
export async function testCashfree(): Promise<ConnectionResult> {
  try {
    await cashfreeApi.getOrder(`bbtest${Date.now()}`);
    return { ok: true, message: "Cashfree accepted the credentials" };
  } catch (err) {
    if (err instanceof HttpError) return { ok: false, message: "Cashfree app ID and secret key are not set" };
    if (err instanceof CashfreeError) {
      if (err.status === 404) return { ok: true, message: "Cashfree accepted the credentials" };
      if (err.status === 401 || err.status === 403) return { ok: false, message: "Cashfree rejected the app ID or secret key" };
      return { ok: false, message: `Cashfree answered with an unexpected status (${err.status})` };
    }
    return { ok: false, message: "Could not reach Cashfree" };
  }
}

export async function testSmtp(): Promise<ConnectionResult> {
  if (!setting("smtp.host")) return { ok: false, message: "SMTP host is not set" };
  const transport = nodemailer.createTransport({
    ...smtpTransportOptions(),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 10_000,
  });
  try {
    await transport.verify();
    return { ok: true, message: "The mail server accepted the connection and login" };
  } catch (err) {
    const code = typeof err === "object" && err !== null && "code" in err ? String(err.code) : "error";
    return { ok: false, message: `The mail server check failed (${code})` };
  } finally {
    transport.close();
  }
}

/** Sends a real email through the saved SMTP settings, so the owner sees it arrive (and not only that the login works). */
export async function sendTestEmail(to: string): Promise<ConnectionResult> {
  if (!mailConfigured()) return { ok: false, message: "SMTP host is not set" };
  try {
    await getMailer().send({
      to,
      subject: "Boon Baby test email",
      text: "This is a test email from Boon Baby ops. If you can read it, email sending works.",
    });
    return { ok: true, message: `Test email sent to ${to}` };
  } catch (err) {
    const code = typeof err === "object" && err !== null && "code" in err ? String(err.code) : "error";
    return { ok: false, message: `Sending failed (${code})` };
  }
}

export const SOCIAL_NETWORKS = ["instagram", "facebook", "youtube", "x", "linkedin", "whatsappChannel"] as const;
export type SocialNetwork = (typeof SOCIAL_NETWORKS)[number];

/** Social profile URLs that are set, in a fixed order. Stored values were validated on save; env values are checked here. */
export function socialProfiles(): Partial<Record<SocialNetwork, string>> {
  const out: Partial<Record<SocialNetwork, string>> = {};
  for (const network of SOCIAL_NETWORKS) {
    const key = `social.${network}` as const;
    const parsed = httpsUrlOn(SERVICE_SETTINGS[key].hosts).safeParse(setting(key) ?? "");
    if (parsed.success) out[network] = parsed.data;
  }
  return out;
}

/** Public, cacheable shop settings. No secrets. */
export function publicSettings() {
  const { freeDeliveryThresholdPaise, deliveryFeePaise } = commerce();
  const whatsapp = setting("whatsapp.number")?.replace(/\D/g, "") || null;
  // Which extra sign-in options the shop shows: Google needs its keys, email codes need working SMTP.
  const login = { google: googleConfigured(), email: emailLoginAvailable(), whatsapp: loginAvailable(cachedConfig()), otp: otpLoginEnabled() };
  return { whatsappNumber: whatsapp, freeDeliveryThresholdPaise, deliveryFeePaise, social: socialProfiles(), login };
}
