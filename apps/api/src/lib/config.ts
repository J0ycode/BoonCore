import path from "node:path";
import { setting, type Lookup } from "./serviceSettings.js";

export const isProduction = process.env.NODE_ENV === "production";

/** The test (staging) copy of the site: only tester accounts sign in, and testers may switch the role they act as. Read per call. */
export const isStaging = () => process.env.STAGING === "1";
/**
 * Customer sign-in by WhatsApp OTP and WhatsApp code. Off by default since the 15 Dec launch (phone + name sign-in
 * replaced them); set CUSTOMER_OTP_LOGIN=true to bring them back. The code paths stay in place.
 */
export const otpLoginEnabled = () => process.env.CUSTOMER_OTP_LOGIN === "true";

/** Roles a tester may act as on the staging site. */
export const ACTING_ROLES = ["OWNER", "DEVELOPER", "STAFF", "STORE_STAFF"] as const;
export type ActingRole = (typeof ACTING_ROLES)[number];

/** Product image uploads live here (a docker volume in production) and are served at /uploads/<storageKey>. */
export const uploadDir = () => path.resolve(process.env.UPLOAD_DIR || "uploads");

function secret(name: "JWT_SECRET" | "STAFF_JWT_SECRET"): string {
  const value = process.env[name];
  if (!value || value.length < 32) throw new Error(`${name} must be set to at least 32 characters`);
  return value;
}

export const customerJwtSecret = () => secret("JWT_SECRET");
export const staffJwtSecret = () => secret("STAFF_JWT_SECRET");

/** Fails fast at startup instead of on the first login. */
export function assertConfig() {
  customerJwtSecret();
  staffJwtSecret();
  if (customerJwtSecret() === staffJwtSecret()) throw new Error("JWT_SECRET and STAFF_JWT_SECRET must differ");
}

function intEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a non-negative integer`);
  return n;
}

export const commerce = () => ({
  freeDeliveryThresholdPaise: intEnv("FREE_DELIVERY_THRESHOLD_PAISE", 199_900),
  deliveryFeePaise: intEnv("DELIVERY_FEE_PAISE", 4_900),
  reservationMinutes: intEnv("RESERVATION_MINUTES", 15),
  expiryIntervalSeconds: intEnv("ORDER_EXPIRY_INTERVAL_SECONDS", 60),
});

export type CashfreeConfig = {
  appId: string;
  secretKey: string;
  env: "sandbox" | "production";
  apiVersion: string;
  baseUrl: string;
  shopUrl: string;
  apiPublicUrl: string | null;
};

/** Cashfree settings from a lookup (effective values by default). Returns null when keys are absent; checkout then answers 503. */
export function cashfreeConfig(get: Lookup = setting): CashfreeConfig | null {
  const appId = get("cashfree.appId");
  const secretKey = get("cashfree.secretKey");
  if (!appId || !secretKey) return null;
  const env = get("cashfree.env") || (isProduction ? "production" : "sandbox");
  if (env !== "sandbox" && env !== "production") throw new Error("CASHFREE_ENV must be sandbox or production");
  return {
    appId,
    secretKey,
    env,
    apiVersion: process.env.CASHFREE_API_VERSION || "2026-01-01",
    baseUrl: env === "production" ? "https://api.cashfree.com/pg" : "https://sandbox.cashfree.com/pg",
    shopUrl: (process.env.PUBLIC_SHOP_URL || process.env.SHOP_ORIGIN?.split(",")[0] || "http://localhost:5173").replace(/\/$/, ""),
    apiPublicUrl: process.env.API_PUBLIC_URL?.replace(/\/$/, "") || null,
  };
}

/** The production payment rule broken by these values, or null. Used at startup and to reject a settings save. */
export function paymentConfigProblem(get: Lookup = setting): string | null {
  let cf: CashfreeConfig | null;
  try {
    cf = cashfreeConfig(get);
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
  if (!cf) return "Cashfree app ID and secret key must be set in production";
  // Test payments on a live server need an explicit opt-in, so test keys can never reach production by accident.
  if (cf.env !== "production" && get("cashfree.allowSandboxInProduction") !== "true") {
    return "Cashfree environment must be production on the live server (turn on \"allow sandbox\" for test payments)";
  }
  return null;
}

/** Production must never run with payments silently disabled. Evaluated on effective values (database, else env). */
export function assertPaymentConfig() {
  commerce();
  const cf = cashfreeConfig();
  if (!isProduction) return;
  // The test site runs without live payment keys; checkout answers 503 there until sandbox keys are added.
  if (isStaging()) return;
  const problem = paymentConfigProblem();
  if (problem) throw new Error(problem);
  if (cf?.env !== "production") console.warn("Cashfree SANDBOX mode: payments are test only");
  if (!process.env.PUBLIC_SHOP_URL || !cf?.apiPublicUrl) throw new Error("PUBLIC_SHOP_URL and API_PUBLIC_URL must be set in production");
}

/** Public origin of the storefront, used for canonical URLs, Open Graph and the sitemap. */
export const publicShopUrl = () => (process.env.PUBLIC_SHOP_URL || "https://www.boonbaby.in").replace(/\/$/, "");

/** The built shop index.html the SEO renderer injects per-route head tags into. */
export const shopIndexHtmlPath = () => path.resolve(process.env.SHOP_INDEX_HTML || "../shop/dist/index.html");

/**
 * WebAuthn (fingerprint / Face ID) settings for staff sign-in. The RP ID is the registrable domain (boonbaby.in), so one
 * passkey works on every staff subdomain. PASSKEY_RP_ID and PASSKEY_ORIGINS (comma-separated) override the defaults,
 * which come from SHOP_DOMAIN and the staff app domains; the test site uses test.<SHOP_DOMAIN>; dev uses localhost.
 */
export function passkeyConfig(env: NodeJS.ProcessEnv = process.env): { rpID: string; origins: string[] } {
  const clean = (v?: string) =>
    v?.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "") || undefined;
  const shop = clean(env.SHOP_DOMAIN)?.replace(/^www\./, "");
  const rpID = clean(env.PASSKEY_RP_ID) ?? shop ?? "localhost";
  const listed = env.PASSKEY_ORIGINS?.split(",").map((o) => o.trim().replace(/\/$/, "")).filter(Boolean);
  if (listed?.length) return { rpID, origins: listed };
  if (env.STAGING === "1" && shop) return { rpID, origins: [`https://test.${shop}`] };
  const staff = [env.ADMIN_DOMAIN, env.STORE_DOMAIN, env.POS_DOMAIN, env.OPS_DOMAIN].map(clean).filter((d): d is string => !!d);
  if (staff.length) return { rpID, origins: staff.map((d) => `https://${d}`) };
  return { rpID, origins: [5174, 5175, 5176, 5177].map((p) => `http://localhost:${p}`) };
}
