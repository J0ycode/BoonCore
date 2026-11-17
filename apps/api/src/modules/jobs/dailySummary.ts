import { z } from "zod";
import { getMailer, mailConfigured } from "../../lib/mailer.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { MARKING_ROLES } from "../attendance/service.js";
import { salesReport, topProducts } from "../ops/reports.js";
import { claimRun, finishRun, istClock, safeMessage } from "./runs.js";

/** Stored as plain Setting rows: not secrets, and editable by the OWNER (service settings are DEVELOPER only). */
const ENABLED_KEY = "dailySummary.enabled";
const RECIPIENTS_KEY = "dailySummary.recipients";
const TOP_PRODUCTS = 5;
const NOTABLE_LIMIT = 15;

const emailList = z
  .string()
  .max(2000)
  .transform((s) => [...new Set(s.split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))])
  .pipe(z.array(z.email().max(254)).max(20));

export const dailySummaryConfigBody = z.object({ enabled: z.boolean(), recipients: emailList }).strict();

/** Active OWNER emails: the recipients when none are saved. */
async function ownerEmails() {
  const owners = await prisma.user.findMany({ where: { role: "OWNER", active: true, email: { not: null } }, select: { email: true }, orderBy: { id: "asc" } });
  return owners.map((o) => o.email!).filter(Boolean);
}

export async function dailySummaryConfig() {
  const rows = await prisma.setting.findMany({ where: { key: { in: [ENABLED_KEY, RECIPIENTS_KEY] } } });
  const value = (key: string) => rows.find((r) => r.key === key)?.value;
  const saved = (value(RECIPIENTS_KEY) ?? "").split(",").filter(Boolean);
  const defaults = await ownerEmails();
  return {
    // On unless turned off.
    enabled: value(ENABLED_KEY) !== "false",
    recipients: saved,
    defaultRecipients: defaults,
    effectiveRecipients: saved.length ? saved : defaults,
    smtpConfigured: mailConfigured(),
  };
}

export async function saveDailySummaryConfig(input: z.infer<typeof dailySummaryConfigBody>) {
  await prisma.$transaction([
    prisma.setting.upsert({ where: { key: ENABLED_KEY }, create: { key: ENABLED_KEY, value: String(input.enabled) }, update: { value: String(input.enabled) } }),
    prisma.setting.upsert({
      where: { key: RECIPIENTS_KEY },
      create: { key: RECIPIENTS_KEY, value: input.recipients.join(",") },
      update: { value: input.recipients.join(",") },
    }),
  ]);
  return dailySummaryConfig();
}

const inr = (paise: number) => `Rs ${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const ist = (d: Date) => d.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });

/** Everything the email reports for one IST day. */
export async function collectDailySummary(ymd: string) {
  const range = { from: ymd, to: ymd, groupBy: "day" as const };
  const start = new Date(`${ymd}T00:00:00+05:30`);
  const end = new Date(start.getTime() + 24 * 3600_000);
  const day = new Date(`${ymd}T00:00:00Z`);
  const [sales, top, toPack, lowStock, staff, attendance, refunds, overCap, withdrawals, voids, posReturns, alerts] = await Promise.all([
    salesReport(range),
    topProducts(range),
    prisma.order.count({ where: { channel: "ONLINE", status: "PAID" } }),
    prisma.inventoryLevel.count({
      where: {
        location: { active: true },
        variant: { isActive: true, product: { isActive: true } },
        quantity: { lte: prisma.inventoryLevel.fields.lowStockThreshold },
      },
    }),
    prisma.user.findMany({ where: { active: true, role: { in: [...MARKING_ROLES] } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.attendance.findMany({ where: { date: day, status: { not: "REJECTED" } }, select: { userId: true } }),
    prisma.refundTask.aggregate({ where: { status: "TODO" }, _count: true, _sum: { amount: true } }),
    prisma.posSale.findMany({
      where: { createdAt: { gte: start, lt: end }, approverId: { not: null } },
      orderBy: { createdAt: "asc" },
      take: NOTABLE_LIMIT,
      select: { createdAt: true, cashierName: true, approverName: true, location: { select: { name: true } }, order: { select: { orderNo: true, total: true, discount: true } } },
    }),
    prisma.posCashEntry.findMany({
      where: { day, type: "WITHDRAWAL", voidedAt: null },
      orderBy: { createdAt: "asc" },
      take: NOTABLE_LIMIT,
      select: { amount: true, category: true, createdByName: true, approverName: true, createdAt: true, location: { select: { name: true } } },
    }),
    prisma.posCashEntry.findMany({
      where: { voidedAt: { gte: start, lt: end } },
      orderBy: { voidedAt: "asc" },
      take: NOTABLE_LIMIT,
      select: { type: true, amount: true, voidedByName: true, voidReason: true, location: { select: { name: true } } },
    }),
    prisma.posReturn.count({ where: { createdAt: { gte: start, lt: end } } }),
    prisma.activityLog.findMany({
      where: { createdAt: { gte: start, lt: end }, severity: { in: ["WARNING", "SECURITY"] } },
      orderBy: { createdAt: "asc" },
      take: NOTABLE_LIMIT,
      select: { createdAt: true, severity: true, summary: true },
    }),
  ]);
  const present = new Set(attendance.map((a) => a.userId));
  return {
    date: ymd,
    pos: { orders: sales.byChannel.POS.orders, revenue: sales.byChannel.POS.revenue, byShop: sales.byLocation },
    online: { orders: sales.byChannel.ONLINE.orders, revenue: sales.byChannel.ONLINE.revenue },
    total: sales.totals,
    topProducts: top.byRevenue.slice(0, TOP_PRODUCTS),
    ordersToPack: toPack,
    lowStockCount: lowStock,
    attendance: {
      present: staff.filter((s) => present.has(s.id)).map((s) => s.name),
      absent: staff.filter((s) => !present.has(s.id)).map((s) => s.name),
    },
    refundsToDo: { count: refunds._count, amount: refunds._sum.amount ?? 0 },
    discountsOverCap: overCap,
    cashWithdrawals: withdrawals,
    cashVoids: voids,
    posReturns,
    alerts,
  };
}

export type DailySummary = Awaited<ReturnType<typeof collectDailySummary>>;

/** Plain-text email body. Staff names appear (it goes to the owners); no customer details. */
export function formatDailySummary(s: DailySummary): { subject: string; text: string } {
  const lines: string[] = [];
  const add = (...l: string[]) => lines.push(...l);
  add(`Boon Baby daily summary for ${s.date}`, "");
  add("SALES");
  add(`Total: ${inr(s.total.revenue)} from ${s.total.orders} order(s), discounts ${inr(s.total.discount)}`);
  add(`Shops (POS): ${inr(s.pos.revenue)} from ${s.pos.orders} bill(s)`);
  for (const shop of s.pos.byShop) add(`  - ${shop.name}: ${inr(shop.revenue)} (${shop.orders} bill(s))`);
  add(`Website: ${inr(s.online.revenue)} from ${s.online.orders} order(s)`, "");
  add("TOP PRODUCTS");
  if (s.topProducts.length === 0) add("  No sales today");
  for (const p of s.topProducts) add(`  - ${p.name}: ${p.qty} sold, ${inr(p.revenue)}`);
  add("", "TO DO");
  add(`Website orders waiting to pack: ${s.ordersToPack}`);
  add(`Low-stock items: ${s.lowStockCount}`);
  add(`Refunds to do: ${s.refundsToDo.count}${s.refundsToDo.count ? ` (${inr(s.refundsToDo.amount)})` : ""}`, "");
  add("ATTENDANCE");
  add(`Present (${s.attendance.present.length}): ${s.attendance.present.join(", ") || "none"}`);
  add(`Absent (${s.attendance.absent.length}): ${s.attendance.absent.join(", ") || "none"}`, "");
  add("STAFF ACTIVITY");
  add(`Discounts above the staff cap (approved): ${s.discountsOverCap.length}`);
  for (const d of s.discountsOverCap) {
    add(`  - ${ist(d.createdAt)} ${d.location.name}: bill ${d.order.orderNo} ${inr(d.order.total)}, discount ${inr(d.order.discount)}, by ${d.cashierName}, approved by ${d.approverName ?? "unknown"}`);
  }
  add(`Cash withdrawals: ${s.cashWithdrawals.length}`);
  for (const w of s.cashWithdrawals) {
    add(`  - ${ist(w.createdAt)} ${w.location.name}: ${inr(w.amount)} (${w.category}) by ${w.createdByName}${w.approverName ? `, approved by ${w.approverName}` : ""}`);
  }
  add(`Voided cash entries: ${s.cashVoids.length}`);
  for (const v of s.cashVoids) add(`  - ${v.location.name}: ${v.type.toLowerCase()} ${inr(v.amount)} voided by ${v.voidedByName ?? "unknown"}: ${v.voidReason ?? ""}`);
  add(`Shop returns: ${s.posReturns}`);
  add(`Warnings and security events: ${s.alerts.length}`);
  for (const a of s.alerts) add(`  - ${ist(a.createdAt)} [${a.severity}] ${a.summary}`);
  add("", "Sent automatically at 21:30 IST. Turn it off or change who gets it in Ops > Daily email.");
  return { subject: `Boon Baby daily summary ${s.date}: ${inr(s.total.revenue)}`, text: lines.join("\n") };
}

async function sendSummary(ymd: string, recipients: string[]) {
  const { subject, text } = formatDailySummary(await collectDailySummary(ymd));
  // One message per recipient so addresses are not shared between them.
  for (const to of recipients) await getMailer().send({ to, subject, text });
}

let warnedNoSmtp = false;

/**
 * The 21:30 IST run. Off, no SMTP or no recipients: nothing is claimed, so a fix later that evening still sends.
 * Otherwise the JobRun row for the IST date makes it at most once a day across restarts and processes.
 */
export async function runDailySummary(now = new Date()): Promise<"sent" | "skipped" | "already" | "failed"> {
  const config = await dailySummaryConfig();
  if (!config.enabled) return "skipped";
  if (!config.smtpConfigured) {
    if (!warnedNoSmtp) console.warn("[daily-summary] SMTP is not configured; the daily summary email is skipped");
    warnedNoSmtp = true;
    return "skipped";
  }
  if (config.effectiveRecipients.length === 0) return "skipped";
  const ymd = istClock(now).ymd;
  const id = await claimRun("daily-summary", ymd);
  if (id === null) return "already";
  try {
    await sendSummary(ymd, config.effectiveRecipients);
    await finishRun(id, "OK", `Sent to ${config.effectiveRecipients.length} recipient(s)`);
    return "sent";
  } catch (err) {
    const detail = safeMessage(err);
    console.error(`[daily-summary] failed: ${detail}`);
    await finishRun(id, "FAILED", detail);
    return "failed";
  }
}

/** Ops "Send test now": today's figures so far, to the configured recipients, without touching the daily lock. */
export async function sendDailySummaryTest(now = new Date()) {
  const config = await dailySummaryConfig();
  if (!config.smtpConfigured) throw new HttpError(400, "Email is not set up: fill in the SMTP settings first");
  if (config.effectiveRecipients.length === 0) throw new HttpError(400, "No recipients: add an email address or give an owner an email");
  try {
    await sendSummary(istClock(now).ymd, config.effectiveRecipients);
  } catch (err) {
    console.error(`[daily-summary] test failed: ${safeMessage(err)}`);
    throw new HttpError(502, "The mail server did not accept the email. Check the SMTP settings");
  }
  return { sentTo: config.effectiveRecipients };
}
