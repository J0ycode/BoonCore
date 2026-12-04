import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { access } from "../../lib/access.js";
import { audit } from "../../lib/audit.js";
import { requireRole, setSession } from "../../lib/auth.js";
import { isTestMode, prisma } from "../../lib/prisma.js";
import { resetSandbox, sandboxStatus } from "../../lib/testSandbox.js";
import { idParam } from "../../lib/validators.js";
import { HttpError } from "../../middleware/error.js";
import { assertCurrentPassword } from "../credentials/reauth.js";
import { auditRouter, serviceSettingsRouter, vaultRouter } from "../credentials/routes.js";
import { getReceipt } from "../pos/service.js";
import { widgetKeysRouter } from "../widget/routes.js";
import { listBills } from "./bills.js";
import { cashReport, cashReportQuery } from "./cashReport.js";
import { toCsv } from "./csv.js";
import {
  addNote,
  exportCustomers,
  getCustomer,
  listCustomers,
  listTags,
  setTags,
  signOutCustomer,
  updateCustomer,
} from "./customers.js";
import { discountsReport, lowStock, revenueByCategory, salesReport, stockValue, topProducts } from "./reports.js";
import {
  billNoParam,
  billsQuery,
  customerListQuery,
  customerUpdateBody,
  noteBody,
  passwordResetBody,
  rangeQuery,
  reportLimitQuery,
  staffCreateBody,
  staffDeleteBody,
  staffPerformanceQuery,
  staffUpdateBody,
  stockQuery,
  tagsBody,
} from "./schema.js";
import { createStaff, deleteStaff, getStaff, listStaff, resetPassword, signOutStaff, updateStaff } from "./staff.js";
import { staffPerformance } from "./staffPerformance.js";

/** Mounted at /api/admin/ops behind requireStaff and the full-access roles, DEVELOPER and OWNER (see app.ts). */
export const opsRouter = Router();

opsRouter.get("/locations", async (_req, res) => {
  const locations = await prisma.location.findMany({
    where: { active: true },
    orderBy: { name: "asc" },
    select: { id: true, name: true, code: true, type: true },
  });
  res.json({ locations });
});

/** Roles and settings & security are DEVELOPER only; OWNER keeps the rest of ops. */
const adminOnly = requireRole(...access.admin);

// ---- Roles: every account's login ID, password, role and shops (see staff.ts)

const staff = Router();

staff.get("/", async (_req, res) => {
  res.json({ staff: await listStaff() });
});

staff.post("/", async (req, res) => {
  const { currentPassword, ...input } = staffCreateBody.parse(req.body);
  await assertCurrentPassword(req.staff!.id, currentPassword);
  const created = await createStaff(req.staff!, input);
  await audit(req, { action: "staff.create", targetType: "User", targetId: created.id, fields: ["password"] });
  res.status(201).json({ staff: created });
});

staff.get("/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  res.json({ staff: await getStaff(id) });
});

staff.patch("/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { currentPassword, ...input } = staffUpdateBody.parse(req.body);
  const { staff: updated, fields, tokenVersion } = await updateStaff(req.staff!, id, input, async () => {
    if (!currentPassword) {
      throw new HttpError(400, "Enter your password to change the login ID, role, password or attendance PIN, or to deactivate");
    }
    await assertCurrentPassword(req.staff!.id, currentPassword);
  });
  if (fields.length > 0) await audit(req, { action: "staff.update", targetType: "User", targetId: id, fields });
  // Editing yourself keeps this session and ends the others.
  if (tokenVersion !== null && id === req.staff!.id) setSession(res, "staff", id, tokenVersion);
  res.json({ staff: updated });
});

staff.post("/:id/password", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { password, currentPassword } = passwordResetBody.parse(req.body);
  await assertCurrentPassword(req.staff!.id, currentPassword);
  const version = await resetPassword(req.staff!, id, password);
  await audit(req, { action: "staff.password", targetType: "User", targetId: id, fields: ["password"] });
  // Resetting your own password keeps this session and ends the others.
  if (id === req.staff!.id) setSession(res, "staff", id, version);
  res.status(204).end();
});

/** Force sign-out everywhere. For yourself, this session stays and every other one ends. */
staff.post("/:id/sign-out", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const version = await signOutStaff(req.staff!, id);
  await audit(req, { action: "staff.sign-out", targetType: "User", targetId: id });
  if (id === req.staff!.id) setSession(res, "staff", id, version);
  res.status(204).end();
});

/** Delete is open to DEVELOPER and OWNER (this router's roles); deleteStaff applies the developer and owner rules. */
opsRouter.delete("/staff/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { confirm, reason, password } = staffDeleteBody.parse(req.body);
  const target = await getStaff(id);
  if (target.deletedAt || confirm.toLowerCase() !== target.name.trim().toLowerCase()) {
    throw new HttpError(400, "Type the staff member's name exactly to confirm");
  }
  await assertCurrentPassword(req.staff!.id, password);
  const result = await deleteStaff(req.staff!, id);
  await audit(req, { action: "staff.delete", targetType: "User", targetId: id, fields: [`reason:${reason}`, `result:${result}`] });
  res.json({ result });
});

opsRouter.use("/staff", adminOnly, staff);

// ---- Settings & security (service keys, hosting vault, audit log)

opsRouter.use("/settings", adminOnly, serviceSettingsRouter);
// The vault is never opened from a test login, even in the test copy.
opsRouter.use("/vault", adminOnly, (_req, _res, next) => {
  if (isTestMode()) throw new HttpError(403, "Test mode: the password vault is not available.");
  next();
}, vaultRouter);
opsRouter.use("/audit", adminOnly, auditRouter);

// ---- Test copy (the sandbox database TEST logins work in)

const notInTestMode: RequestHandler = (_req, _res, next) => {
  if (isTestMode()) throw new HttpError(403, "Test mode: the test copy is reset from a normal owner or developer login.");
  next();
};

// ---- Testers: the only accounts that may sign in to the test (staging) site. The flag does nothing on the live site.

opsRouter.get("/testers", notInTestMode, async (_req, res) => {
  const users = await prisma.user.findMany({
    where: { deletedAt: null },
    select: { id: true, name: true, username: true, role: true, active: true, isTester: true },
    orderBy: { name: "asc" },
  });
  res.json({ users });
});

const testerBody = z.object({ isTester: z.boolean() });

opsRouter.put("/testers/:id", notInTestMode, async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { isTester } = testerBody.parse(req.body);
  const found = await prisma.user.findFirst({ where: { id, deletedAt: null }, select: { id: true } });
  if (!found) throw new HttpError(404, "User not found");
  await prisma.user.update({ where: { id }, data: { isTester } });
  await audit(req, { action: isTester ? "staff.tester_on" : "staff.tester_off", targetType: "User", targetId: id, fields: ["isTester"] });
  res.json({ id, isTester });
});

opsRouter.get("/test-sandbox", notInTestMode, async (_req, res) => {
  res.json(sandboxStatus());
});

/** Rebuilds the test copy from today's live data. Everything done in test mode so far is thrown away. */
opsRouter.post("/test-sandbox/reset", notInTestMode, async (req, res) => {
  await resetSandbox();
  await audit(req, { action: "test_sandbox.reset", targetType: "TestSandbox", targetId: "sandbox" });
  res.json(sandboxStatus());
});

// ---- Customers (CRM)

opsRouter.get("/customers", async (req, res) => {
  res.json(await listCustomers(customerListQuery.parse(req.query)));
});

opsRouter.get("/customers/export.csv", async (req, res) => {
  const rows = await exportCustomers(customerListQuery.parse(req.query));
  const csv = toCsv([
    ["Name", "Phone", "Email", "Orders", "Lifetime value (INR)", "Last order", "Tags", "Joined"],
    ...rows.map((c) => [
      c.name,
      c.phone,
      c.email,
      c.orderCount,
      (c.lifetimeValue / 100).toFixed(2),
      c.lastOrderAt?.toISOString() ?? "",
      c.tags.join("; "),
      c.createdAt.toISOString(),
    ]),
  ]);
  res.type("text/csv").attachment("customers.csv").send(csv);
});

opsRouter.get("/customers/tags", async (_req, res) => {
  res.json({ tags: await listTags() });
});

opsRouter.get("/customers/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  res.json(await getCustomer(id));
});

opsRouter.patch("/customers/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { currentPassword, ...input } = customerUpdateBody.parse(req.body);
  const fields = await updateCustomer(id, input, async () => {
    if (!currentPassword) throw new HttpError(400, "Enter your password to change the phone number");
    await assertCurrentPassword(req.staff!.id, currentPassword);
  });
  if (fields.length > 0) await audit(req, { action: "customer.update", targetType: "Customer", targetId: id, fields });
  res.json(await getCustomer(id));
});

opsRouter.post("/customers/:id/sign-out", async (req, res) => {
  const { id } = idParam.parse(req.params);
  await signOutCustomer(id);
  await audit(req, { action: "customer.sign-out", targetType: "Customer", targetId: id });
  res.status(204).end();
});

opsRouter.post("/customers/:id/notes", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { text } = noteBody.parse(req.body);
  res.status(201).json({ note: await addNote(id, req.staff!.id, text) });
});

opsRouter.put("/customers/:id/tags", async (req, res) => {
  const { id } = idParam.parse(req.params);
  res.json({ tags: await setTags(id, tagsBody.parse(req.body).tags) });
});

// ---- POS bills across every shop (owners and developers; shop roles use the till's own sales list)

/** Home-screen widget keys: list, create (the key is shown once), revoke. */
opsRouter.use("/widget-keys", widgetKeysRouter);

opsRouter.get("/bills", async (req, res) => {
  res.json(await listBills(billsQuery.parse(req.query)));
});

/** The full receipt, the same data the till prints. */
opsRouter.get("/bills/:orderNo", async (req, res) => {
  const { orderNo } = billNoParam.parse(req.params);
  res.json(await getReceipt(orderNo));
});

// ---- Reports (IST days; money in paise)

opsRouter.get("/reports/sales", async (req, res) => {
  res.json(await salesReport(rangeQuery.parse(req.query)));
});

opsRouter.get("/reports/top-products", async (req, res) => {
  res.json(await topProducts(rangeQuery.parse(req.query), reportLimitQuery.parse(req.query).limit));
});

opsRouter.get("/reports/categories", async (req, res) => {
  res.json(await revenueByCategory(rangeQuery.parse(req.query), reportLimitQuery.parse(req.query).limit));
});

opsRouter.get("/reports/discounts", async (req, res) => {
  res.json(await discountsReport(rangeQuery.parse(req.query)));
});

opsRouter.get("/reports/cash", async (req, res) => {
  res.json(await cashReport(cashReportQuery.parse(req.query)));
});

opsRouter.get("/reports/cash/export.csv", async (req, res) => {
  const q = cashReportQuery.parse(req.query);
  const { entries } = await cashReport(q);
  const istTime = (d: Date) => d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", hour12: false });
  const csv = toCsv([
    ["Day", "Recorded at (IST)", "Shop", "Type", "Category", "Amount (INR)", "Note", "By", "Approved by", "Voided at (IST)", "Voided by", "Void reason"],
    ...entries.map((e) => [
      e.day,
      istTime(e.createdAt),
      e.shop,
      e.type,
      e.categoryLabel,
      (e.amount / 100).toFixed(2),
      e.note,
      e.createdByName,
      e.approverName,
      e.voidedAt ? istTime(e.voidedAt) : "",
      e.voidedByName,
      e.voidReason,
    ]),
  ]);
  res.type("text/csv").attachment(`cash-${q.from}-to-${q.to}.csv`).send(csv);
});

opsRouter.get("/reports/staff-performance", async (req, res) => {
  res.json(await staffPerformance(staffPerformanceQuery.parse(req.query)));
});

opsRouter.get("/reports/staff-performance/export.csv", async (req, res) => {
  const q = staffPerformanceQuery.parse(req.query);
  const { staff } = await staffPerformance(q);
  const inr = (paise: number) => (paise / 100).toFixed(2);
  const csv = toCsv([
    ["Rank", "Name", "Role", "Bills billed", "Billed value (INR)", "Bills assisted", "Assisted value (INR)", "Total bills", "Total value (INR)", "Average bill (INR)", "Returns (INR)", "Top shop"],
    ...staff.map((s, i) => [
      i + 1,
      s.name,
      s.role ?? "Removed account",
      s.billedBills,
      inr(s.billedValue),
      s.assistedBills,
      inr(s.assistedValue),
      s.bills,
      inr(s.value),
      inr(s.avgBill),
      inr(s.returns),
      s.topShop,
    ]),
  ]);
  res.type("text/csv").attachment(`staff-performance-${q.from}-to-${q.to}.csv`).send(csv);
});

opsRouter.get("/reports/stock-value", async (_req, res) => {
  res.json(await stockValue());
});

opsRouter.get("/reports/low-stock", async (req, res) => {
  const { locationId } = stockQuery.parse(req.query);
  res.json(await lowStock(locationId));
});
