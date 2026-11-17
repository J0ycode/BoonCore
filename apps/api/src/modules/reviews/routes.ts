import { Router } from "express";
import { z } from "zod";
import { requireCustomer } from "../../lib/auth.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";

/** Plain text only: control characters and angle brackets are rejected rather than escaped. */
const plainText = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((s) => !/[<>\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(s), "Plain text only");

const reviewBody = z.object({
  rating: z.number().int().min(1).max(5),
  title: plainText(1, 120).optional(),
  body: plainText(10, 2000),
});
const slugParam = z.object({ slug: z.string().trim().min(1).max(200) });
const reviewsQuery = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

const PURCHASED = ["PAID", "PACKED", "SHIPPED", "DELIVERED"] as const;

export async function ratingSummary(productId: number) {
  const agg = await prisma.review.aggregate({ where: { productId }, _avg: { rating: true }, _count: { _all: true } });
  return {
    avgRating: agg._avg.rating === null ? null : Math.round(agg._avg.rating * 10) / 10,
    reviewCount: agg._count._all,
  };
}

const activeProduct = async (slug: string) => {
  const product = await prisma.product.findFirst({ where: { slug, isActive: true, websiteStatus: "LIVE" }, select: { id: true } });
  if (!product) throw new HttpError(404, "Product not found");
  return product;
};

const reviewSelect = {
  id: true,
  rating: true,
  title: true,
  body: true,
  createdAt: true,
  customerId: true,
  customer: { select: { name: true } },
} as const;

const toPublic = (
  { customer, customerId, ...r }: { customer: { name: string }; customerId: number } & Record<string, unknown>,
  verified: Set<number>,
) => ({
  ...r,
  // First name only: reviews are public.
  author: customer.name.trim().split(/\s+/)[0],
  verifiedBuyer: verified.has(customerId),
});

/** Of these customers, the ones with a delivered order containing the product ("Verified buyer"). One query. */
async function verifiedBuyers(productId: number, customerIds: number[]) {
  if (customerIds.length === 0) return new Set<number>();
  const rows = await prisma.order.findMany({
    where: { customerId: { in: customerIds }, status: "DELIVERED", items: { some: { productId } } },
    distinct: ["customerId"],
    select: { customerId: true },
  });
  return new Set(rows.map((r) => r.customerId));
}

export const reviewsRouter = Router();

reviewsRouter.get("/products/:slug/reviews", async (req, res) => {
  const { slug } = slugParam.parse(req.params);
  const { page, limit } = reviewsQuery.parse(req.query);
  const product = await activeProduct(slug);
  const [summary, rows] = await Promise.all([
    ratingSummary(product.id),
    prisma.review.findMany({
      where: { productId: product.id },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
      select: reviewSelect,
    }),
  ]);
  const verified = await verifiedBuyers(product.id, rows.map((r) => r.customerId));
  res.json({
    ...summary,
    items: rows.map((r) => toPublic(r, verified)),
    total: summary.reviewCount,
    page,
    pageCount: Math.max(1, Math.ceil(summary.reviewCount / limit)),
  });
});

reviewsRouter.post("/products/:slug/reviews", requireCustomer, async (req, res) => {
  const { slug } = slugParam.parse(req.params);
  const { rating, title, body } = reviewBody.parse(req.body);
  const product = await activeProduct(slug);
  const customerId = req.customerId!;
  const purchased = await prisma.orderItem.findFirst({
    where: { productId: product.id, order: { customerId, status: { in: [...PURCHASED] } } },
    select: { id: true },
  });
  if (!purchased) throw new HttpError(403, "Only customers who bought this product can review it");
  const existing = await prisma.review.findUnique({
    where: { productId_customerId: { productId: product.id, customerId } },
    select: { id: true },
  });
  if (existing) throw new HttpError(409, "You have already reviewed this product");
  try {
    const review = await prisma.review.create({
      data: { productId: product.id, customerId, rating, title: title ?? null, body },
      select: reviewSelect,
    });
    res.status(201).json({ review: toPublic(review, await verifiedBuyers(product.id, [customerId])) });
  } catch (err) {
    // Two simultaneous submissions: the unique index decides.
    if ((err as { code?: string }).code === "P2002") throw new HttpError(409, "You have already reviewed this product");
    throw err;
  }
});
