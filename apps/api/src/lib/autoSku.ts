import type { Prisma } from "../generated/prisma/client.js";
import { IST_OFFSET_MS } from "./istTime.js";

type Tx = Prisma.TransactionClient;

/** "B" + 2-digit India-time month the product was added + product id padded to 4 digits (never truncated). */
export function baseSku(productId: number, addedAt: Date): string {
  const month = new Date(addedAt.getTime() + IST_OFFSET_MS).getUTCMonth() + 1;
  return `B${String(month).padStart(2, "0")}${String(productId).padStart(4, "0")}`;
}

/**
 * A free generated SKU for a size of this product: the base SKU if free, else base + "-2", "-3"… Taken means any stored
 * SKU or one in `reserved` (typed SKUs of the same save), compared case-insensitively. Adds the result to `reserved`.
 */
export async function autoSku(tx: Tx, productId: number, addedAt: Date, reserved: Set<string> = new Set()): Promise<string> {
  const base = baseSku(productId, addedAt);
  const rows = await tx.$queryRaw<{ sku: string }[]>`SELECT upper(sku) AS sku FROM "ProductVariant" WHERE upper(sku) = ${base} OR upper(sku) LIKE ${`${base}-%`}`;
  const taken = new Set([...rows.map((r) => r.sku), ...reserved]);
  let sku = base;
  for (let n = 2; taken.has(sku); n++) sku = `${base}-${n}`;
  reserved.add(sku);
  return sku;
}
