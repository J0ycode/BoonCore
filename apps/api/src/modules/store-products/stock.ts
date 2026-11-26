import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";

/**
 * "Stock added" = units that came into the business: RECEIVE movements (purchase bills and manual receipts) and
 * positive ADJUST movements. TRANSFER_IN is never counted: transfers only move stock between our own locations.
 */
const addedWhere: Prisma.StockMovementWhereInput = { OR: [{ reason: "RECEIVE" }, { reason: "ADJUST", delta: { gt: 0 } }] };

/** Sales and their reversals; the negated sum of these deltas is the net units sold. */
const SALE_REASONS = ["POS_SALE", "POS_SALE_DELETED", "POS_SALE_EDIT", "POS_RETURN", "ONLINE_ORDER", "ONLINE_RELEASE", "ORDER_CANCEL", "ORDER_DELETED"] as const;

/** Total units added per product, for the products list. */
export async function stockAddedByProduct(productIds: number[]): Promise<Map<number, number>> {
  if (!productIds.length) return new Map();
  const rows = await prisma.stockMovement.groupBy({
    by: ["variantId"],
    where: { ...addedWhere, variant: { productId: { in: productIds } } },
    _sum: { delta: true },
  });
  const variants = await prisma.productVariant.findMany({ where: { id: { in: rows.map((r) => r.variantId) } }, select: { id: true, productId: true } });
  const productOf = new Map(variants.map((v) => [v.id, v.productId]));
  const out = new Map<number, number>();
  for (const r of rows) {
    const pid = productOf.get(r.variantId)!;
    out.set(pid, (out.get(pid) ?? 0) + (r._sum.delta ?? 0));
  }
  return out;
}

/** Per-size added / sold totals plus the latest stock-ins, for the product page. */
/** `showBills`: purchase bills are owner/developer only, so other roles see "purchase bill" without its id or number. */
export async function productStockSummary(productId: number, showBills = false) {
  const variantWhere = { variant: { productId } };
  const [added, sold, recent] = await Promise.all([
    prisma.stockMovement.groupBy({ by: ["variantId"], where: { ...addedWhere, ...variantWhere }, _sum: { delta: true } }),
    prisma.stockMovement.groupBy({ by: ["variantId"], where: { reason: { in: [...SALE_REASONS] }, ...variantWhere }, _sum: { delta: true } }),
    prisma.stockMovement.findMany({
      where: { ...addedWhere, ...variantWhere },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 30,
      select: {
        id: true,
        createdAt: true,
        delta: true,
        reason: true,
        refType: true,
        refId: true,
        note: true,
        variant: { select: { id: true, label: true } },
        location: { select: { id: true, name: true, code: true } },
        user: { select: { name: true } },
      },
    }),
  ]);
  const billIds = [...new Set(recent.flatMap((m) => (m.refType === "PURCHASE_BILL" && m.refId ? [m.refId] : [])))];
  const bills = showBills && billIds.length
    ? await prisma.purchaseBill.findMany({ where: { id: { in: billIds } }, select: { id: true, billNumber: true } })
    : [];
  const billNo = new Map(bills.map((b) => [b.id, b.billNumber]));
  const addedBy = new Map(added.map((r) => [r.variantId, r._sum.delta ?? 0]));
  const soldBy = new Map(sold.map((r) => [r.variantId, -(r._sum.delta ?? 0)]));
  const sizes = await prisma.productVariant.findMany({ where: { productId }, select: { id: true, label: true }, orderBy: [{ sortOrder: "asc" }, { id: "asc" }] });
  const perSize = sizes.map((s) => ({ variantId: s.id, label: s.label, added: addedBy.get(s.id) ?? 0, sold: soldBy.get(s.id) ?? 0 }));
  return {
    totalAdded: perSize.reduce((n, s) => n + s.added, 0),
    totalSold: perSize.reduce((n, s) => n + s.sold, 0),
    sizes: perSize,
    recent: recent.map((m) => ({
      id: m.id,
      at: m.createdAt,
      qty: m.delta,
      size: m.variant.label,
      location: m.location,
      by: m.user?.name ?? null,
      source:
        m.refType === "PURCHASE_BILL" && m.refId
          ? showBills
            ? { kind: "PURCHASE_BILL" as const, billId: m.refId, billNo: billNo.get(m.refId) ?? null }
            : { kind: "PURCHASE_BILL" as const, billId: null, billNo: null }
          : { kind: m.reason === "RECEIVE" ? ("RECEIVE" as const) : ("ADJUST" as const), note: m.note },
    })),
  };
}
