import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";

export async function getWishlist(customerId: number) {
  const rows = await prisma.wishlistItem.findMany({
    where: { customerId },
    orderBy: { createdAt: "desc" },
    select: {
      productId: true,
      product: {
        select: {
          id: true,
          slug: true,
          name: true,
          price: true,
          mrp: true,
          images: { select: { url: true, variants: true }, orderBy: { sortOrder: "asc" }, take: 1 },
        },
      },
    },
  });
  return {
    items: rows.map(({ productId, product: { images, ...product } }) => ({
      productId,
      product: { ...product, image: images[0]?.url ?? null, imageVariants: images[0]?.variants ?? null },
    })),
  };
}

export async function addToWishlist(customerId: number, productId: number) {
  const product = await prisma.product.findFirst({ where: { id: productId, isActive: true, websiteStatus: "LIVE" }, select: { id: true } });
  if (!product) throw new HttpError(404, "Product not found");
  await prisma.wishlistItem.upsert({
    where: { customerId_productId: { customerId, productId } },
    create: { customerId, productId },
    update: {},
  });
}

export async function removeFromWishlist(customerId: number, productId: number) {
  await prisma.wishlistItem.deleteMany({ where: { customerId, productId } });
}
