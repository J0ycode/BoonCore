import { Router } from "express";
import { z } from "zod";
import { badgesFor } from "./service.js";

const badgesQuery = z.object({
  app: z.enum(["store", "pos", "admin", "ops"]),
  locationId: z.coerce.number().int().positive().optional(),
});

/** Mounted at /api/admin/badges behind requireStaff. Counts of work waiting per nav item, scoped by role and shop. */
export const badgesRouter = Router();

badgesRouter.get("/", async (req, res) => {
  const { app, locationId } = badgesQuery.parse(req.query);
  res.set("Cache-Control", "private, no-store");
  res.json({ badges: await badgesFor(req.staff!, app, locationId) });
});
