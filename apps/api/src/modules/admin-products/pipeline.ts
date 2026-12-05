import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { resolveWebCategory } from "../web-categories/service.js";

/**
 * Website pipeline: the store system submits products to the website admin inbox ("From store"). No stock moves;
 * the website sells pooled stock. Accept = DRAFT ("To be processed": photos, description, category are added there),
 * publish = LIVE, reject = back to NOT_LISTED.
 */

export const submitBody = z.object({
  productIds: z.array(z.number().int().positive()).min(1, "Pick at least one product").max(100),
  note: z.string().trim().max(300).transform((s) => s || null).nullish(),
});

/** The website category is picked here when publishing straight from the inbox; optional for To be processed. */
export const acceptBody = z
  .object({ publish: z.boolean(), websiteCategoryId: z.number().int().positive().optional() })
  .refine((b) => !b.publish || b.websiteCategoryId !== undefined, {
    message: "Pick the website category",
    path: ["websiteCategoryId"],
  });
export const rejectBody = z.object({ reason: z.string().trim().min(3, "Give a reason").max(300) });

const submissionInclude = {
  submittedBy: { select: { id: true, name: true } },
  product: {
    select: {
      id: true,
      name: true,
      websiteStatus: true,
      websiteReserve: true,
      isActive: true,
      price: true,
      mrp: true,
      category: { select: { id: true, name: true } },
      websiteCategory: { select: { id: true, name: true } },
      images: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }], take: 1, select: { url: true, alt: true, variants: true } },
      variants: {
        where: { isActive: true },
        orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
        select: { id: true, sku: true, label: true, barcode: true, mrp: true, price: true, stock: true },
      },
    },
  },
} satisfies Prisma.WebsiteSubmissionInclude;

/** Adds the products to the inbox. Products already waiting or already live are skipped, so a double send is harmless. */
export async function submitToWebsite(input: z.infer<typeof submitBody>, userId: number) {
  return prisma.$transaction(async (tx) => {
    const ids = [...new Set(input.productIds)];
    const products = await tx.product.findMany({ where: { id: { in: ids } }, select: { id: true, isActive: true, websiteStatus: true } });
    if (products.length !== ids.length) throw new HttpError(404, "One or more products do not exist");
    if (products.some((p) => !p.isActive)) throw new HttpError(409, "Archived products cannot be sent to the website");
    const waiting = await tx.websiteSubmission.findMany({ where: { productId: { in: ids }, status: "PENDING" }, select: { productId: true } });
    const skip = new Set([...waiting.map((w) => w.productId), ...products.filter((p) => p.websiteStatus === "LIVE").map((p) => p.id)]);
    const fresh = ids.filter((id) => !skip.has(id));
    if (fresh.length) {
      await tx.websiteSubmission.createMany({ data: fresh.map((productId) => ({ productId, note: input.note ?? null, submittedById: userId })) });
    }
    return { submitted: fresh, skipped: ids.filter((id) => skip.has(id)) };
  });
}

export function listPending() {
  return prisma.websiteSubmission.findMany({
    where: { status: "PENDING" },
    include: submissionInclude,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 200,
  });
}

/** Tab badge counts for the website admin Products page. */
export async function pipelineCounts() {
  const [pending, live, draft, notListed, archived] = await prisma.$transaction([
    prisma.websiteSubmission.count({ where: { status: "PENDING" } }),
    prisma.product.count({ where: { isActive: true, websiteStatus: "LIVE" } }),
    prisma.product.count({ where: { isActive: true, websiteStatus: "DRAFT" } }),
    prisma.product.count({ where: { isActive: true, websiteStatus: "NOT_LISTED" } }),
    prisma.product.count({ where: { isActive: false } }),
  ]);
  return { pending, live, draft, notListed, archived };
}

/** Marks a PENDING submission decided. Conditional on PENDING so two clicks cannot both apply. */
async function decide(tx: Prisma.TransactionClient, id: number, data: Prisma.WebsiteSubmissionUncheckedUpdateManyInput) {
  const submission = await tx.websiteSubmission.findUnique({ where: { id }, select: { productId: true } });
  if (!submission) throw new HttpError(404, "Submission not found");
  const { count } = await tx.websiteSubmission.updateMany({ where: { id, status: "PENDING" }, data: { ...data, decidedAt: new Date() } });
  if (count === 0) throw new HttpError(409, "This product has already been handled. Reload and try again");
  return submission.productId;
}

/** Accept moves the product to To be processed (DRAFT) unless it is already live; publish makes it LIVE. */
export async function acceptSubmission(id: number, publish: boolean, userId: number, websiteCategoryId?: number) {
  const productId = await prisma.$transaction(async (tx) => {
    const productId = await decide(tx, id, { status: publish ? "LIVE" : "DRAFT", decidedById: userId });
    if (websiteCategoryId !== undefined) {
      await tx.product.update({ where: { id: productId }, data: { websiteCategoryId: await resolveWebCategory(tx, { websiteCategoryId }) } });
    }
    if (publish) {
      const { count } = await tx.product.updateMany({ where: { id: productId, isActive: true }, data: { websiteStatus: "LIVE" } });
      if (count === 0) throw new HttpError(409, "Restore the product before publishing it");
    } else {
      await tx.product.updateMany({ where: { id: productId, websiteStatus: "NOT_LISTED" }, data: { websiteStatus: "DRAFT" } });
    }
    return productId;
  });
  return { submissionId: id, productId };
}

/** Reject sends the product back to Not listed (a product that is already live stays live). */
export async function rejectSubmission(id: number, reason: string, userId: number) {
  const productId = await prisma.$transaction(async (tx) => {
    const productId = await decide(tx, id, { status: "REJECTED", decidedById: userId, decisionNote: reason });
    await tx.product.updateMany({ where: { id: productId, websiteStatus: { not: "LIVE" } }, data: { websiteStatus: "NOT_LISTED" } });
    return productId;
  });
  return { submissionId: id, productId };
}
