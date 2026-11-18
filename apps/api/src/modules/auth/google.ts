import { createHash, createPublicKey, randomBytes, verify as verifySignature } from "node:crypto";
import { publicShopUrl } from "../../lib/config.js";
import { prisma } from "../../lib/prisma.js";
import { setting } from "../../lib/serviceSettings.js";
import { HttpError } from "../../middleware/error.js";
import { customerSelect } from "./service.js";

export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
export const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
export const OAUTH_TTL_MS = 10 * 60_000;
/** Allowed clock difference between Google and this server when checking exp and iat. */
const CLOCK_SKEW_S = 60;

/** Google sign-in shows in the shop only once both keys are saved in ops. */
export const googleConfigured = () => Boolean(setting("google.clientId") && setting("google.clientSecret"));

/** Must be listed as an authorised redirect URI on the Google OAuth client. The shop domain proxies /api to the API. */
export const googleRedirectUri = () => `${publicShopUrl()}/api/auth/google/callback`;

const b64url = (buf: Buffer) => buf.toString("base64url");
export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const pkceChallenge = (verifier: string) => b64url(createHash("sha256").update(verifier).digest());

/** Only a same-site path ("/account", "/p/x?y=1"); anything else (absolute, protocol-relative, backslashes) becomes "/". */
export function safeReturnTo(raw: unknown): string {
  if (typeof raw !== "string" || raw.length > 300) return "/";
  // Browsers drop tabs/newlines and read "\" as "/", so "/\t/evil" would become "//evil": refuse any control or space character.
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\") || /[\u0000- \u007f]/.test(raw)) return "/";
  // Check the parsed form too, and return it normalised (dot-segments resolved) so what we redirect to is what we checked.
  const base = new URL("http://shop.invalid");
  let u: URL;
  try {
    u = new URL(raw, base);
  } catch {
    return "/";
  }
  if (u.origin !== base.origin || u.pathname.startsWith("//")) return "/";
  return `${u.pathname}${u.search}${u.hash}`;
}

/** A public key from Google's JWKS (RSA: kty, n, e). */
type Jwk = { kty: string; kid?: string; alg?: string; n?: string; e?: string; use?: string };

/** The HTTP calls are grouped on one object so tests can replace them with vi.spyOn. */
export const googleApi = {
  async fetchJwks(): Promise<{ keys: Jwk[]; maxAgeMs: number }> {
    const res = await fetch(GOOGLE_JWKS_URL, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`Google JWKS answered ${res.status}`);
    const maxAge = /max-age=(\d+)/.exec(res.headers.get("cache-control") ?? "")?.[1];
    const body = (await res.json()) as { keys?: Jwk[] };
    return { keys: body.keys ?? [], maxAgeMs: Math.min(Number(maxAge ?? 3600), 86_400) * 1000 };
  },
  async exchangeCode(code: string, codeVerifier: string): Promise<{ id_token?: string }> {
    const res = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: setting("google.clientId") ?? "",
        client_secret: setting("google.clientSecret") ?? "",
        redirect_uri: googleRedirectUri(),
        grant_type: "authorization_code",
        code_verifier: codeVerifier,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    // The error body can echo request details; only the status is kept.
    if (!res.ok) throw new Error(`Google token endpoint answered ${res.status}`);
    return (await res.json()) as { id_token?: string };
  },
};

let jwksCache: { keys: Jwk[]; until: number } | null = null;

/** Test hook. */
export const resetJwksCache = () => {
  jwksCache = null;
};

async function signingKey(kid: string): Promise<Jwk> {
  const find = () => jwksCache?.keys.find((k) => k.kid === kid);
  if (!jwksCache || jwksCache.until <= Date.now() || !find()) {
    // An unknown kid refetches once: Google rotates keys.
    const { keys, maxAgeMs } = await googleApi.fetchJwks();
    jwksCache = { keys, until: Date.now() + maxAgeMs };
  }
  const key = find();
  if (!key) throw new HttpError(401, "Google sign-in could not be verified");
  return key;
}

export type GoogleClaims = { sub: string; email?: string; email_verified?: boolean; name?: string; nonce?: string };

const invalid = () => new HttpError(401, "Google sign-in could not be verified");

/** Verifies a Google ID token: RS256 signature by a Google JWKS key, issuer, audience (our client id), expiry and nonce. */
export async function verifyIdToken(idToken: string, expectedNonce: string, now = Date.now()): Promise<GoogleClaims> {
  const parts = idToken.split(".");
  if (parts.length !== 3) throw invalid();
  let header: { alg?: string; kid?: string };
  let claims: Record<string, unknown>;
  try {
    header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    throw invalid();
  }
  if (header.alg !== "RS256" || typeof header.kid !== "string") throw invalid();
  const jwk = await signingKey(header.kid);
  let ok = false;
  try {
    const key = createPublicKey({ key: jwk, format: "jwk" });
    ok = verifySignature("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], "base64url"));
  } catch {
    ok = false;
  }
  if (!ok) throw invalid();

  const clientId = setting("google.clientId");
  const aud = claims.aud;
  const nowS = Math.floor(now / 1000);
  if (!GOOGLE_ISSUERS.includes(String(claims.iss))) throw invalid();
  if (!clientId || !(aud === clientId || (Array.isArray(aud) && aud.includes(clientId)))) throw invalid();
  // With several audiences, the authorised party must be us.
  if (Array.isArray(aud) && aud.length > 1 && claims.azp !== clientId) throw invalid();
  if (typeof claims.exp !== "number" || claims.exp + CLOCK_SKEW_S <= nowS) throw invalid();
  if (typeof claims.iat === "number" && claims.iat - CLOCK_SKEW_S > nowS) throw invalid();
  if (typeof claims.sub !== "string" || !claims.sub) throw invalid();
  if (claims.nonce !== expectedNonce) throw invalid();
  return {
    sub: claims.sub,
    email: typeof claims.email === "string" ? claims.email.trim().toLowerCase() : undefined,
    email_verified: claims.email_verified === true || claims.email_verified === "true",
    name: typeof claims.name === "string" ? claims.name.trim().slice(0, 100) : undefined,
    nonce: claims.nonce,
  };
}

/** Starts a sign-in: stores the hashed state, PKCE verifier and nonce, and returns the Google URL and the raw state. */
export async function startGoogleLogin(returnTo: string, linkCustomerId: number | null) {
  const clientId = setting("google.clientId");
  if (!clientId || !googleConfigured()) throw new HttpError(404, "Google sign-in is not available");
  const state = b64url(randomBytes(32));
  const codeVerifier = b64url(randomBytes(48));
  const nonce = b64url(randomBytes(24));
  const now = new Date();
  await prisma.oAuthLogin.deleteMany({ where: { expiresAt: { lte: now } } });
  await prisma.oAuthLogin.create({
    data: { stateHash: sha256(state), codeVerifier, nonce, returnTo, linkCustomerId, expiresAt: new Date(now.getTime() + OAUTH_TTL_MS) },
  });
  const url = new URL(GOOGLE_AUTH_URL);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: googleRedirectUri(),
    response_type: "code",
    scope: "openid email profile",
    state,
    nonce,
    code_challenge: pkceChallenge(codeVerifier),
    code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();
  return { url: url.toString(), state };
}

/** Takes the pending sign-in for this state, once. Unknown, reused or expired states are rejected. */
export async function consumeOAuthState(state: string) {
  const row = await prisma.oAuthLogin.findUnique({ where: { stateHash: sha256(state) } });
  if (!row) throw new HttpError(400, "This sign-in link has expired. Please try again");
  const taken = await prisma.oAuthLogin.deleteMany({ where: { id: row.id } });
  if (taken.count === 0 || row.expiresAt <= new Date()) throw new HttpError(400, "This sign-in link has expired. Please try again");
  return row;
}

/**
 * The customer for a verified Google identity. Matches the Google id, then (when starting signed in) links the current
 * account, then an account whose email was verified before. An account whose email was only typed in is never taken
 * over: someone could have entered another person's address. Otherwise a new account is made.
 */
export async function customerForGoogle(claims: GoogleClaims, linkCustomerId: number | null) {
  const select = { ...customerSelect, tokenVersion: true } as const;
  const verifiedEmail = claims.email && claims.email_verified ? claims.email : null;
  const bySub = await prisma.customer.findUnique({ where: { googleSub: claims.sub }, select });
  if (bySub) {
    if (linkCustomerId && linkCustomerId !== bySub.id) throw new HttpError(409, "This Google account is already linked to another Boon Baby account");
    return { customer: bySub, created: false, linked: false };
  }
  if (linkCustomerId) {
    const current = await prisma.customer.findUniqueOrThrow({ where: { id: linkCustomerId }, select: { email: true, emailVerifiedAt: true } });
    const emailTaken = verifiedEmail
      ? await prisma.customer.findFirst({ where: { email: verifiedEmail, emailVerifiedAt: { not: null }, id: { not: linkCustomerId } }, select: { id: true } })
      : null;
    const setEmail = verifiedEmail && !emailTaken && (!current.email || current.email === verifiedEmail);
    const customer = await prisma.customer.update({
      where: { id: linkCustomerId },
      data: { googleSub: claims.sub, ...(setEmail && { email: verifiedEmail, emailVerifiedAt: current.emailVerifiedAt ?? new Date() }) },
      select,
    });
    return { customer, created: false, linked: true };
  }
  if (verifiedEmail) {
    const byEmail = await prisma.customer.findFirst({
      where: { email: verifiedEmail, emailVerifiedAt: { not: null } },
      orderBy: { id: "asc" },
      select: { id: true },
    });
    if (byEmail) {
      const customer = await prisma.customer.update({ where: { id: byEmail.id }, data: { googleSub: claims.sub }, select });
      return { customer, created: false, linked: true };
    }
  }
  const name = claims.name || verifiedEmail?.split("@")[0] || "Boon Baby customer";
  const customer = await prisma.customer.create({
    data: { name, googleSub: claims.sub, ...(verifiedEmail && { email: verifiedEmail, emailVerifiedAt: new Date() }) },
    select,
  });
  return { customer, created: true, linked: false };
}
