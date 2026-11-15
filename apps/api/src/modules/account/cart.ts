import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { MAX_QTY } from "./schema.js";

const cartItemSelect = {
  variantId: true,
  qty: true,
  variant: {
    select: {
      id: true,
      sku: true,
      label: true,
      price: true,
      mrp: true,
      stock: true,
      product: {
        select: {
          id: true,
          slug: true,
          name: true,
          images: { select: { url: true, variants: true }, orderBy: { sortOrder: "asc" }, take: 1 },
        },
      },
    },
  },
} as const;

export async function getCart(customerId: number) {
  const items = await prisma.cartItem.findMany({
    where: { cart: { customerId } },
    orderBy: { id: "asc" },
    select: cartItemSelect,
  });
  return {
    items: items.map(({ variantId, qty, variant: { label, product, ...variant } }) => ({
      variantId,
      qty,
      variant: {
        ...variant,
        size: label,
        product: { id: product.id, slug: product.slug, name: product.name, image: product.images[0]?.url ?? null, imageVariants: product.images[0]?.variants ?? null },
      },
    })),
  };
}

const cartIdFor = async (customerId: number) =>
  (await prisma.cart.upsert({ where: { customerId }, create: { customerId }, update: {}, select: { id: true } })).id;

export async function setCartItem(customerId: number, variantId: number, qty: number) {
  const variant = await prisma.productVariant.findFirst({
    where: { id: variantId, product: { isActive: true, websiteStatus: "LIVE" } },
    select: { stock: true },
  });
  if (!variant) throw new HttpError(404, "Product not available");
  if (qty > variant.stock) {
    throw new HttpError(409, variant.stock > 0 ? `Only ${variant.stock} left in stock` : "Out of stock", {
      stock: variant.stock,
    });
  }
  const cartId = await cartIdFor(customerId);
  await prisma.cartItem.upsert({
    where: { cartId_variantId: { cartId, variantId } },
    create: { cartId, variantId, qty },
    update: { qty },
  });
  return getCart(customerId);
}

export async function removeCartItem(customerId: number, variantId: number) {
  await prisma.cartItem.deleteMany({ where: { variantId, cart: { customerId } } });
  return getCart(customerId);
}

/**
 * Adds items to a customer's cart inside the given transaction: quantities are summed with the cart and clamped to
 * stock; unknown, inactive or sold-out variants are skipped.
 */
export async function addItemsToCart(
  tx: Prisma.TransactionClient,
  customerId: number,
  items: { variantId: number; qty: number }[],
) {
  const incoming = new Map<number, number>();
  for (const { variantId, qty } of items) incoming.set(variantId, (incoming.get(variantId) ?? 0) + qty);
  if (incoming.size === 0) return;

  const { id: cartId } = await tx.cart.upsert({ where: { customerId }, create: { customerId }, update: {}, select: { id: true } });
  const [variants, existing] = await Promise.all([
    tx.productVariant.findMany({
      where: { id: { in: [...incoming.keys()] }, product: { isActive: true, websiteStatus: "LIVE" } },
      select: { id: true, stock: true },
    }),
    tx.cartItem.findMany({ where: { cartId }, select: { variantId: true, qty: true } }),
  ]);
  const current = new Map(existing.map((i) => [i.variantId, i.qty]));
  for (const v of variants.filter((v) => v.stock > 0)) {
    const qty = Math.min((current.get(v.id) ?? 0) + incoming.get(v.id)!, v.stock, MAX_QTY);
    await tx.cartItem.upsert({
      where: { cartId_variantId: { cartId, variantId: v.id } },
      create: { cartId, variantId: v.id, qty },
      update: { qty },
    });
  }
}

/** Merges a guest cart using the same rules as addItemsToCart. */
export async function mergeCart(customerId: number, items: { variantId: number; qty: number }[]) {
  await prisma.$transaction((tx) => addItemsToCart(tx, customerId, items));
  return getCart(customerId);
}
