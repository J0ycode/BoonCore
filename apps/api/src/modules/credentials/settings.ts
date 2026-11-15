import nodemailer from "nodemailer";
import { z } from "zod";
import { commerce, paymentConfigProblem } from "../../lib/config.js";
import { smtpTransportOptions } from "../../lib/mailer.js";
import {
  SERVICE_SETTINGS,
  SETTING_KEYS,
  setting,
  withChanges,
  type SettingChanges,
} from "../../lib/serviceSettings.js";
import { settingsKey } from "../../lib/settingsCrypto.js";
import { indianPhone } from "../../lib/validators.js";
import { HttpError } from "../../middleware/error.js";
import { cashfreeApi, CashfreeError } from "../payments/cashfree.js";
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
} as const;

/** null clears the database value so the env var applies again. Unknown keys are rejected. */
export const settingsSaveBody = z
  .object({
    currentPassword,
    values: z
      .object(
        Object.fromEntries(
          SETTING_KEYS.map((key) => [key, valueSchemas[SERVICE_SETTINGS[key].kind].nullable().optional()]),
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

/** Public, cacheable shop settings. No secrets. */
export function publicSettings() {
  const { freeDeliveryThresholdPaise, deliveryFeePaise } = commerce();
  const whatsapp = setting("whatsapp.number")?.replace(/\D/g, "") || null;
  return { whatsappNumber: whatsapp, freeDeliveryThresholdPaise, deliveryFeePaise };
}
