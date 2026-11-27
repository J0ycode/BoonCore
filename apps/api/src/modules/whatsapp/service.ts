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

/** Reply-button message (inside the 24h window). Returns false on any failure; never throws. */
export async function sendButtons(config: WhatsAppConfig, to: string, body: string, buttons: { id: string; title: string }[]) {
  if (!config.accessToken || !config.phoneNumberId) return false;
  try {
    const res = await graphApi.request(`${config.phoneNumberId}/messages`, config.accessToken, {
      method: "POST",
      body: {
        messaging_product: "whatsapp",
        to,
        type: "interactive",
        interactive: { type: "button", body: { text: body }, action: { buttons: buttons.map((b) => ({ type: "reply", reply: b })) } },
      },
    });
    if (!res.ok) console.warn(`[whatsapp] confirm send failed (${res.status})`);
    return res.ok;
  } catch (err) {
    console.warn("[whatsapp] confirm send failed:", err instanceof Error ? err.message : err);
    return false;
  }
}

export const DENIED_REPLY_TEXT = "OK, login blocked. Your account is safe.";
const YES = "wa_yes:";
const NO = "wa_no:";

/** "Chrome on Android" style summary; never the raw header. */
export function deviceSummary(ua: string | undefined): string {
  const u = ua ?? "";
  const browser = /Edg\//.test(u)
    ? "Edge"
    : /SamsungBrowser/.test(u)
      ? "Samsung Internet"
      : /OPR\/|Opera/.test(u)
        ? "Opera"
        : /Firefox\/|FxiOS/.test(u)
          ? "Firefox"
          : /Chrome\/|CriOS/.test(u)
            ? "Chrome"
            : /Safari\//.test(u)
              ? "Safari"
              : "a browser";
  const os = /Android/.test(u)
    ? "Android"
    : /iPhone|iPad|iPod/.test(u)
      ? "iPhone"
      : /Windows/.test(u)
        ? "Windows"
        : /Mac OS X|Macintosh/.test(u)
          ? "Mac"
          : /CrOS/.test(u)
            ? "ChromeOS"
            : /Linux/.test(u)
              ? "Linux"
              : "an unknown device";
  return `${browser} on ${os}`;
}

const istTime = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(11, 16);
export const confirmText = (device: string | null, at: Date) => `Log in to Boon Baby on ${device ?? "an unknown device"} at ${istTime(at)} IST?`;

/** E.164; 10-digit Indian mobiles (with or without 0/91) get +91. */
export function toE164(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (/^0?[6-9]\d{9}$/.test(digits)) return `+91${digits.slice(-10)}`;
  return `+${digits}`;
}

export const maskPhone = (phone: string) => `${phone.slice(0, -10)}******${phone.slice(-4)}`;

export const loginText = (code: string) =>
  `Boon Baby login code: ${code} — I am logging in to boonbaby.in myself. Do not send this if someone else asked you to.`;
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

export async function createChallenge(name: string, phone: string, ip: string, userAgent: string | undefined) {
  await pruneOld();
  const code = Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
  const secret = randomBytes(32).toString("base64url");
  const nonce = randomBytes(32).toString("base64url");
  const row = await prisma.whatsAppLoginChallenge.create({
    data: {
      id: randomUUID(),
      phone,
      name,
      codeHash: sha256(code),
      secretHash: sha256(secret),
      ip,
      device: deviceSummary(userAgent),
      nonceHash: sha256(nonce),
      expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS),
    },
  });
  return { challenge: { id: row.id, secret, code, expiresAt: row.expiresAt }, nonce };
}

const OPEN = ["PENDING", "AWAITING_CONFIRM"];

/** Public status: an open challenge past its expiry reads as expired. */
export const statusOf = (c: { status: string; expiresAt: Date }) =>
  OPEN.includes(c.status) && c.expiresAt <= new Date() ? "EXPIRED" : c.status;

type IncomingMessage = {
  id?: unknown;
  from?: unknown;
  type?: unknown;
  text?: { body?: unknown };
  interactive?: { type?: unknown; button_reply?: { id?: unknown } };
};
type Outcome = "awaiting" | "verified" | "denied" | "failed" | "mismatch" | "expired" | "ignored" | "replayed";

/** Handles one incoming message. Idempotent on the message id. Replies are fire-and-forget. */
export async function handleMessage(config: WhatsAppConfig, msg: IncomingMessage): Promise<Outcome> {
  if (typeof msg.id !== "string" || typeof msg.from !== "string") return "ignored";
  try {
    await prisma.whatsAppMessage.create({ data: { id: msg.id } });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return "replayed";
    throw err;
  }
  const from = toE164(msg.from);
  const reply = (text: string) => {
    if (config.replyEnabled) void sendText(config, msg.from as string, text);
  };
  const buttonId = msg.type === "interactive" && msg.interactive?.type === "button_reply" ? msg.interactive.button_reply?.id : undefined;
  if (typeof buttonId === "string") return handleButton(config, msg.from, from, buttonId, reply);

  const body = msg.type === "text" && typeof msg.text?.body === "string" ? msg.text.body : "";
  const code = extractCode(body);
  if (!code) return "ignored";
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
  // The code alone never signs in: the number's owner must also tap "Yes" on a prompt naming the device.
  const claimed = await prisma.whatsAppLoginChallenge.updateMany({
    where: { id: challenge.id, status: "PENDING", expiresAt: { gt: new Date() } },
    data: { status: "AWAITING_CONFIRM" },
  });
  if (claimed.count === 0) {
    reply(EXPIRED_REPLY_TEXT);
    return "expired";
  }
  const sent = await sendButtons(config, msg.from, confirmText(challenge.device, challenge.createdAt), [
    { id: `${YES}${challenge.id}`, title: "Yes, log me in" },
    { id: `${NO}${challenge.id}`, title: "No, it wasn't me" },
  ]);
  if (!sent) {
    await prisma.whatsAppLoginChallenge.updateMany({ where: { id: challenge.id, status: "AWAITING_CONFIRM" }, data: { status: "FAILED" } });
    return "failed";
  }
  return "awaiting";
}

/** A tap on the confirm prompt: bound to the challenge in the button id, the number it was made for, and its expiry. */
async function handleButton(config: WhatsAppConfig, to: string, from: string, buttonId: string, reply: (text: string) => void): Promise<Outcome> {
  const yes = buttonId.startsWith(YES);
  if (!yes && !buttonId.startsWith(NO)) return "ignored";
  const id = buttonId.slice(yes ? YES.length : NO.length);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return "ignored";
  const done = await prisma.whatsAppLoginChallenge.updateMany({
    where: { id, phone: from, status: "AWAITING_CONFIRM", expiresAt: { gt: new Date() } },
    data: yes ? { status: "VERIFIED", verifiedAt: new Date() } : { status: "DENIED" },
  });
  if (done.count === 0) {
    reply(EXPIRED_REPLY_TEXT);
    return "expired";
  }
  if (!yes) {
    void sendText(config, to, DENIED_REPLY_TEXT);
    return "denied";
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
