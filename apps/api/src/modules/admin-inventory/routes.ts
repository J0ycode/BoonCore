import { Router } from "express";
import { allowedLocationIds, assertLocationAllowed } from "../../lib/access.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import {
  adjustBody,
  idParam,
  levelsQuery,
  locationBody,
  lowStockQuery,
  movementsQuery,
  thresholdBody,
  transferBody,
  transfersQuery,
  variantsQuery,
} from "./schema.js";
import * as inventory from "./service.js";

/**
 * Mounted at /api/admin/inventory behind requireStaff and the stockView roles (see app.ts). Contract:
 * docs/contracts/phase4-5.md. STAFF get only the read-only routes below, limited to their allowed shops.
 */
export const adminInventoryRouter = Router();

const STAFF_READ_ONLY = new Set(["/locations", "/levels", "/low-stock"]);

adminInventoryRouter.use((req, _res, next) => {
  if (req.staff!.role === "STAFF" && !(req.method === "GET" && STAFF_READ_ONLY.has(req.path))) {
    throw new HttpError(403, "You do not have access to this");
  }
  next();
});

adminInventoryRouter.get("/locations", async (req, res) => {
  res.json({ items: await inventory.listLocations(await allowedLocationIds(req.staff!, "inventory")) });
});

adminInventoryRouter.post("/locations", async (req, res) => {
  res.status(201).json(await inventory.createLocation(locationBody.parse(req.body)));
});

adminInventoryRouter.put("/locations/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  res.json(await inventory.updateLocation(id, locationBody.parse(req.body)));
});

adminInventoryRouter.get("/levels", async (req, res) => {
  const query = levelsQuery.parse(req.query);
  if (query.locationId) await assertLocationAllowed(req.staff!, query.locationId, "inventory");
  res.json(await inventory.listLevels(query, await allowedLocationIds(req.staff!, "inventory")));
});

adminInventoryRouter.put("/levels/:id/threshold", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { lowStockThreshold } = thresholdBody.parse(req.body);
  res.json(await inventory.setThreshold(id, lowStockThreshold));
});

adminInventoryRouter.get("/low-stock", async (req, res) => {
  const query = lowStockQuery.parse(req.query);
  if (query.locationId) await assertLocationAllowed(req.staff!, query.locationId, "inventory");
  res.json(await inventory.listLowStock(query, await allowedLocationIds(req.staff!, "inventory")));
});

adminInventoryRouter.get("/variants", async (req, res) => {
  const { q, locationId } = variantsQuery.parse(req.query);
  res.json({ items: await inventory.searchVariants(q, locationId) });
});

adminInventoryRouter.post("/adjust", async (req, res) => {
  const input = adjustBody.parse(req.body);
  // Website stock is pooled from the physical locations, so the old website location takes no adjustments.
  const location = await prisma.location.findUnique({ where: { id: input.locationId }, select: { type: true } });
  if (location?.type === "ONLINE") throw new HttpError(409, "Website stock comes from the store and shops. Adjust stock there");
  res.json(await inventory.adjustStock(input, req.staff!.id));
});

adminInventoryRouter.get("/movements", async (req, res) => {
  res.json(await inventory.listMovements(movementsQuery.parse(req.query)));
});

adminInventoryRouter.get("/transfers", async (req, res) => {
  res.json(await inventory.listTransfers(transfersQuery.parse(req.query)));
});

adminInventoryRouter.post("/transfers", async (req, res) => {
  res.status(201).json(await inventory.createTransfer(transferBody.parse(req.body), req.staff!.id));
});

adminInventoryRouter.get("/transfers/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  res.json(await inventory.getTransfer(id));
});

for (const action of ["send", "receive", "cancel"] as const) {
  adminInventoryRouter.post(`/transfers/:id/${action}`, async (req, res) => {
    const { id } = idParam.parse(req.params);
    res.json(await inventory.advanceTransfer(id, action, req.staff!.id));
  });
}
