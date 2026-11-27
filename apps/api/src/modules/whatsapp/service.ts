import { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import QRCode from "qrcode";
import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { EXPIRED_REPLY_TEXT, type WhatsAppConfig } from "./config.js";

export const CHALLENGE_TTL_MS = 10 * 60_000;
export const RETENTION_MS = 30 * 24 * 3600_000;
/** No 0/O, 1/I/L: easy to read back from a screen. */
export const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const GRAPH = "https://graph.facebook.com/v21.0";

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** Graph API calls; replaced by mocks in tests. */
export const graphApi = {
  async request(path: string, token: string, init: { method?: string; body?: unknown } = {}) {
    const res = await fetch(`${GRAPH}/${path}`, {
      method: init.method ?? "GET",
      headers: { Authorization: `Bearer ${token}`, ...(init.body !== undefined && { "Content-Type": "application/json" }) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(10_000),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: res.ok, status: res.status, json };
  },
};

/** Free-form text reply; only valid inside the 24h window the customer's own message opened. Never throws. */
export async function sendText(config: WhatsAppConfig, to: string, body: string) {
  if (!config.accessToken || !config.phoneNumberId) return;
  try {
    const res = await graphApi.request(`${config.phoneNumberId}/messages`, config.accessToken, {
      method: "POST",
      body: { messaging_product: "whatsapp", to, type: "text", text: { body } },
    });
    if (!res.ok) console.warn(`[whatsapp] reply failed (${res.status})`);
  } catch (err) {
    console.warn("[whatsapp] reply failed:", err instanceof Error ? err.message : err);
  }
}

/** E.164; 10-digit Indian mobiles (with or without 0/91) get +91. */
export function toE164(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (/^0?[6-9]\d{9}$/.test(digits)) return `+91${digits.slice(-10)}`;
  return `+${digits}`;
}

export const maskPhone = (phone: string) => `${phone.slice(0, -10)}******${phone.slice(-4)}`;

export const loginText = (code: string) => `Boon Baby login code: ${code}`;
export const waLink = (number: string, code: string) => `https://wa.me/${number}?text=${encodeURIComponent(loginText(code))}`;

/** QR modules as rows of "0"/"1", so the shop draws an <svg> itself (no image service, no data: URL for the CSP). */
export function qrRows(text: string): string[] {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: "M" });
  const rows: string[] = [];
  for (let y = 0; y < modules.size; y++) {
    let row = "";
    for (let x = 0; x < modules.size; x++) row += modules.get(x, y) ? "1" : "0";
    rows.push(row);
  }
  return rows;
}

export function verifySignature(raw: Buffer, header: string | undefined, appSecret: string): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const given = Buffer.from(header.slice(7), "hex");
  const expected = createHmac("sha256", appSecret).update(raw).digest();
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** The code in "Boon Baby login code: XXXXXX" or a message that is only the code. */
export function extractCode(text: string): string | null {
  const upper = text.toUpperCase();
  const set = `[${CODE_ALPHABET}]`;
  const labelled = new RegExp(`CODE\\W*(${set}{6})(?![A-Z0-9])`).exec(upper);
  if (labelled) return labelled[1]!;
  const bare = new RegExp(`^\\s*(${set}{6})\\s*$`).exec(upper);
  return bare ? bare[1]! : null;
}

export async function pruneOld() {
  const before = new Date(Date.now() - RETENTION_MS);
  await prisma.$transaction([
    prisma.whatsAppLoginChallenge.deleteMany({ where: { createdAt: { lt: before } } }),
    prisma.whatsAppMessage.deleteMany({ where: { createdAt: { lt: before } } }),
  ]);
}

export async function createChallenge(name: string, phone: string, ip: string) {
  await pruneOld();
  const code = Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
  const secret = randomBytes(32).toString("base64url");
  const row = await prisma.whatsAppLoginChallenge.create({
    data: {
      id: randomUUID(),
      phone,
      name,
      codeHash: sha256(code),
      secretHash: sha256(secret),
      ip,
      expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS),
    },
  });
  return { id: row.id, secret, code, expiresAt: row.expiresAt };
}

/** Public status: a pending challenge past its expiry reads as expired. */
export const statusOf = (c: { status: string; expiresAt: Date }) =>
  c.status === "PENDING" && c.expiresAt <= new Date() ? "EXPIRED" : c.status;

type IncomingMessage = { id?: unknown; from?: unknown; type?: unknown; text?: { body?: unknown } };
type Outcome = "verified" | "mismatch" | "expired" | "ignored" | "replayed";

/** Handles one incoming message. Idempotent on the message id. Replies are fire-and-forget. */
export async function handleMessage(config: WhatsAppConfig, msg: IncomingMessage): Promise<Outcome> {
  if (typeof msg.id !== "string" || typeof msg.from !== "string") return "ignored";
  try {
    await prisma.whatsAppMessage.create({ data: { id: msg.id } });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return "replayed";
    throw err;
  }
  const body = msg.type === "text" && typeof msg.text?.body === "string" ? msg.text.body : "";
  const code = extractCode(body);
  if (!code) return "ignored";

  const from = toE164(msg.from);
  const reply = (text: string) => {
    if (config.replyEnabled) void sendText(config, msg.from as string, text);
  };
  const challenge = await prisma.whatsAppLoginChallenge.findFirst({ where: { codeHash: sha256(code) }, orderBy: { createdAt: "desc" } });
  if (!challenge || statusOf(challenge) !== "PENDING") {
    if (challenge?.status === "PENDING") await prisma.whatsAppLoginChallenge.updateMany({ where: { id: challenge.id, status: "PENDING" }, data: { status: "EXPIRED" } });
    reply(EXPIRED_REPLY_TEXT);
    return "expired";
  }
  if (from !== challenge.phone) {
    // Someone else sent this code: the challenge is spent so it cannot be retried from yet another number.
    await prisma.whatsAppLoginChallenge.updateMany({ where: { id: challenge.id, status: "PENDING" }, data: { status: "MISMATCH" } });
    reply(EXPIRED_REPLY_TEXT);
    return "mismatch";
  }
  const done = await prisma.whatsAppLoginChallenge.updateMany({
    where: { id: challenge.id, status: "PENDING", expiresAt: { gt: new Date() } },
    data: { status: "VERIFIED", verifiedAt: new Date() },
  });
  if (done.count === 0) {
    reply(EXPIRED_REPLY_TEXT);
    return "expired";
  }
  reply(config.replyText);
  return "verified";
}

/** Walks a Meta webhook payload; returns the number of ignored (non-login) messages. */
export async function handleWebhook(config: WhatsAppConfig, payload: unknown): Promise<number> {
  let ignored = 0;
  const entries = (payload as { entry?: unknown })?.entry;
  for (const entry of Array.isArray(entries) ? entries : []) {
    const changes = (entry as { changes?: unknown })?.changes;
    for (const change of Array.isArray(changes) ? changes : []) {
      const value = (change as { field?: unknown; value?: Record<string, unknown> }).value;
      if ((change as { field?: unknown }).field !== "messages" || !value) continue;
      const meta = value.metadata as { phone_number_id?: unknown } | undefined;
      if (meta?.phone_number_id !== config.phoneNumberId) continue;
      const messages = value.messages;
      for (const msg of Array.isArray(messages) ? (messages as IncomingMessage[]) : []) {
        if ((await handleMessage(config, msg)) === "ignored") ignored += 1;
      }
    }
  }
  return ignored;
}
