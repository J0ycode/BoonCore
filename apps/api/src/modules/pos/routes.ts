import { Router, type RequestHandler } from "express";
import { access, allowedLocationIds, assertLocationAllowed, hasFullAccess } from "../../lib/access.js";
import { audit } from "../../lib/audit.js";
import { prisma } from "../../lib/prisma.js";
import { requireRole } from "../../lib/auth.js";
import { HttpError } from "../../middleware/error.js";
import * as cash from "./cash.js";
import {
  customerQuery,
  dayQuery,
  editSaleBody,
  exchangeBody,
  favouritesBody,
  locationQuery,
  optionalLocationQuery,
  openBody,
  orderNoParam,
  returnBody,
  saleBody,
  salesQuery,
  searchQuery,
  settingsBody,
  tallyBody,
} from "./schema.js";
import * as pos from "./service.js";
import * as verification from "./verification.js";
import { notifyInBackground, notifyPosDayClose, notifyPosReturn, notifyPosSale, notifyPosWithdrawal } from "../security/notify.js";
import { posAccessRouter } from "../shop-access/routes.js";
import { customerIdParam, scopedListQuery } from "../customers/schema.js";
import { getScopedCustomer, listScopedCustomers } from "../customers/service.js";
import type { CustomerScope } from "../customers/scope.js";

/**
 * Mounted at /api/admin/pos behind requireStaff and the pos roles (see app.ts). The shop till: sales, returns,
 * exchanges and the daily open/close. STAFF and STORE_STAFF may only use their allowed shops (lib/access.ts); any other
 * shop is a 403. They also see only the last 7 IST days of bills (pos.limitedSalesWindow); an older bill is a 404.
 * Settings and quick items are changed by DEVELOPER/OWNER only.
 */
export const posRouter = Router();
const ownerOnly = requireRole(...access.full);

/** Only limited roles pay for the lookup; everyone else keeps the service's own not-found handling. */
async function assertSaleAllowed(staff: NonNullable<Express.Request["staff"]>, orderNo: string) {
  const ids = await allowedLocationIds(staff);
  if (!ids) return;
  const sale = await pos.saleRef(orderNo);
  // Older than the 7-day window: the same 404 as a missing bill, so nothing about it shows.
  if (sale.createdAt < pos.limitedSalesWindow().start) throw new HttpError(404, "Sale not found");
  if (!ids.includes(sale.locationId)) throw new HttpError(403, "You do not have access to this shop");
}

/** The same 7-day rule for every route that takes a day (reports, cash, open/close): older days are refused. */
function assertDayAllowed(staff: NonNullable<Express.Request["staff"]>, day: string | undefined) {
  if (!day || hasFullAccess(staff.role)) return;
  if (day < pos.limitedSalesWindow().first) throw new HttpError(403, "Staff can see only the last 7 days");
}

/**
 * Same 7-day rule for the previous day's count in a day report: staff do not get a close older than the window
 * (it would be the last counted day before it anyway, so null is the right answer for them).
 */
function limitPreviousClose<T extends { previousClose: { day: string } | null }>(staff: NonNullable<Express.Request["staff"]>, result: T): T {
  if (hasFullAccess(staff.role) || !result.previousClose) return result;
  return result.previousClose.day < pos.limitedSalesWindow().first ? { ...result, previousClose: null } : result;
}

posRouter.get("/shops", async (req, res) => {
  res.json({ items: await pos.listShops(await allowedLocationIds(req.staff!)) });
});

posRouter.get("/staff-options", async (_req, res) => {
  res.json({ items: await pos.staffOptions() });
});

posRouter.use("/access-requests", posAccessRouter);

/** Pass ?locationId= to get that shop's next bill number; without it nextBillNo is null. */
posRouter.get("/settings", async (req, res) => {
  const { locationId } = optionalLocationQuery.parse(req.query);
  if (locationId) await assertLocationAllowed(req.staff!, locationId);
  const [settings, nextBillNo] = await Promise.all([pos.posSettings(), pos.nextBillNo(locationId)]);
  res.json({ settings, nextBillNo });
});

posRouter.put("/settings", ownerOnly, async (req, res) => {
  const settings = await pos.updatePosSettings(settingsBody.parse(req.body));
  await audit(req, { action: "pos.settings_updated", targetType: "Setting", targetId: "pos", fields: Object.keys(settings) });
  const { locationId } = optionalLocationQuery.parse(req.query);
  if (locationId) await assertLocationAllowed(req.staff!, locationId);
  res.json({ settings, nextBillNo: await pos.nextBillNo(locationId) });
});

posRouter.get("/favourites", async (req, res) => {
  const { locationId } = locationQuery.parse(req.query);
  await assertLocationAllowed(req.staff!, locationId);
  res.json(await pos.listFavourites(locationId));
});

posRouter.put("/favourites", ownerOnly, async (req, res) => {
  const { locationId, variantIds } = favouritesBody.parse(req.body);
  const result = await pos.setFavourites(locationId, variantIds);
  await audit(req, { action: "pos.favourites_updated", targetType: "Location", targetId: locationId, fields: ["favourites"] });
  res.json(result);
});

posRouter.get("/products", async (req, res) => {
  const { locationId, q } = searchQuery.parse(req.query);
  await assertLocationAllowed(req.staff!, locationId);
  res.json(await pos.searchProducts(locationId, q));
});

/** Stock verification: any POS role, only at shops it may use. */
posRouter.get("/stock-verifications", async (req, res) => {
  const { locationId } = verification.verificationsQuery.parse(req.query);
  await assertLocationAllowed(req.staff!, locationId);
  res.json(await verification.listVerifications(locationId));
});

posRouter.get("/stock-verifications/items", async (req, res) => {
  const query = verification.verificationItemsQuery.parse(req.query);
  await assertLocationAllowed(req.staff!, query.locationId);
  res.json(await verification.listVerificationItems(query));
});

posRouter.post("/stock-verifications", async (req, res) => {
  const body = verification.verifyBody.parse(req.body);
  await assertLocationAllowed(req.staff!, body.locationId);
  const result = await verification.verifyStock(body, req.staff!.id);
  await audit(req, { action: "pos.stock_verified", targetType: "ProductVariant", targetId: body.variantId, fields: ["quantity"] });
  res.locals.activityDetail = `verified stock: counted ${result.counted}, system ${result.system}`;
  res.status(201).json(result);
});

posRouter.get("/customers", async (req, res) => {
  const { phone } = customerQuery.parse(req.query);
  const billsSince = hasFullAccess(req.staff!.role) ? undefined : pos.limitedSalesWindow().start;
  res.json({ customer: await pos.findCustomer(phone, billsSince) });
});

/**
 * Shop customers: POS bills only, never website orders. STAFF and STORE_STAFF see customers billed at their allowed
 * shops in the last 7 IST days, with only those bills (the same rule as the bills list).
 */
async function shopScope(staff: NonNullable<Express.Request["staff"]>): Promise<CustomerScope> {
  const since = hasFullAccess(staff.role) ? undefined : pos.limitedSalesWindow().start;
  return { kind: "shop", locationIds: await allowedLocationIds(staff), since };
}

posRouter.get("/customers/list", async (req, res) => {
  res.json(await listScopedCustomers(await shopScope(req.staff!), scopedListQuery.parse(req.query)));
});

posRouter.get("/customers/:id", async (req, res) => {
  const { id } = customerIdParam.parse(req.params);
  res.json(await getScopedCustomer(await shopScope(req.staff!), id));
});

posRouter.post("/sales", async (req, res) => {
  const body = saleBody.parse(req.body);
  await assertLocationAllowed(req.staff!, body.locationId);
  const sale = await pos.createSale(body, req.staff!, req.ip ?? null);
  notifyInBackground(() => notifyPosSale(sale.orderNo));
  res.status(201).json(sale);
});

posRouter.get("/sales", async (req, res) => {
  const query = salesQuery.parse(req.query);
  await assertLocationAllowed(req.staff!, query.locationId);
  // STAFF and STORE_STAFF: the day is clamped into the last 7 IST days rather than refused. window null: no limit.
  let window: { first: string; last: string } | null = null;
  if (!hasFullAccess(req.staff!.role)) {
    const { first, last } = pos.limitedSalesWindow();
    window = { first, last };
    query.day = !query.day || query.day > last ? last : query.day < first ? first : query.day;
  }
  res.json({ ...(await pos.listSales(query)), window });
});

posRouter.get("/sales/:orderNo/receipt", async (req, res) => {
  const { orderNo } = orderNoParam.parse(req.params);
  await assertSaleAllowed(req.staff!, orderNo);
  res.json(await pos.getReceipt(orderNo));
});

/** Bill edits are for DEVELOPER and OWNER only (there is no separate ADMIN role). */
const billEditors: RequestHandler = (req, _res, next) => {
  if (!req.staff || !hasFullAccess(req.staff.role)) throw new HttpError(403, "Only owners and admins can edit bills");
  next();
};

posRouter.get("/sales/:orderNo/edit", billEditors, async (req, res) => {
  const { orderNo } = orderNoParam.parse(req.params);
  await assertSaleAllowed(req.staff!, orderNo);
  res.json(await pos.saleForEdit(orderNo));
});

/** DEVELOPER/OWNER only, within 60 minutes of billing (server time). The bill keeps its number. */
posRouter.put("/sales/:orderNo", billEditors, async (req, res) => {
  const { orderNo } = orderNoParam.parse(req.params);
  const body = editSaleBody.parse(req.body);
  await assertSaleAllowed(req.staff!, orderNo);
  const { editId, ...sale } = await pos.editSale(orderNo, body, req.staff!, req.ip ?? null);
  await audit(req, { action: "pos.sale_edited", targetType: "Order", targetId: orderNo, fields: ["items", "payments", "customer", "discount", "staff"] });
  notifyInBackground(() => notifyPosSale(orderNo, editId));
  res.json(sale);
});

posRouter.post("/sales/:orderNo/returns", async (req, res) => {
  const { orderNo } = orderNoParam.parse(req.params);
  await assertSaleAllowed(req.staff!, orderNo);
  const result = await pos.createReturn(orderNo, returnBody.parse(req.body), req.staff!);
  notifyInBackground(() => notifyPosReturn(result.number));
  res.status(201).json(result);
});

posRouter.post("/sales/:orderNo/exchange", async (req, res) => {
  const { orderNo } = orderNoParam.parse(req.params);
  const body = exchangeBody.parse(req.body);
  await assertSaleAllowed(req.staff!, orderNo);
  await assertLocationAllowed(req.staff!, body.sale.locationId);
  const result = await pos.createExchange(orderNo, body, req.staff!, req.ip ?? null);
  notifyInBackground(() => notifyPosReturn(result.returnNumber));
  res.status(201).json(result);
});

posRouter.get("/day", async (req, res) => {
  const { locationId, day } = dayQuery.parse(req.query);
  await assertLocationAllowed(req.staff!, locationId);
  assertDayAllowed(req.staff!, day);
  if (day && day > pos.limitedSalesWindow().last) throw new HttpError(400, "Cannot show a future day");
  res.json(limitPreviousClose(req.staff!, await pos.dayReport(locationId, day)));
});

posRouter.get("/day/opening-suggestion", async (req, res) => {
  const { locationId, day } = dayQuery.parse(req.query);
  await assertLocationAllowed(req.staff!, locationId);
  assertDayAllowed(req.staff!, day);
  res.json(await pos.openingState(locationId, day));
});

posRouter.post("/day/open", async (req, res) => {
  const { locationId, day, ...float } = openBody.parse(req.body);
  await assertLocationAllowed(req.staff!, locationId);
  assertDayAllowed(req.staff!, day);
  const result = limitPreviousClose(req.staff!, await pos.openDay(locationId, day, float, req.staff!));
  if (result.opened?.overrideReason) {
    await audit(req, { action: "pos.float_overridden", targetType: "Location", targetId: locationId, fields: ["openingFloat", "overrideReason"] });
  }
  res.status(201).json(result);
});

posRouter.post("/day/tally", async (req, res) => {
  const { locationId, day, note, denominations } = tallyBody.parse(req.body);
  await assertLocationAllowed(req.staff!, locationId);
  assertDayAllowed(req.staff!, day);
  const { id, ...result } = await pos.saveTally(locationId, day, note, denominations, req.staff!);
  await audit(req, { action: "pos.tally_saved", targetType: "PosDayClose", targetId: id, fields: ["countedCash", "denominations", "note"] });
  notifyInBackground(() => notifyPosDayClose(id));
  res.status(201).json(limitPreviousClose(req.staff!, result));
});

// ---- Cash drawer: expenses, withdrawals, cash in ----

posRouter.get("/cash", async (req, res) => {
  const { locationId, day } = cash.cashDayQuery.parse(req.query);
  await assertLocationAllowed(req.staff!, locationId);
  assertDayAllowed(req.staff!, day);
  res.json(await cash.dayCash(prisma, locationId, day ?? cash.todayYmd()));
});

posRouter.post("/cash", async (req, res) => {
  const body = cash.cashEntryBody.parse(req.body);
  await assertLocationAllowed(req.staff!, body.locationId);
  const { entry, phrase } = await cash.addCashEntry(body, req.staff!);
  await audit(req, { action: `pos.cash_${body.type.toLowerCase()}`, targetType: "PosCashEntry", targetId: entry.id, fields: ["amount", "category"] });
  if (entry.type === "WITHDRAWAL") notifyInBackground(() => notifyPosWithdrawal(entry.id));
  res.locals.activityDetail = phrase;
  res.status(201).json({ entry });
});

/** Amount, category and note, within 60 minutes of the entry (server time). */
posRouter.put("/cash/:id", async (req, res) => {
  const { id } = cash.cashIdParam.parse(req.params);
  const body = cash.cashEditBody.parse(req.body);
  await assertLocationAllowed(req.staff!, await cash.cashEntryLocationId(id));
  const { entry, phrase, editId, notifyWithdrawal } = await cash.editCashEntry(id, body, req.staff!);
  await audit(req, { action: "pos.cash_edited", targetType: "PosCashEntry", targetId: id, fields: ["amount", "category", "note"] });
  if (notifyWithdrawal) notifyInBackground(() => notifyPosWithdrawal(id, editId));
  res.locals.activityDetail = phrase;
  res.json({ entry });
});

posRouter.post("/cash/:id/void", async (req, res) => {
  const { id } = cash.cashIdParam.parse(req.params);
  const { reason } = cash.voidBody.parse(req.body);
  await assertLocationAllowed(req.staff!, await cash.cashEntryLocationId(id));
  const { entry, phrase } = await cash.voidCashEntry(id, reason, req.staff!);
  await audit(req, { action: "pos.cash_voided", targetType: "PosCashEntry", targetId: id, fields: ["voidReason"] });
  res.locals.activityDetail = phrase;
  res.json({ entry });
});
