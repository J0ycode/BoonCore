import type { Prisma, PrismaClient } from "../generated/prisma/client.js";

/**
 * Size barcodes. Sizes without a supplier barcode get an EAN-13 in the GS1 in-store range: "20" + a 10-digit number
 * from the Postgres sequence "variant_barcode_seq" + the check digit. nextval() never hands the same number out
 * twice, even to concurrent transactions, and the unique index on ProductVariant.barcode stays the final guard.
 */

type Db = Prisma.TransactionClient | PrismaClient;

export const IN_STORE_PREFIX = "20";

/** GS1 check digit for the first 12 digits of an EAN-13. */
export function ean13CheckDigit(first12: string): number {
  if (!/^\d{12}$/.test(first12)) throw new Error("EAN-13 needs 12 digits before the check digit");
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(first12[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (sum % 10)) % 10;
}

export function isValidEan13(code: string): boolean {
  return /^\d{13}$/.test(code) && ean13CheckDigit(code.slice(0, 12)) === Number(code[12]);
}

/** The EAN-13 for in-store number n (1 .. 9_999_999_999). */
export function inStoreEan13(n: number): string {
  if (!Number.isSafeInteger(n) || n < 1 || n > 9_999_999_999) throw new Error("In-store barcode number out of range");
  const first12 = IN_STORE_PREFIX + String(n).padStart(10, "0");
  return first12 + ean13CheckDigit(first12);
}

/**
 * Barcodes staff may type in: a valid EAN-13, or a supplier Code 128 code (printable ASCII, 1-48 chars).
 * A 13-digit number must carry a correct check digit, which catches most typos.
 */
export function barcodeProblem(code: string): string | null {
  if (/^\d{13}$/.test(code)) return isValidEan13(code) ? null : "EAN-13 check digit is wrong";
  if (!/^[\x21-\x7e]{1,48}$/.test(code)) return "Barcode must be 1-48 letters, digits or symbols with no spaces";
  return null;
}

/** A fresh in-store EAN-13 not used by any size. Skips numbers someone already typed in by hand. */
export async function nextBarcode(db: Db): Promise<string> {
  for (;;) {
    const [{ n }] = await db.$queryRaw<{ n: bigint }[]>`SELECT nextval('variant_barcode_seq') AS n`;
    const code = inStoreEan13(Number(n));
    const taken = await db.productVariant.findUnique({ where: { barcode: code }, select: { id: true } });
    if (!taken) return code;
  }
}

/** Gives every size without a barcode a generated one. Returns how many were filled. Existing barcodes are untouched. */
export async function backfillBarcodes(db: PrismaClient): Promise<number> {
  const missing = await db.productVariant.findMany({ where: { barcode: null }, select: { id: true }, orderBy: { id: "asc" } });
  let filled = 0;
  for (const { id } of missing) {
    const code = await nextBarcode(db);
    // The barcode: null guard keeps a barcode set meanwhile by someone else.
    const { count } = await db.productVariant.updateMany({ where: { id, barcode: null }, data: { barcode: code } });
    filled += count;
  }
  return filled;
}
