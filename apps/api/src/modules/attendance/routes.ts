import { Router } from "express";
import { access } from "../../lib/access.js";
import { audit } from "../../lib/audit.js";
import { requireRole } from "../../lib/auth.js";
import { idParam } from "../../lib/validators.js";
import { checkInBody, checkOutBody, monthQuery, pendingQuery, reportQuery, reviewBody } from "./schema.js";
import * as attendance from "./service.js";

/**
 * Mounted at /api/admin/attendance behind requireStaff (see app.ts). STAFF (from the POS) and STORE_STAFF (from the
 * store app) mark their own day; OWNER/DEVELOPER review and report. Every review is audited.
 */
export const attendanceRouter = Router();
const marking = requireRole(...attendance.MARKING_ROLES);
const ownerOnly = requireRole(...access.full);

attendanceRouter.get("/me", marking, async (req, res) => {
  const { month } = monthQuery.parse(req.query);
  const [data, locations] = await Promise.all([
    attendance.staffMonth(req.staff!.id, month),
    attendance.markingLocations(req.staff!),
  ]);
  res.json({ ...data, locations });
});

attendanceRouter.post("/me/check-in", marking, async (req, res) => {
  const { locationId, note } = checkInBody.parse(req.body);
  res.status(201).json(await attendance.checkIn(req.staff!, locationId, note));
});

attendanceRouter.post("/me/check-out", marking, async (req, res) => {
  const { note } = checkOutBody.parse(req.body);
  res.json(await attendance.checkOut(req.staff!, note));
});

attendanceRouter.get("/pending", ownerOnly, async (req, res) => {
  res.json(await attendance.pending(pendingQuery.parse(req.query)));
});

attendanceRouter.post("/review", ownerOnly, async (req, res) => {
  const body = reviewBody.parse(req.body);
  const ids = await attendance.review(req.staff!.id, body);
  const action = body.status === "APPROVED" ? "attendance.approved" : "attendance.rejected";
  const fields = body.reviewNote ? ["status", "reviewNote"] : ["status"];
  for (const id of ids) await audit(req, { action, targetType: "Attendance", targetId: id, fields });
  res.json({ updated: ids.length });
});

attendanceRouter.get("/report", ownerOnly, async (req, res) => {
  res.json(await attendance.monthlyReport(reportQuery.parse(req.query)));
});

attendanceRouter.get("/staff/:id", ownerOnly, async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { month } = monthQuery.parse(req.query);
  res.json(await attendance.staffMonth(id, month));
});
