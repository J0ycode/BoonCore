import type { Request } from "express";
import { prisma } from "./prisma.js";

export type AuditEntry = { action: string; targetType: string; targetId?: string | number | null; fields?: string[] };

/** Records a staff action. `fields` are names of what changed, never values. */
export async function audit(req: Request, entry: AuditEntry) {
  // The activity feed row for this request picks up the same field names.
  if (req.res && entry.fields?.length) {
    const prev: string[] = Array.isArray(req.res.locals.activityFields) ? req.res.locals.activityFields : [];
    req.res.locals.activityFields = [...prev, ...entry.fields];
  }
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
