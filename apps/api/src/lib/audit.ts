import type { Request } from "express";
import { prisma } from "./prisma.js";

export type AuditEntry = { action: string; targetType: string; targetId?: string | number | null; fields?: string[] };

/** Records a staff action. `fields` are names of what changed, never values. */
export async function audit(req: Request, entry: AuditEntry) {
  await prisma.auditLog.create({
    data: {
      actorId: req.staff?.id ?? null,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId == null ? null : String(entry.targetId),
      fields: entry.fields ?? [],
      ip: req.ip ?? null,
    },
  });
}
