import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { WALK_IN_PHONE } from "../pos/service.js";
import { auditDelete, TX_OPTIONS, type Actor, type Tx } from "./common.js";
import type { CustomerDeleteMode } from "./schema.js";
import { deleteOrderTx, failure, type OrderDeleteResult } from "./orders.js";

export const DELETED_CUSTOMER_NAME = "Deleted customer";
/** Not a mobile number (Indian mobiles start 6-9), unique per customer id, and never routable. */
export const anonymisedPhone = (id: number) => `deleted-${id}`;

const loadCustomer = (db: Tx | typeof prisma, id: number) =>
  db.customer.findUnique({ where: { id }, select: { id: true, phone: true, name: true, _count: { select: { orders: true } } } });

function assertDeletable<T extends { phone: string | null }>(customer: T | null): asserts customer is T {
  if (!customer) throw new HttpError(404, "Customer not found");
  if (customer.phone === WALK_IN_PHONE) {
    throw new HttpError(409, "The shared walk-in customer is used by every shop sale and cannot be deleted");
  }
  if (customer.phone?.startsWith("deleted-")) throw new HttpError(409, "This customer was already deleted");
}

export async function customerDeletePreview(id: number) {
  const customer = await loadCustomer(prisma, id);
  assertDeletable(customer);
  const paidOrders = await prisma.order.count({ where: { customerId: id, OR: [{ paidAt: { not: null } }, { posSale: { isNot: null } }] } });
  return {
    id,
    orderCount: customer._count.orders,
    paidOrders,
    /** With orders, the dialog asks for the phone number to be typed back. */
    highImpact: customer._count.orders > 0,
    modes: customer._count.orders > 0 ? (["anonymise", "cascade"] as const) : ([] as const),
  };
}

export type CustomerDeleteResult = { id: number; mode: "deleted" | "anonymised" | "cascade"; orders: OrderDeleteResult[] };

/**
 * No orders: hard delete (DB cascades take addresses, cart, wishlist, reviews, notes, tags; OTP rows go by phone).
 * With orders: `anonymise` keeps the row for the orders' FK and scrubs it; `cascade` deletes every order first.
 * Orders keep their ship* snapshot when anonymising: invoices and GST records must still show where goods went.
 */
export async function deleteCustomerTx(
  tx: Tx,
  id: number,
  opts: { reason: string; mode?: CustomerDeleteMode; restock?: boolean; confirm?: string; skipConfirm?: boolean; via?: string },
  actor: Actor,
): Promise<CustomerDeleteResult> {
  const customer = await loadCustomer(tx, id);
  assertDeletable(customer);
  const orderCount = customer._count.orders;
  if (orderCount > 0) {
    if (!opts.mode) {
      throw new HttpError(409, "This customer has orders. Choose to keep the orders (anonymise) or delete them too.", { needsMode: true });
    }
    // Accounts made by Google or email-code login may have no phone: they confirm with "customer-<id>" instead.
    const phone = customer.phone ?? `customer-${id}`;
    if (!opts.skipConfirm && opts.confirm !== phone && opts.confirm !== phone.slice(-10)) {
      throw new HttpError(400, "Type the customer's phone number to confirm");
    }
  }
  const counts = {
    addresses: await tx.address.count({ where: { customerId: id } }),
    notes: await tx.customerNote.count({ where: { customerId: id } }),
    reviews: await tx.review.count({ where: { customerId: id } }),
  };
  if (customer.phone) await tx.otpRequest.deleteMany({ where: { phone: customer.phone } });

  if (orderCount > 0 && opts.mode === "anonymise") {
    await tx.address.deleteMany({ where: { customerId: id } });
    await tx.cart.deleteMany({ where: { customerId: id } });
    await tx.wishlistItem.deleteMany({ where: { customerId: id } });
    await tx.customerNote.deleteMany({ where: { customerId: id } });
    await tx.customerTag.deleteMany({ where: { customerId: id } });
    await tx.review.deleteMany({ where: { customerId: id } });
    await tx.customer.update({
      where: { id },
      data: {
        name: DELETED_CUSTOMER_NAME,
        phone: anonymisedPhone(id),
        email: null,
        emailVerifiedAt: null,
        googleSub: null,
        tokenVersion: { increment: 1 },
      },
    });
    await auditDelete(tx, actor, {
      action: "customer.anonymise",
      targetType: "Customer",
      targetId: id,
      reason: opts.reason,
      counts: { ...counts, ordersKept: orderCount, ...(opts.via && { via: opts.via }) },
    });
    return { id, mode: "anonymised", orders: [] };
  }

  const orders: OrderDeleteResult[] = [];
  if (orderCount > 0) {
    const nos = await tx.order.findMany({ where: { customerId: id }, select: { orderNo: true }, orderBy: { id: "asc" } });
    for (const { orderNo } of nos) {
      orders.push(await deleteOrderTx(tx, orderNo, { reason: opts.reason, restock: opts.restock, skipConfirm: true, via: `customer:${id}` }, actor));
    }
  }
  await tx.customer.delete({ where: { id } });
  await auditDelete(tx, actor, {
    action: "customer.delete",
    targetType: "Customer",
    targetId: id,
    reason: opts.reason,
    counts: { ...counts, ordersDeleted: orders.length, ...(opts.via && { via: opts.via }) },
  });
  return { id, mode: orderCount > 0 ? "cascade" : "deleted", orders };
}

export const deleteCustomer = (
  id: number,
  opts: { reason: string; mode?: CustomerDeleteMode; restock?: boolean; confirm?: string },
  actor: Actor,
) => prisma.$transaction((tx) => deleteCustomerTx(tx, id, opts, actor), TX_OPTIONS);

export async function bulkDeleteCustomers(ids: number[], opts: { reason: string; mode?: CustomerDeleteMode; restock?: boolean }, actor: Actor) {
  const results: ({ key: string; ok: true; result: CustomerDeleteResult } | ReturnType<typeof failure>)[] = [];
  for (const id of [...new Set(ids)]) {
    try {
      const result = await prisma.$transaction((tx) => deleteCustomerTx(tx, id, { ...opts, skipConfirm: true, via: "bulk" }, actor), TX_OPTIONS);
      results.push({ key: String(id), ok: true, result });
    } catch (err) {
      results.push(failure(String(id), err));
    }
  }
  return results;
}

export async function deleteCustomerNote(customerId: number, noteId: number, reason: string, actor: Actor) {
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.customerNote.deleteMany({ where: { id: noteId, customerId } });
    if (count === 0) throw new HttpError(404, "Note not found");
    await auditDelete(tx, actor, { action: "customer-note.delete", targetType: "CustomerNote", targetId: noteId, reason, counts: { customer: customerId } });
  });
}
