import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { filesOf, removeBillFiles } from "../purchase-bills/files.js";
import { auditDelete, TX_OPTIONS, type Actor } from "./common.js";

const verifiedMessage =
  "This bill was verified, so its stock was added to the shop and is part of the stock history. A verified bill cannot be deleted.";
const receivedMessage =
  "Products from this bill were already added to stock. Undo them on the Add products page before deleting the bill.";

/** What deleting a purchase bill removes, or why it cannot be deleted. */
export async function billDeletePreview(id: number) {
  const bill = await prisma.purchaseBill.findUnique({
    where: { id },
    select: { id: true, status: true, files: true, _count: { select: { items: true, folders: true } } },
  });
  if (!bill) throw new HttpError(404, "Bill not found");
  const received = await prisma.purchaseBillItem.count({ where: { billId: id, received: true } });
  return {
    id,
    status: bill.status,
    blocked: bill.status === "VERIFIED" ? verifiedMessage : received ? receivedMessage : null,
    lines: bill._count.items,
    pages: filesOf(bill.files).length,
    folders: bill._count.folders,
  };
}

/**
 * Hard delete of a draft or discarded bill: its lines and folder links go by DB cascade, other bills marked as its
 * duplicate are unmarked, and the stored pages (and thumbnail) are removed after the commit.
 */
export async function deleteBill(id: number, reason: string, actor: Actor) {
  const files = await prisma.$transaction(async (tx) => {
    const bill = await tx.purchaseBill.findUnique({ where: { id }, select: { status: true, extractStatus: true, files: true, thumb: true, billNumber: true, _count: { select: { items: true } } } });
    if (!bill) throw new HttpError(404, "Bill not found");
    if (bill.status === "VERIFIED") throw new HttpError(409, verifiedMessage);
    if (bill.extractStatus === "RUNNING") throw new HttpError(409, "This bill is being read right now. Try again in a minute.");
    // Conditional, so a bill verified (or stocked from) since the check above is never deleted.
    const { count } = await tx.purchaseBill.deleteMany({ where: { id, status: { not: "VERIFIED" }, items: { none: { received: true } } } });
    if (count === 0) throw new HttpError(409, (await tx.purchaseBill.count({ where: { id, status: "VERIFIED" } })) ? verifiedMessage : receivedMessage);
    await tx.purchaseBill.updateMany({ where: { duplicateOfId: id }, data: { duplicateOfId: null } });
    await auditDelete(tx, actor, {
      action: "purchase_bill.delete",
      targetType: "PurchaseBill",
      targetId: id,
      reason,
      counts: { status: bill.status, lines: bill._count.items, pages: filesOf(bill.files).length },
    });
    const stored = filesOf(bill.files).map((f) => ({ key: f.key }));
    if (bill.thumb) stored.push({ key: bill.thumb });
    return stored;
  }, TX_OPTIONS);
  // Files go after the commit so a rolled-back delete never loses the bill's pages.
  await removeBillFiles(files);
}
