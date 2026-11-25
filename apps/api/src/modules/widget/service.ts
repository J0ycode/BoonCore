import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import { istYmd } from "../attendance/service.js";
import { billTotals, billsWhere } from "../ops/bills.js";
import { salesReport } from "../ops/reports.js";
import { billsQuery } from "../ops/schema.js";

const DAY_MS = 24 * 3600_000;
/** lastUsedAt is written at most this often per key, so a widget refreshing every few minutes does not write each time. */
const LAST_USED_EVERY_MS = 60_000;

export const hashWidgetToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** A new random key (32 bytes) and its hash. Only the hash is stored; the key is shown once. */
export function newWidgetToken() {
  const token = `bbw_${randomBytes(32).toString("base64url")}`;
  return { token, tokenHash: hashWidgetToken(token) };
}

/** The active key matching `token`, or null. lastUsedAt is refreshed (throttled) on success. */
export async function findWidgetToken(token: string) {
  const tokenHash = hashWidgetToken(token);
  const row = await prisma.widgetToken.findUnique({
    where: { tokenHash },
    include: { createdBy: { select: { role: true, active: true, deletedAt: true } } },
  });
  if (!row || row.revokedAt) return null;
  // A key only works while its creator is still an active, undeleted OWNER or DEVELOPER.
  const creator = row.createdBy;
  if (!creator || !creator.active || creator.deletedAt || (creator.role !== "OWNER" && creator.role !== "DEVELOPER")) {
    return null;
  }
  if (!timingSafeEqual(Buffer.from(row.tokenHash, "hex"), Buffer.from(tokenHash, "hex"))) return null;
  const now = new Date();
  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() >= LAST_USED_EVERY_MS) {
    await prisma.widgetToken.update({ where: { id: row.id }, data: { lastUsedAt: now } });
  }
  return row;
}

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
/** Paise to rupees, and the same amount as "₹1,23,456" (whole rupees) so widgets need no formatting logic. */
const money = (paise: number) => ({ rupees: paise / 100, text: inr.format(Math.round(paise / 100)) });

const istTime = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false });

/**
 * Sales totals for one IST day. Shops use the ops Bills page totals (POS bills created that day at the shop;
 * returns are the refunds on those bills; net = sales - returns). The website uses the ops Reports page
 * (sold ONLINE orders by sale date).
 */
export async function todaySales(day: "today" | "yesterday", now = new Date()) {
  const date = istYmd(day === "yesterday" ? new Date(now.getTime() - DAY_MS) : now);
  const locations = await prisma.location.findMany({
    where: { type: "STORE", active: true },
    orderBy: { id: "asc" },
    select: { id: true, code: true, name: true },
  });
  const [shopTotals, report] = await Promise.all([
    Promise.all(locations.map((l) => billTotals(billsWhere(billsQuery.parse({ from: date, to: date, locationId: l.id }))))),
    salesReport({ from: date, to: date, groupBy: "day" }),
  ]);
  const shops = locations.map((l, i) => {
    const t = shopTotals[i];
    const sales = money(t.sales);
    const returns = money(t.returns);
    const net = money(t.netSales);
    return {
      code: l.code,
      name: l.name,
      bills: t.bills,
      sales: sales.rupees,
      salesText: sales.text,
      returns: returns.rupees,
      returnsText: returns.text,
      net: net.rupees,
      netText: net.text,
    };
  });
  const online = report.byChannel.ONLINE;
  const website = money(online.revenue);
  const total = money(shopTotals.reduce((s, t) => s + t.netSales, 0) + online.revenue);
  return {
    date,
    updatedAt: now.toISOString(),
    /** IST "hh:mm" for widgets. */
    updatedText: istTime.format(now),
    currency: "INR" as const,
    shops,
    website: { orders: online.orders, sales: website.rupees, salesText: website.text },
    total: { net: total.rupees, netText: total.text },
  };
}
