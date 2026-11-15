import type { Prisma } from "../generated/prisma/client.js";

/**
 * Returns the next value of a NumberSequence counter (1, 2, 3, ...). The upsert-increment is a single statement,
 * so concurrent callers each get a distinct number. Call inside the transaction that uses the number.
 */
export async function nextNumber(tx: Prisma.TransactionClient, key: string): Promise<number> {
  const row = await tx.numberSequence.upsert({
    where: { key },
    create: { key, value: 1 },
    update: { value: { increment: 1 } },
    select: { value: true },
  });
  return row.value;
}
