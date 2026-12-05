import { countUnplaced } from "../web-categories/service.js";
import type { StaffRole } from "../../generated/prisma/client.js";
import { assertLocationAllowed } from "../../lib/access.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { istYmd, MARKING_ROLES } from "../attendance/service.js";
import { countUnreadNotifications } from "../security/notify.js";
import { countUnreadStockNotifications, SHOP_STOCK, STORE_STOCK } from "../stock-requests/notify.js";
import { shopOverview } from "../stock-requests/service.js";
import { pendingCount as pendingShopAccess } from "../shop-access/service.js";
import { countOpenRefunds } from "../refunds/service.js";
import { dueSoonWhere } from "../purchase-bills/archive.js";

type Staff = { id: number; role: StaffRole };
export type BadgeApp = "store" | "pos" | "admin" | "ops";
export type Badges = Record<string, number>;

const FULL: readonly StaffRole[] = ["DEVELOPER", "OWNER"];
const STORE_SIDE: readonly StaffRole[] = ["DEVELOPER", "OWNER", "STORE_STAFF"];

/** 1 while a marking role (STAFF, STORE_STAFF) has no attendance row for today (IST); owners never mark. */
async function checkInDue(staff: Staff): Promise<number> {
  if (!(MARKING_ROLES as readonly StaffRole[]).includes(staff.role)) return 0;
  const today = await prisma.attendance.count({ where: { userId: staff.id, date: new Date(`${istYmd()}T00:00:00Z`) } });
  return today === 0 ? 1 : 0;
}

/** POS, for one shop the user may use (403 otherwise): stock to deal with, unread shop notifications, check-in due. */
async function posBadges(staff: Staff, locationId: number): Promise<Badges> {
  await assertLocationAllowed(staff, locationId);
  const [overview, notifications, attendance] = await Promise.all([
    shopOverview(locationId),
    countUnreadStockNotifications(staff.id, { category: SHOP_STOCK, locationId }),
    checkInDue(staff),
  ]);
  return { stock: overview.incoming + overview.toSend + overview.picks, notifications, attendance };
}

/** Website orders the store still has to pack (PAID). */
const countToPack = () => prisma.order.count({ where: { channel: "ONLINE", status: "PAID" } });

/** Store system: returns arriving at MAIN and open return requests; shop requests and unread notes; bills due for payment within 2 days or overdue (owner side); website orders to pack. */
async function storeBadges(staff: Staff): Promise<Badges> {
  const attendance = await checkInDue(staff);
  if (!STORE_SIDE.includes(staff.role)) return { attendance };
  const [arriving, returnRequests, shopRequests, unread, bills, toPack] = await Promise.all([
    prisma.stockTransfer.count({ where: { status: "SENT", toLocation: { code: "MAIN" } } }),
    prisma.stockRequest.count({ where: { type: "RETURN_REQUEST", status: "OPEN" } }),
    prisma.stockRequest.count({ where: { type: "SHOP_REQUEST", status: "OPEN" } }),
    countUnreadStockNotifications(staff.id, { category: STORE_STOCK }),
    FULL.includes(staff.role) ? prisma.purchaseBill.count({ where: dueSoonWhere() }) : Promise.resolve(0),
    countToPack(),
  ]);
  return { transfers: arriving + returnRequests, returnRequests, notifications: shopRequests + unread, billsDue: bills, attendance, toPack };
}

/** Website admin: orders to pack or ship, store submissions to decide, unsent OTPs, online products with no website category. */
async function adminBadges(staff: Staff): Promise<Badges> {
  const full = FULL.includes(staff.role);
  const [orders, fromStore, otp, refunds, webCategories] = await Promise.all([
    full ? prisma.order.count({ where: { status: { in: ["PAID", "PACKED"] } } }) : Promise.resolve(0),
    STORE_SIDE.includes(staff.role) ? prisma.websiteSubmission.count({ where: { status: "PENDING" } }) : Promise.resolve(0),
    full ? prisma.otpRequest.count({ where: { expiresAt: { gt: new Date() }, sentAt: null } }) : Promise.resolve(0),
    full ? countOpenRefunds() : Promise.resolve(0),
    STORE_SIDE.includes(staff.role) ? countUnplaced() : Promise.resolve(0),
  ]);
  return { orders, fromStore, otp, refunds, webCategories };
}

/**
 * Ops (owner/developer): attendance and shop access requests to approve, and unread notifications; security alerts
 * for developers only.
 */
async function opsBadges(staff: Staff): Promise<Badges> {
  if (!FULL.includes(staff.role)) return {};
  const [approvals, unread, shopAccess, refunds] = await Promise.all([
    prisma.attendance.count({ where: { status: "PENDING" } }),
    countUnreadNotifications(staff),
    pendingShopAccess(),
    countOpenRefunds(),
  ]);
  const security = staff.role === "DEVELOPER" ? (unread.byCategory.SECURITY ?? 0) : 0;
  return { attendance: approvals, shopAccess, notifications: unread.total - (unread.byCategory.SECURITY ?? 0), security, refunds };
}

export async function badgesFor(staff: Staff, app: BadgeApp, locationId?: number): Promise<Badges> {
  if (app === "pos") {
    if (!locationId) throw new HttpError(400, "Choose a shop");
    return posBadges(staff, locationId);
  }
  if (app === "store") return storeBadges(staff);
  if (app === "admin") return adminBadges(staff);
  return opsBadges(staff);
}
