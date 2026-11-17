import type { Prisma } from "../../generated/prisma/client.js";
import { getMailer } from "../../lib/mailer.js";
import { prisma } from "../../lib/prisma.js";
import { setting } from "../../lib/serviceSettings.js";
import { HttpError } from "../../middleware/error.js";

type Tx = Prisma.TransactionClient;

/**
 * Called by syncWebsiteStock in the same transaction as every stock change: requests for these variants that now have
 * website stock move from WAITING to PENDING. Sending happens later (dispatchBackInStock), never inside the stock change.
 */
export async function triggerBackInStock(tx: Tx, variantIds: number[]) {
  if (variantIds.length === 0) return;
  await tx.$executeRaw`
    UPDATE "BackInStockRequest" r SET status = 'PENDING', "triggeredAt" = now()
    FROM "ProductVariant" v
    WHERE r."variantId" = v.id AND v.id = ANY(${variantIds}::int[]) AND v.stock > 0 AND v."isActive" AND r.status = 'WAITING'`;
}

export async function createRequest(input: { variantId: number; email?: string; phone?: string }) {
  const variant = await prisma.productVariant.findFirst({
    where: { id: input.variantId, isActive: true, product: { isActive: true, websiteStatus: "LIVE" } },
    select: { id: true, productId: true, stock: true },
  });
  if (!variant) throw new HttpError(404, "Product not found");
  if (variant.stock > 0) throw new HttpError(409, "This size is in stock now");
  const contact = { email: input.email ?? null, phone: input.phone ?? null };
  // One open request per size and contact: asking twice answers the same way without a second row.
  const existing = await prisma.backInStockRequest.findFirst({
    where: {
      variantId: variant.id,
      status: "WAITING",
      OR: [...(contact.email ? [{ email: contact.email }] : []), ...(contact.phone ? [{ phone: contact.phone }] : [])],
    },
    select: { id: true },
  });
  if (existing) return { created: false };
  await prisma.backInStockRequest.create({ data: { productId: variant.productId, variantId: variant.id, ...contact } });
  return { created: true };
}

const smtpConfigured = () => !!setting("smtp.host");

/**
 * Sends the email notices that are due. Without SMTP, or for phone-only requests, they stay PENDING (shown in admin) until
 * WhatsApp sending exists. Returns how many were sent.
 */
export async function dispatchBackInStock({ limit = 50, smtp = smtpConfigured() } = {}) {
  if (!smtp) return 0;
  const due = await prisma.backInStockRequest.findMany({
    where: { status: "PENDING", email: { not: null } },
    orderBy: { triggeredAt: "asc" },
    take: limit,
    select: { id: true, email: true, variant: { select: { label: true, stock: true, product: { select: { name: true, slug: true } } } } },
  });
  const shopUrl = process.env.SHOP_ORIGIN?.split(",")[0] ?? "https://www.boonbaby.in";
  let sent = 0;
  for (const r of due) {
    // Sold out again before the notice went: wait for the next restock.
    if (r.variant.stock <= 0) {
      await prisma.backInStockRequest.updateMany({ where: { id: r.id, status: "PENDING" }, data: { status: "WAITING", triggeredAt: null } });
      continue;
    }
    try {
      await getMailer().send({
        to: r.email!,
        subject: `${r.variant.product.name} is back in stock`,
        text: [
          "Hello,",
          "",
          `Good news: ${r.variant.product.name} (${r.variant.label}) is back in stock at Boon Baby.`,
          "",
          `${shopUrl}/p/${r.variant.product.slug}`,
          "",
          "Stock is limited, so order soon.",
          "",
          "Boon Baby",
        ].join("\n"),
      });
      await prisma.backInStockRequest.update({ where: { id: r.id }, data: { status: "SENT", sentAt: new Date() } });
      sent += 1;
    } catch (err) {
      // Left PENDING; the next run tries again.
      console.error(`[back-in-stock] email failed for request ${r.id}`, err instanceof Error ? err.message : err);
    }
  }
  return sent;
}

export function startBackInStockJob(intervalMs = 5 * 60_000) {
  const timer = setInterval(() => {
    dispatchBackInStock().catch((err) => console.error("[back-in-stock] run failed", err));
  }, intervalMs);
  timer.unref();
  return timer;
}

/** Admin list: per product, how many customers wait, are due a notice, or were told. */
export async function requestSummary() {
  const grouped = await prisma.backInStockRequest.groupBy({ by: ["productId", "status"], _count: { _all: true } });
  const ids = [...new Set(grouped.map((g) => g.productId))];
  const products = await prisma.product.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      name: true,
      slug: true,
      variants: { where: { backInStock: { some: { status: { in: ["WAITING", "PENDING"] } } } }, select: { id: true, label: true, stock: true, _count: { select: { backInStock: { where: { status: { in: ["WAITING", "PENDING"] } } } } } } },
    },
  });
  const items = products.map((p) => {
    const count = (status: string) => grouped.find((g) => g.productId === p.id && g.status === status)?._count._all ?? 0;
    return {
      productId: p.id,
      name: p.name,
      slug: p.slug,
      waiting: count("WAITING"),
      pending: count("PENDING"),
      sent: count("SENT"),
      sizes: p.variants.map((v) => ({ variantId: v.id, label: v.label, inStock: v.stock > 0, open: v._count.backInStock })),
    };
  });
  items.sort((a, b) => b.waiting + b.pending - (a.waiting + a.pending) || a.name.localeCompare(b.name));
  return { items, smtpConfigured: smtpConfigured() };
}

/** The requests of one product, newest first, contact details included (owner only). */
export async function productRequests(productId: number) {
  const items = await prisma.backInStockRequest.findMany({
    where: { productId },
    orderBy: { createdAt: "desc" },
    take: 500,
    select: { id: true, email: true, phone: true, status: true, createdAt: true, triggeredAt: true, sentAt: true, variant: { select: { label: true } } },
  });
  return { items: items.map(({ variant, ...r }) => ({ ...r, size: variant.label })) };
}
