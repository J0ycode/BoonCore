import type { Prisma } from "../../generated/prisma/client.js";
import { assertLocationAllowed, hasFullAccess, type StaffRef } from "../../lib/access.js";
import { prisma } from "../../lib/prisma.js";
import { applyStockChange } from "../../lib/stock.js";
import { HttpError } from "../../middleware/error.js";
import { createProductTx, createVariantTx, withConflicts } from "../admin-products/service.js";
import { itemKey } from "../purchase-bills/template.js";
import type { ReceiveInput } from "./schema.js";

type Tx = Prisma.TransactionClient;

/** Stock added from Products without a bill linked. With a bill it is "PURCHASE_BILL" + the bill id. */
export const RECEIPT_REF_TYPE = "STOCK_RECEIPT";
/** The reversal of a receipt; refId is the receipt's movement id, so each receipt is undone at most once. */
export const RECEIPT_UNDO_REF_TYPE = "STOCK_RECEIPT_UNDO";

/** Product listing price follows its cheapest active variant (same rule as the store product editor). */
async function syncProductHeadline(tx: Tx, productId: number) {
  const variants = await tx.productVariant.findMany({ where: { productId }, select: { price: true, mrp: true, isActive: true } });
  if (!variants.length) return;
  const pool = variants.some((v) => v.isActive) ? variants.filter((v) => v.isActive) : variants;
  const cheapest = pool.reduce((a, b) => (b.price < a.price ? b : a));
  await tx.product.update({ where: { id: productId }, data: { price: cheapest.price, mrp: cheapest.mrp } });
}

const billNote = (bill: { id: number; billNumber: string | null; supplier: { name: string } | null }) =>
  `Purchase bill ${bill.billNumber ?? `#${bill.id}`}${bill.supplier ? ` from ${bill.supplier.name}` : ""}`.slice(0, 200);

type Entry = {
  variantId: number
  qty: number
  unitCost: number | null
  mrp: number
  sellingPrice: number
  updateMrp: boolean
  updatePrice: boolean
};

/**
 * Add product, in one transaction: creates the product (or the new sizes of an existing one), then for each size one
 * RECEIVE movement into the chosen location, the ticked MRP / price updates, and the unit cost as the size's purchase
 * price. With a bill linked, each size also becomes a line on the bill (with where it went), the product takes the
 * bill's dealer if it has none, and the dealer's item mapping is learnt.
 * `withCost`: owner/developer; from anyone else costs are ignored (purchase prices are theirs only).
 */
export async function receiveStock(input: ReceiveInput, userId: number, withCost: boolean) {
  return withConflicts(() =>
    prisma.$transaction(
      async (tx) => {
        const location = await tx.location.findUnique({ where: { id: input.locationId }, select: { id: true, name: true, type: true, active: true } });
        if (location?.type === "ONLINE") throw new HttpError(400, "Add stock to the store room or a shop; the website sells their stock");
        if (!location || !location.active) throw new HttpError(404, "Location not found");

        let bill: { id: number; billNumber: string | null; supplierId: number | null; supplier: { name: string } | null; lastLine: number } | null = null;
        if (input.billId) {
          // One entry at a time per bill, so line numbers never collide.
          await tx.$queryRaw`SELECT id FROM "PurchaseBill" WHERE id = ${input.billId} FOR UPDATE`;
          const found = await tx.purchaseBill.findUnique({
            where: { id: input.billId },
            select: {
              id: true,
              status: true,
              extractStatus: true,
              billNumber: true,
              supplierId: true,
              supplier: { select: { name: true } },
              items: { select: { line: true }, orderBy: { line: "desc" }, take: 1 },
            },
          });
          if (!found) throw new HttpError(404, "Bill not found");
          if (found.status === "DISCARDED") throw new HttpError(409, "This bill was discarded");
          if (found.extractStatus === "PENDING" || found.extractStatus === "RUNNING") throw new HttpError(409, "The bill is still being read. Try again in a moment");
          bill = { ...found, lastLine: found.items[0]?.line ?? 0 };
        }

        const cost = (c: number | null | undefined) => (withCost ? (c ?? null) : null);
        const entries: Entry[] = [];
        const touchedProducts = new Set<number>();
        let productId: number;
        if (input.product) {
          const product = withCost ? input.product : { ...input.product, variants: input.product.variants.map(({ costPrice: _ignored, ...v }) => v) };
          productId = await createProductTx(tx, product);
          const variants = await tx.productVariant.findMany({ where: { productId }, orderBy: { id: "asc" }, select: { id: true, sku: true, mrp: true, price: true } });
          const bySku = new Map(variants.map((v) => [v.sku.toUpperCase(), v]));
          for (const s of input.newSizes) {
            // Sizes are created in input order, so `index` lines up with the id order.
            const v = s.index !== undefined ? variants[s.index] : bySku.get(s.sku.toUpperCase());
            if (!v) throw new HttpError(400, `Size ${s.index !== undefined ? s.index + 1 : s.sku} is not one of the product's sizes`);
            entries.push({ variantId: v.id, qty: s.qty, unitCost: cost(s.unitCost), mrp: v.mrp, sellingPrice: v.price, updateMrp: false, updatePrice: false });
          }
        } else {
          productId = input.productId!;
          const product = await tx.product.findUnique({ where: { id: productId }, select: { variants: { select: { id: true, mrp: true, price: true } } } });
          if (!product) throw new HttpError(404, "Product not found");
          const own = new Map(product.variants.map((v) => [v.id, v]));
          for (const s of input.sizes) {
            if (s.newSize) {
              const { costPrice, ...size } = s.newSize;
              const created = await createVariantTx(tx, productId, withCost ? { ...size, costPrice: costPrice ?? s.unitCost ?? null } : size);
              touchedProducts.add(productId);
              entries.push({ variantId: created.id, qty: s.qty, unitCost: cost(s.unitCost), mrp: size.mrp, sellingPrice: size.price, updateMrp: false, updatePrice: false });
              continue;
            }
            const v = own.get(s.variantId!);
            if (!v) throw new HttpError(400, "This size does not belong to the product");
            entries.push({
              variantId: v.id,
              qty: s.qty,
              unitCost: cost(s.unitCost),
              mrp: s.mrp ?? v.mrp,
              sellingPrice: s.sellingPrice ?? v.price,
              updateMrp: s.updateMrp && s.mrp != null,
              updatePrice: s.updatePrice && s.sellingPrice != null,
            });
          }
        }
        // Same rule as stock imports: a product keeps the first dealer it came from.
        if (bill?.supplierId) await tx.product.updateMany({ where: { id: productId, supplierId: null }, data: { supplierId: bill.supplierId } });

        const variants = await tx.productVariant.findMany({
          where: { id: { in: entries.map((e) => e.variantId) } },
          select: { id: true, label: true, sku: true, product: { select: { name: true } } },
        });
        const labelOf = new Map(variants.map((v) => [v.id, v.label]));
        const skuOf = new Map(variants.map((v) => [v.id, v.sku]));
        const nameOf = new Map(variants.map((v) => [v.id, `${v.product.name} ${v.label}`.slice(0, 300)]));
        const note = bill ? billNote(bill) : `Received into ${location.name}`.slice(0, 200);
        let nextLine = (bill?.lastLine ?? 0) + 1;
        const out: { movementId: number; variantId: number; label: string; sku: string; qty: number }[] = [];
        for (const e of entries) {
          const movementId = (await applyStockChange(tx, {
            variantId: e.variantId,
            locationId: location.id,
            delta: e.qty,
            reason: "RECEIVE",
            refType: bill ? "PURCHASE_BILL" : RECEIPT_REF_TYPE,
            refId: bill?.id,
            note,
            userId,
          }))!;
          out.push({ movementId, variantId: e.variantId, label: labelOf.get(e.variantId) ?? "", sku: skuOf.get(e.variantId) ?? "", qty: e.qty });

          if (e.updateMrp || e.updatePrice || e.unitCost !== null) {
            const v = await tx.productVariant.findUniqueOrThrow({ where: { id: e.variantId }, select: { mrp: true, price: true, productId: true } });
            const mrp = e.updateMrp ? e.mrp : v.mrp;
            const price = e.updatePrice ? e.sellingPrice : v.price;
            if (price > mrp) throw new HttpError(400, `${labelOf.get(e.variantId)}: selling price cannot be above MRP`);
            // The latest unit cost becomes the size's purchase price.
            await tx.productVariant.update({ where: { id: e.variantId }, data: { mrp, price, ...(e.unitCost !== null ? { costPrice: e.unitCost } : {}) } });
            if (e.updateMrp || e.updatePrice) touchedProducts.add(v.productId);
          }

          if (bill) {
            const description = nameOf.get(e.variantId)!;
            await tx.purchaseBillItem.create({
              data: {
                billId: bill.id,
                line: nextLine++,
                description,
                qty: e.qty,
                unitCost: e.unitCost,
                mrp: e.mrp,
                sellingPrice: e.sellingPrice,
                variantId: e.variantId,
                updateMrp: e.updateMrp,
                updatePrice: e.updatePrice,
                received: true,
                locationId: location.id,
                movementId,
              },
            });
            if (bill.supplierId) {
              const key = itemKey(description);
              await tx.supplierItemMap.upsert({
                where: { supplierId_key: { supplierId: bill.supplierId, key } },
                create: { supplierId: bill.supplierId, key, variantId: e.variantId },
                update: { variantId: e.variantId, timesUsed: { increment: 1 } },
              });
            }
          }
        }
        for (const touched of touchedProducts) await syncProductHeadline(tx, touched);
        return {
          productId,
          created: !!input.product,
          location: { id: location.id, name: location.name },
          billId: bill?.id ?? null,
          entries: out,
          units: entries.reduce((a, e) => a + e.qty, 0),
        };
      },
      { timeout: 30_000 },
    ),
  );
}

/**
 * Takes one entry back out of stock: a negative RECEIVE movement at the same location (so "stock added" nets out),
 * and, if a bill was linked, its bill line goes and the dealer mapping it taught is unlearnt. Allowed whatever the
 * bill's status. A product created for it stays in Products; MRP / price / purchase price changes are not undone.
 */
export async function undoReceipt(movementId: number, staff: StaffRef) {
  const userId = staff.id;
  return prisma.$transaction(async (tx) => {
    // Locks the receipt, so two undos of it run one after the other.
    await tx.$queryRaw`SELECT id FROM "StockMovement" WHERE id = ${movementId} FOR UPDATE`;
    const m = await tx.stockMovement.findUnique({
      where: { id: movementId },
      select: { id: true, variantId: true, locationId: true, delta: true, reason: true, refType: true, note: true, variant: { select: { productId: true } } },
    });
    const item = m && (await tx.purchaseBillItem.findUnique({ where: { movementId }, select: { id: true, description: true, variantId: true, bill: { select: { supplierId: true } } } }));
    if (!m || m.reason !== "RECEIVE" || m.delta <= 0 || !(m.refType === RECEIPT_REF_TYPE || item)) {
      throw new HttpError(404, "This stock entry was not added from Add product");
    }
    // Same rules as adding it: only someone allowed at that location, and bill-linked entries only by the owner.
    await assertLocationAllowed(staff, m.locationId, "inventory");
    if (item && !hasFullAccess(staff.role)) throw new HttpError(403, "Only the owner can undo an entry linked to a purchase bill");
    if (await tx.stockMovement.count({ where: { refType: RECEIPT_UNDO_REF_TYPE, refId: movementId } })) throw new HttpError(409, "This entry was already undone");

    try {
      await applyStockChange(tx, {
        variantId: m.variantId,
        locationId: m.locationId,
        delta: -m.delta,
        reason: "RECEIVE",
        refType: RECEIPT_UNDO_REF_TYPE,
        refId: movementId,
        note: `Undo: ${m.note ?? "stock received"}`.slice(0, 200),
        userId,
      });
    } catch (err) {
      if (err instanceof HttpError && err.status === 409) {
        throw new HttpError(409, "Some of these pieces were already sold or moved, so this entry cannot be undone");
      }
      throw err;
    }

    if (item) {
      const supplierId = item.bill.supplierId;
      if (supplierId) {
        const where = { supplierId_key: { supplierId, key: itemKey(item.description) } };
        const map = await tx.supplierItemMap.findUnique({ where, select: { variantId: true, timesUsed: true } });
        if (map?.variantId === item.variantId) {
          if (map.timesUsed > 1) await tx.supplierItemMap.update({ where, data: { timesUsed: { decrement: 1 } } });
          else await tx.supplierItemMap.delete({ where });
        }
      }
      await tx.purchaseBillItem.delete({ where: { id: item.id } });
    }
    return { movementId, productId: m.variant.productId, billLineRemoved: !!item };
  });
}
