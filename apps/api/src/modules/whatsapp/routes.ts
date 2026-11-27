import express, { Router } from "express";
import { z } from "zod";
import { audit } from "../../lib/audit.js";
import { optionalCustomerId, setSession } from "../../lib/auth.js";
import { istDayStart } from "../../lib/istTime.js";
import { prisma } from "../../lib/prisma.js";
import { limitByIp, RateLimiter } from "../../lib/rateLimit.js";
import { maskSecret, saveServiceSettings } from "../../lib/serviceSettings.js";
import { indianPhone, personName } from "../../lib/validators.js";
import { HttpError } from "../../middleware/error.js";
import { markWebsiteLogin } from "../auth/routes.js";
import { customerForPhone } from "../auth/service.js";
import { getConfig, loginAvailable, saveConfig, touchWebhook, webhookReady, whatsappKey } from "./config.js";
import { isProduction } from "../../lib/config.js";
import { CHALLENGE_TTL_MS, createChallenge, graphApi, handleWebhook, maskPhone, pruneOld, qrRows, sha256, statusOf, verifySignature, waLink } from "./service.js";

export const challengeIpLimiter = new RateLimiter(20, 3600_000);
export const challengePhoneLimiter = new RateLimiter(5, 3600_000);
export const pollIpLimiter = new RateLimiter(900, 15 * 60_000);
const NONCE_COOKIE = "bb_wa_nonce";

/** Meta's webhook. Mounted before the JSON parser: the signature covers the exact raw bytes. */
export const whatsappWebhookRouter = Router();

whatsappWebhookRouter.get("/webhook", async (req, res) => {
  const config = await getConfig();
  const { "hub.mode": mode, "hub.verify_token": token, "hub.challenge": challenge } = req.query;
  if (!config.verifyToken || mode !== "subscribe" || typeof token !== "string" || typeof challenge !== "string") {
    throw new HttpError(403, "Forbidden");
  }
  if (sha256(token) !== sha256(config.verifyToken)) throw new HttpError(403, "Forbidden");
  res.type("text/plain").send(challenge);
});

whatsappWebhookRouter.post("/webhook", express.raw({ type: "*/*", limit: "1mb" }), async (req, res) => {
  const config = await getConfig();
  if (!webhookReady(config) || !config.appSecret) throw new HttpError(404, "Not found");
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!verifySignature(raw, req.get("x-hub-signature-256"), config.appSecret)) throw new HttpError(401, "Invalid signature");
  try {
    const ignored = await handleWebhook(config, JSON.parse(raw.toString("utf8")));
    if (ignored > 0) console.info(`[whatsapp] ignored ${ignored} non-login message(s)`);
    await touchWebhook(ignored);
  } catch (err) {
    // Meta retries non-2xx for days; a signed request we cannot process is logged, not bounced.
    console.error("[whatsapp] webhook processing failed:", err instanceof Error ? err.message : err);
  }
  res.sendStatus(200);
});

/** Shop side: start a challenge, then poll it. */
export const whatsappAuthRouter = Router();

const requireLogin = async () => {
  const config = await getConfig();
  if (!loginAvailable(config)) throw new HttpError(404, "WhatsApp login is not available");
  return config;
};

whatsappAuthRouter.post("/challenge", limitByIp(challengeIpLimiter), async (req, res) => {
  const config = await requireLogin();
  const { name, phone } = z.object({ name: personName, phone: indianPhone }).parse(req.body);
  challengePhoneLimiter.consume(phone);
  const { challenge: c, nonce } = await createChallenge(name, phone, req.ip ?? "unknown", req.get("user-agent"));
  const link = waLink(config.businessNumber!, c.code);
  // Binds the poll to this browser: a secret copied elsewhere is not enough to collect the session.
  res.cookie(NONCE_COOKIE, nonce, { httpOnly: true, secure: isProduction, sameSite: "strict", path: "/api/auth/whatsapp", maxAge: CHALLENGE_TTL_MS + 60_000 });
  res.status(201).set("Cache-Control", "no-store").json({ ...c, link, qr: qrRows(link) });
});

whatsappAuthRouter.get("/challenge/:id", limitByIp(pollIpLimiter), async (req, res) => {
  await requireLogin();
  res.set("Cache-Control", "no-store");
  const secret = req.get("x-challenge-secret");
  if (!secret) throw new HttpError(401, "Missing challenge secret");
  const nonce: unknown = req.cookies?.[NONCE_COOKIE];
  if (typeof nonce !== "string" || !nonce) throw new HttpError(401, "Start the login again in this browser");
  const id = z.uuid().safeParse(req.params.id);
  const c = id.success ? await prisma.whatsAppLoginChallenge.findUnique({ where: { id: id.data } }) : null;
  if (!c || sha256(secret) !== c.secretHash || !c.nonceHash || sha256(nonce) !== c.nonceHash) throw new HttpError(404, "Challenge not found");
  const status = statusOf(c);
  if (status !== "VERIFIED") return void res.json({ status: status.toLowerCase() });
  // Only the first poll after verification signs in: the session cannot be issued twice.
  const claimed = await prisma.whatsAppLoginChallenge.updateMany({ where: { id: c.id, consumedAt: null }, data: { consumedAt: new Date() } });
  if (claimed.count === 0) return void res.json({ status: "used" });
  const { tokenVersion, ...customer } = await customerForPhone(c.phone, c.name, await optionalCustomerId(req, res));
  await markWebsiteLogin(customer.id);
  setSession(res, "customer", customer.id, tokenVersion);
  res.json({ status: "verified", customer });
});

/** Admin "WhatsApp" page (owner/developer, guarded where mounted). */
export const adminWhatsAppRouter = Router();

const secretView = (value: string | null, fromEnv: boolean) => ({ isSet: Boolean(value), masked: maskSecret(value ?? undefined), fromEnv });

adminWhatsAppRouter.get("/", async (_req, res) => {
  await pruneOld();
  const c = await getConfig();
  const now = new Date();
  const ist = new Date(now.getTime() + 5.5 * 3600_000);
  const month = new Date(`${ist.toISOString().slice(0, 7)}-01T00:00:00+05:30`);
  const [rows, today, monthCount, verifiedToday, verifiedMonth] = await Promise.all([
    prisma.whatsAppLoginChallenge.findMany({ orderBy: { createdAt: "desc" }, take: 50 }),
    prisma.whatsAppLoginChallenge.count({ where: { createdAt: { gte: istDayStart(now) } } }),
    prisma.whatsAppLoginChallenge.count({ where: { createdAt: { gte: month } } }),
    prisma.whatsAppLoginChallenge.count({ where: { createdAt: { gte: istDayStart(now) }, status: "VERIFIED" } }),
    prisma.whatsAppLoginChallenge.count({ where: { createdAt: { gte: month }, status: "VERIFIED" } }),
  ]);
  res.set("Cache-Control", "no-store").json({
    settings: {
      enabled: c.enabled,
      businessNumber: c.businessNumber,
      phoneNumberId: c.phoneNumberId,
      wabaId: c.wabaId,
      verifyToken: c.verifyToken,
      replyEnabled: c.replyEnabled,
      replyText: c.replyText,
      accessToken: secretView(c.accessToken, c.fromEnv.accessToken),
      appSecret: secretView(c.appSecret, c.fromEnv.appSecret),
      fromEnv: c.fromEnv,
      secretKeySet: Boolean(safeKey()),
      undecryptable: c.undecryptable,
    },
    status: {
      configured: webhookReady(c) && Boolean(c.businessNumber),
      loginAvailable: loginAvailable(c),
      webhookUrl: "https://www.boonbaby.in/api/whatsapp/webhook",
      lastWebhookAt: c.lastWebhookAt,
      ignoredMessages: c.ignoredMessages,
    },
    counts: { today, month: monthCount, verifiedToday, verifiedMonth },
    log: rows.map((r) => ({ id: r.id, phone: maskPhone(r.phone), createdAt: r.createdAt, status: statusOf(r).toLowerCase(), verifiedAt: r.verifiedAt })),
  });
});

function safeKey() {
  try {
    return whatsappKey();
  } catch {
    return null;
  }
}

const optText = (max: number) => z.string().trim().max(max).transform((s) => s || null).nullable().optional();
const updateBody = z
  .object({
    enabled: z.boolean().optional(),
    businessNumber: indianPhone.nullable().optional(),
    phoneNumberId: optText(40).refine((v) => !v || /^\d+$/.test(v), "Phone number ID is digits only"),
    wabaId: optText(40).refine((v) => !v || /^\d+$/.test(v), "WABA ID is digits only"),
    verifyToken: optText(200),
    accessToken: optText(1000),
    appSecret: optText(200),
    replyEnabled: z.boolean().optional(),
    replyText: optText(300),
  })
  .strict();

adminWhatsAppRouter.put("/", async (req, res) => {
  const { businessNumber, ...changes } = updateBody.parse(req.body);
  const fields = Object.keys(req.body as object).filter((k) => k in updateBody.shape);
  if (fields.length === 0) throw new HttpError(400, "Nothing to update");
  await saveConfig(changes);
  if (businessNumber !== undefined) await saveServiceSettings({ "whatsapp.number": businessNumber }, req.staff!.id);
  await audit(req, { action: "whatsapp.settings.update", targetType: "WhatsAppConfig", targetId: 1, fields });
  res.json({ ok: true });
});

adminWhatsAppRouter.post("/test", async (_req, res) => {
  const c = await getConfig();
  if (!c.accessToken || !c.phoneNumberId) throw new HttpError(400, "Set the phone number ID and access token first");
  try {
    const r = await graphApi.request(`${c.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating`, c.accessToken);
    if (!r.ok) {
      const error = (r.json.error as { message?: unknown } | undefined)?.message;
      return void res.json({ ok: false, error: typeof error === "string" ? error.slice(0, 300) : `Graph API answered ${r.status}` });
    }
    res.json({ ok: true, displayNumber: r.json.display_phone_number ?? null, verifiedName: r.json.verified_name ?? null, qualityRating: r.json.quality_rating ?? null });
  } catch {
    res.json({ ok: false, error: "Could not reach the Graph API" });
  }
});
