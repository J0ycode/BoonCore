import { Router } from "express";
import { customerIdParam, scopedListQuery } from "./schema.js";
import { getScopedCustomer, listScopedCustomers } from "./service.js";

/**
 * Mounted at /api/admin/customers behind requireStaff and the full roles (see app.ts): the website admin's customers,
 * with ONLINE orders only. Shop customers are in the POS (/api/admin/pos/customers/...), everyone in ops.
 */
export const adminCustomersRouter = Router();
const website = { kind: "website" } as const;

adminCustomersRouter.get("/", async (req, res) => {
  res.json(await listScopedCustomers(website, scopedListQuery.parse(req.query)));
});

adminCustomersRouter.get("/:id", async (req, res) => {
  const { id } = customerIdParam.parse(req.params);
  res.json(await getScopedCustomer(website, id));
});
