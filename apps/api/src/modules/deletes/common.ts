import type { Request } from "express";
import type { Prisma } from "../../generated/prisma/client.js";
import { HttpError } from "../../middleware/error.js";
import { assertCurrentPassword } from "../credentials/reauth.js";

export type Tx = Prisma.TransactionClient;

/** Who is deleting, carried into the audit row. */
export type Actor = { id: number; ip: string | null };

export const actorOf = (req: Request): Actor => ({ id: req.staff!.id, ip: req.ip ?? null });

/** Re-auth for every delete (rate-limited by the credentials helper). A wrong password is a 403 here. */
export async function verifyPassword(actor: Actor, password: string) {
  try {
    await assertCurrentPassword(actor.id, password);
  } catch (err) {
    if (err instanceof HttpError && err.status === 400) throw new HttpError(403, "Your password is incorrect");
    throw err;
  }
}

/**
 * Writes the audit row inside the delete's transaction. `fields` hold the reason and counts
 * (e.g. "items:3", "restocked:yes") — never names, phones, emails or addresses.
 */
export async function auditDelete(
  tx: Tx,
  actor: Actor,
  entry: { action: string; targetType: string; targetId: string | number; reason: string; counts?: Record<string, number | string> },
) {
  const counts = Object.entries(entry.counts ?? {}).map(([k, v]) => `${k}:${v}`);
  await tx.auditLog.create({
    data: {
      actorId: actor.id,
      action: entry.action,
      targetType: entry.targetType,
      targetId: String(entry.targetId),
      fields: [`reason:${entry.reason}`, ...counts],
      ip: actor.ip,
    },
  });
}

/** Postgres-side timeout headroom for deletes that touch many rows (cascade customer, bulk). */
export const TX_OPTIONS = { timeout: 30_000, maxWait: 10_000 } as const;

/** Parses the delete body with `schema` and checks the password; every delete route starts here. */
export async function authorise<T extends { password: string }>(req: Request, schema: { parse: (v: unknown) => T }) {
  const input = schema.parse(req.body);
  const actor = actorOf(req);
  await verifyPassword(actor, input.password);
  return { input, actor };
}
