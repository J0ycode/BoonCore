import type { Request, RequestHandler, Response } from "express";
import type { ActivitySeverity } from "../../generated/prisma/enums.js";
import { OrderStatus } from "../../generated/prisma/enums.js";
import { ORDER_NO_RE } from "../../lib/orderNumbers.js";
import { detectApp } from "../dev/apps.js";
import { matchedRoute } from "../dev/metrics.js";
import { type ActivityCategory, type ActivityEntry, logActivity } from "./log.js";

type Template = { category: ActivityCategory; summary: string; severity?: ActivitySeverity; failure?: string };

/**
 * "METHOD /route/pattern" to category and summary. Placeholders: {actor} {app} {orderNo} {id} {status} {service}
 * {key} {location} {target} {subject}. Values only ever come from route params, safe enums or ids, never free text from
 * bodies; {subject} is a staff display name a route loaded from the database (res.locals.activitySubject); {detail} is a
 * phrase a route built from validated amounts, fixed labels and database names (res.locals.activityDetail).
 */
export const TEMPLATES: Record<string, Template> = {
  "POST /api/admin/auth/login": {
    category: "auth",
    summary: "{actor} signed in to {app}",
    failure: "Failed staff sign-in to {app}",
  },
  "POST /api/admin/auth/passkey/login/verify": {
    category: "auth",
    summary: "{actor} signed in to {app} with fingerprint / Face ID",
    failure: "Failed fingerprint / Face ID sign-in to {app}",
  },
  "POST /api/admin/auth/passkey/register/verify": {
    category: "auth",
    summary: "{actor} set up fingerprint / Face ID sign-in",
    severity: "SECURITY",
  },
  "DELETE /api/admin/auth/passkey/:id": { category: "auth", summary: "{actor} removed a fingerprint / Face ID sign-in", severity: "SECURITY" },
  "DELETE /api/admin/passkeys/:id": { category: "auth", summary: "{actor} revoked a staff fingerprint / Face ID sign-in", severity: "SECURITY" },
  "POST /api/admin/auth/logout": { category: "auth", summary: "{actor} signed out of {app}" },
  "POST /api/admin/auth/password": { category: "auth", summary: "{actor} changed their password", severity: "SECURITY" },
  "POST /api/admin/otp-requests/:id/mark-sent": { category: "customers", summary: "{actor} marked an OTP request as sent" },
  "POST /api/auth/request-otp": { category: "auth", summary: "{actor} requested a sign-in OTP" },
  "POST /api/auth/verify-otp": {
    category: "auth",
    summary: "{actor} signed in to the shop",
    failure: "Failed customer OTP sign-in",
  },
  "POST /api/auth/logout": { category: "auth", summary: "{actor} signed out of the shop" },
  "PATCH /api/auth/me": { category: "customers", summary: "{actor} updated their profile" },
  "POST /api/checkout": { category: "orders", summary: "{actor} placed order {orderNo}" },
  "POST /api/orders/:orderNo/retry-payment": { category: "payments", summary: "{actor} retried payment for {orderNo}" },
  "POST /api/addresses": { category: "customers", summary: "{actor} added an address" },
  "PATCH /api/addresses/:id": { category: "customers", summary: "{actor} edited an address" },
  "DELETE /api/addresses/:id": { category: "customers", summary: "{actor} removed an address" },
  "PUT /api/cart/items/:variantId": { category: "customers", summary: "{actor} updated their cart" },
  "DELETE /api/cart/items/:variantId": { category: "customers", summary: "{actor} updated their cart" },
  "POST /api/cart/merge": { category: "customers", summary: "{actor} updated their cart" },
  "POST /api/wishlist": { category: "customers", summary: "{actor} updated their wishlist" },
  "DELETE /api/wishlist/:productId": { category: "customers", summary: "{actor} updated their wishlist" },
  "POST /api/products/:slug/reviews": { category: "customers", summary: "{actor} reviewed product {id}" },
  "POST /api/back-in-stock": { category: "customers", summary: "{actor} asked to be told when a size is back in stock" },
  "POST /api/admin/orders/:orderNo/status": { category: "orders", summary: "{actor} marked order {orderNo} as {status}" },
  "PATCH /api/admin/orders/:orderNo/note": { category: "orders", summary: "{actor} edited the note on order {orderNo}" },
  "POST /api/admin/fulfilment/:orderNo/packed": { category: "orders", summary: "{actor} packed order {orderNo}" },
  "POST /api/admin/fulfilment/:orderNo/shipped": { category: "orders", summary: "{actor} shipped order {orderNo}" },
  "POST /api/admin/refunds": { category: "orders", summary: "{actor} added a refund to do: {detail}", severity: "WARNING" },
  "POST /api/admin/refunds/:id/done": { category: "orders", summary: "{actor} marked refund {id} as paid: {detail}" },
  "POST /api/admin/orders/:orderNo/invoice": { category: "orders", summary: "{actor} generated the invoice for {orderNo}" },
  "POST /api/admin/orders/:orderNo/message/:key/log": {
    category: "orders",
    summary: "{actor} sent the {key} message for {orderNo}",
  },
  "POST /api/admin/store-products": { category: "products", summary: "{actor} created product {id} in the store system" },
  "PUT /api/admin/store-products/:id": { category: "products", summary: "{actor} edited sizes and prices of product {id}" },
  "POST /api/admin/store-products/send-to-website": { category: "products", summary: "{actor} sent products to the website" },
  "POST /api/admin/stock-imports": { category: "stock", summary: "{actor} {detail}", failure: "{actor} could not import a stock sheet" },
  "PUT /api/admin/products/:id": { category: "products", summary: "{actor} edited website content of product {id}" },
  "PATCH /api/admin/products/:id/status": { category: "products", summary: "{actor} changed website status of product {id}" },
  "POST /api/admin/products/from-store/:id/accept": {
    category: "products",
    summary: "{actor} accepted store submission {id} into the website",
  },
  "POST /api/admin/products/from-store/:id/reject": {
    category: "products",
    summary: "{actor} rejected store submission {id}",
    severity: "WARNING",
  },
  "POST /api/admin/products/:id/images": { category: "products", summary: "{actor} added images to product {id}" },
  "PATCH /api/admin/products/:id/images/order": { category: "products", summary: "{actor} reordered images of product {id}" },
  "DELETE /api/admin/products/:id/images/:imageId": {
    category: "products",
    summary: "{actor} removed an image from product {id}",
  },
  "POST /api/admin/inventory/adjust": { category: "stock", summary: "{actor} adjusted stock at {location}" },
  "POST /api/admin/inventory/locations": { category: "stock", summary: "{actor} added a location" },
  "PUT /api/admin/inventory/locations/:id": { category: "stock", summary: "{actor} edited {location}" },
  "POST /api/admin/inventory/transfers": { category: "stock", summary: "{actor} created a stock transfer" },
  "PUT /api/admin/inventory/levels/:id/threshold": { category: "stock", summary: "{actor} changed a low-stock threshold" },
  "PUT /api/admin/settings": { category: "settings", summary: "{actor} saved shop settings" },
  "PUT /api/admin/settings/templates/:key": { category: "settings", summary: "{actor} edited the {key} message template" },
  "POST /api/admin/coupons": { category: "settings", summary: "{actor} created a coupon" },
  "PUT /api/admin/coupons/:id": { category: "settings", summary: "{actor} edited coupon {id}" },
  "DELETE /api/admin/coupons/:id": { category: "deletes", summary: "{actor} deleted coupon {id}" },
  "POST /api/admin/pos/sales": { category: "pos", summary: "{actor} rang up POS bill {orderNo}" },
  "PUT /api/admin/pos/sales/:orderNo": { category: "pos", summary: "{actor} edited POS bill {orderNo}" },
  "POST /api/admin/pos/sales/:orderNo/returns": { category: "pos", summary: "{actor} processed a return on {orderNo}" },
  "POST /api/admin/pos/sales/:orderNo/exchange": { category: "pos", summary: "{actor} processed an exchange on {orderNo}" },
  "POST /api/admin/pos/day/open": { category: "pos", summary: "{actor} opened the POS day" },
  "POST /api/admin/pos/day/tally": { category: "pos", summary: "{actor} saved the POS day tally" },
  "POST /api/admin/pos/cash": { category: "pos", summary: "{actor} recorded {detail}" },
  "PUT /api/admin/pos/cash/:id": { category: "pos", summary: "{actor} edited {detail}" },
  "POST /api/admin/pos/cash/:id/void": { category: "pos", summary: "{actor} voided {detail}", severity: "WARNING" },
  "PUT /api/admin/pos/favourites": { category: "pos", summary: "{actor} edited POS favourites" },
  "PUT /api/admin/pos/settings": { category: "settings", summary: "{actor} saved POS settings" },
  "POST /api/admin/pos/stock/transfers/:id/receive": { category: "stock", summary: "{actor} confirmed receipt of stock transfer {id} at a shop" },
  "POST /api/admin/pos/stock/picks/:id/picked": { category: "orders", summary: "{actor} marked website order line {id} picked at a shop" },
  "POST /api/admin/pos/stock/picks/:id/handed-over": { category: "orders", summary: "{actor} handed over website order line {id} from a shop" },
  "POST /api/admin/pos/stock/requests": { category: "stock", summary: "{actor} requested stock from the store for a shop" },
  "POST /api/admin/pos/stock/requests/:id/cancel": { category: "stock", summary: "{actor} cancelled shop stock request {id}" },
  "POST /api/admin/pos/stock/returns/:id/send": { category: "stock", summary: "{actor} sent stock for return request {id}" },
  "POST /api/admin/pos/stock/returns/:id/decline": { category: "stock", summary: "{actor} declined return request {id}", severity: "WARNING" },
  "POST /api/admin/pos/stock/notifications/read-all": { category: "stock", summary: "{actor} marked shop stock notifications read" },
  "POST /api/admin/pos/stock/notifications/:id/read": { category: "stock", summary: "{actor} read a shop stock notification" },
  "POST /api/admin/stock-requests/returns": { category: "stock", summary: "{actor} asked a shop to send stock back" },
  "POST /api/admin/stock-requests/:id/approve": { category: "stock", summary: "{actor} approved shop stock request {id}" },
  "POST /api/admin/stock-requests/:id/decline": { category: "stock", summary: "{actor} declined shop stock request {id}", severity: "WARNING" },
  "POST /api/admin/stock-requests/:id/cancel": { category: "stock", summary: "{actor} cancelled return request {id}" },
  "POST /api/admin/stock-requests/notifications/read-all": { category: "stock", summary: "{actor} marked store stock notifications read" },
  "POST /api/admin/stock-requests/notifications/:id/read": { category: "stock", summary: "{actor} read a store stock notification" },
  "POST /api/admin/pos/access-requests": { category: "staff", summary: "{actor} asked for till access at {detail}" },
  "POST /api/admin/pos/access-requests/:id/cancel": { category: "staff", summary: "{actor} withdrew shop access request {id}" },
  "POST /api/admin/shop-access/:id/approve": { category: "staff", summary: "{actor} let {subject} use the till at {detail}", severity: "SECURITY" },
  "POST /api/admin/shop-access/:id/deny": { category: "staff", summary: "{actor} refused {subject} till access at {detail}", severity: "WARNING" },
  "POST /api/admin/shop-access/:id/revoke": { category: "staff", summary: "{actor} ended {subject}'s till access at {detail}", severity: "WARNING" },
  "POST /api/admin/attendance/kiosk/check-in": { category: "attendance", summary: "{actor} marked {subject} checked in at {location}" },
  "POST /api/admin/attendance/kiosk/check-out": { category: "attendance", summary: "{actor} marked {subject} checked out at {location}" },
  "POST /api/admin/ops/staff": { category: "staff", summary: "{actor} added staff member {id}", severity: "SECURITY" },
  "PATCH /api/admin/ops/staff/:id": { category: "staff", summary: "{actor} edited staff member {id}", severity: "SECURITY" },
  "POST /api/admin/ops/staff/:id/password": {
    category: "staff",
    summary: "{actor} reset the password of staff member {id}",
    severity: "SECURITY",
  },
  "POST /api/admin/ops/staff/:id/sign-out": {
    category: "staff",
    summary: "{actor} signed out staff member {id}",
    severity: "SECURITY",
  },
  "PATCH /api/admin/ops/customers/:id": { category: "customers", summary: "{actor} edited customer {id}" },
  "POST /api/admin/ops/customers/:id/notes": { category: "customers", summary: "{actor} added a note to customer {id}" },
  "PUT /api/admin/ops/customers/:id/tags": { category: "customers", summary: "{actor} changed tags of customer {id}" },
  "POST /api/admin/ops/customers/:id/sign-out": { category: "customers", summary: "{actor} signed out customer {id}" },
  "PUT /api/admin/ops/settings": { category: "settings", summary: "{actor} saved service settings", severity: "SECURITY" },
  "POST /api/admin/ops/settings/test/:service": { category: "settings", summary: "{actor} tested the {service} connection" },
  "POST /api/admin/ops/vault/setup": { category: "settings", summary: "{actor} set up the hosting vault", severity: "SECURITY" },
  "PUT /api/admin/ops/vault/passphrase": {
    category: "settings",
    summary: "{actor} changed the vault passphrase",
    severity: "SECURITY",
  },
  "POST /api/admin/ops/vault/entries": { category: "settings", summary: "{actor} added a vault entry", severity: "SECURITY" },
  "PUT /api/admin/ops/vault/entries/:id": { category: "settings", summary: "{actor} edited a vault entry", severity: "SECURITY" },
  "DELETE /api/admin/ops/vault/entries/:id": {
    category: "settings",
    summary: "{actor} deleted a vault entry",
    severity: "SECURITY",
  },
  "DELETE /api/admin/orders/:orderNo": { category: "deletes", summary: "{actor} deleted order {orderNo}", severity: "WARNING" },
  "POST /api/admin/orders/bulk-delete": { category: "deletes", summary: "{actor} bulk-deleted orders", severity: "WARNING" },
  "DELETE /api/admin/pos/sales/:orderNo": { category: "deletes", summary: "{actor} deleted POS bill {orderNo}", severity: "WARNING" },
  "DELETE /api/admin/products/:id": { category: "deletes", summary: "{actor} deleted product {id}", severity: "WARNING" },
  "POST /api/admin/products/:id/archive": { category: "products", summary: "{actor} archived product {id}" },
  "DELETE /api/admin/ops/customers/:id": { category: "deletes", summary: "{actor} deleted customer {id}", severity: "WARNING" },
  "POST /api/admin/ops/customers/bulk-delete": {
    category: "deletes",
    summary: "{actor} bulk-deleted customers",
    severity: "WARNING",
  },
  "DELETE /api/admin/inventory/locations/:id": { category: "deletes", summary: "{actor} deleted {location}", severity: "WARNING" },
  "POST /api/admin/inventory/locations/:id/deactivate": { category: "stock", summary: "{actor} deactivated {location}" },
  "DELETE /api/admin/inventory/transfers/:id": {
    category: "deletes",
    summary: "{actor} deleted stock transfer {id}",
    severity: "WARNING",
  },
};

/** Mutations that are logged elsewhere (webhook), are not state changes (quote, tracking), or are telemetry. */
const SKIP_ROUTES = new Set(["/api/payments/cashfree/webhook", "/api/checkout/quote", "/api/track", "/api/admin/stock-imports/preview"]);
const SKIP_PREFIXES = ["/api/rum", "/api/payments"];
const LOW_PRIORITY = /^\/api\/(cart|wishlist)/;
const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const READS = new Set(["GET", "HEAD"]);
const SENSITIVE_FIELD = /pass|otp|token|secret|key|card|upi|cvv|pin/i;
/** Online orders look like BBW26-00001, POS bills like POSB1-00001 (older rows: BB-2026-000123, POS-000123). */
const ORDER_NO = ORDER_NO_RE;

export const APP_LABELS: Record<string, string> = {
  shop: "Shop",
  admin: "Admin",
  store: "Store",
  pos: "POS",
  ops: "Ops",
  system: "System",
  other: "API",
};

/** Route segment before the first param to the target type it names. */
const SEGMENT_TYPES: Record<string, string> = {
  orders: "Order",
  sales: "Order",
  products: "Product",
  customers: "Customer",
  locations: "Location",
  transfers: "StockTransfer",
  levels: "StockLevel",
  staff: "User",
  banners: "Banner",
  pages: "Page",
  posts: "Post",
  sections: "Section",
  templates: "MessageTemplate",
  entries: "VaultEntry",
  addresses: "Address",
  items: "ProductVariant",
  wishlist: "Product",
  "otp-requests": "OtpRequest",
  test: "ServiceSetting",
};

/** Raw path to a pattern for requests that never matched a route (e.g. a 403 from a mount guard). */
export function normalisePath(path: string): string {
  return path
    .split("/")
    .map((seg) => (/^\d+$/.test(seg) ? ":id" : ORDER_NO.test(seg) ? ":orderNo" : seg.length > 40 ? ":value" : seg))
    .join("/")
    .replace(/\/+$/, "");
}

/** Target type + id from the first param in the pattern, e.g. /api/admin/orders/:orderNo/status. */
export function targetFromRoute(pattern: string, params: Record<string, string>) {
  const segs = pattern.split("/");
  const i = segs.findIndex((s) => s.startsWith(":"));
  if (i <= 0) return null;
  const name = segs[i].slice(1);
  const value = params[name];
  if (typeof value !== "string" || !value) return null;
  return { type: SEGMENT_TYPES[segs[i - 1]] ?? segs[i - 1], id: value.slice(0, 100) };
}

/** Generic fallback: "{actor} updated orders 12" style summary from method and route. Reads only reach here when refused. */
function fallbackSummary(method: string, pattern: string, target: { type: string; id: string } | null) {
  const verb = READS.has(method) ? "tried to open" : method === "DELETE" ? "deleted" : method === "POST" ? "created or ran" : "updated";
  const what = pattern
    .replace(/^\/api\/(admin\/)?/, "")
    .split("/")
    .filter((s) => s && !s.startsWith(":"))
    .join(" ");
  return `{actor} ${verb} ${what || "something"}${target ? ` (${target.type} ${target.id})` : ""}`;
}

function categoryFor(method: string, pattern: string): ActivityCategory {
  if (method === "DELETE" && pattern.startsWith("/api/admin") && !pattern.includes("/images/")) return "deletes";
  if (pattern.includes("bulk-delete")) return "deletes";
  const area = pattern.replace(/^\/api\/(admin\/)?(ops\/)?/, "").split("/")[0];
  const byArea: Record<string, ActivityCategory> = {
    auth: "auth",
    orders: "orders",
    pos: "pos",
    inventory: "stock",
    products: "products",
    cms: "cms",
    settings: "settings",
    vault: "settings",
    staff: "staff",
    customers: "customers",
    attendance: "attendance",
    "stock-requests": "stock",
  };
  return byArea[area] ?? "other";
}

const titleCase = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ");

/** Per-IP and global caps on failure/anonymous rows so a brute-force run or scanner cannot flood the table. */
export class FloodGuard {
  private window = { minute: 0, global: 0, perKey: new Map<string, number>() };
  constructor(
    private perKeyMax = 20,
    private globalMax = 300,
    private now: () => number = Date.now,
  ) {}
  allow(key: string): boolean {
    const minute = Math.floor(this.now() / 60_000);
    if (this.window.minute !== minute) this.window = { minute, global: 0, perKey: new Map() };
    const n = (this.window.perKey.get(key) ?? 0) + 1;
    this.window.perKey.set(key, n);
    this.window.global += 1;
    return n <= this.perKeyMax && this.window.global <= this.globalMax;
  }
  reset() {
    this.window = { minute: 0, global: 0, perKey: new Map() };
  }
}
export const failureGuard = new FloodGuard();

/** Cart/wishlist churn: at most one row per customer and route every 10 minutes. */
const lowPrioritySeen = new Map<string, number>();
function allowLowPriority(key: string, now = Date.now()) {
  if (lowPrioritySeen.size > 5000) lowPrioritySeen.clear();
  const last = lowPrioritySeen.get(key);
  if (last && now - last < 10 * 60_000) return false;
  lowPrioritySeen.set(key, now);
  return true;
}
export const resetLowPriority = () => lowPrioritySeen.clear();

type Sniffed = { orderNo?: string; productId?: string };

/** Reads only an order number or product id from the JSON response, for routes that create the target. */
function sniffResponse(res: Response, sniffed: Sniffed) {
  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    try {
      if (body && typeof body === "object") {
        const b = body as { orderNo?: unknown; product?: { id?: unknown } };
        if (typeof b.orderNo === "string" && ORDER_NO.test(b.orderNo)) sniffed.orderNo = b.orderNo;
        if (b.product && typeof b.product.id === "number") sniffed.productId = String(b.product.id);
      }
    } catch {
      // Never let activity capture affect the response.
    }
    return json(body);
  };
}

function actorOf(req: Request, res: Response): Pick<ActivityEntry, "actorType" | "actorId" | "actorName" | "actorRole" | "customerId"> {
  if (req.staff) return { actorType: "STAFF", actorId: req.staff.id, actorName: req.staff.name, actorRole: req.staff.role };
  const subject = res.locals.sessionSubject as { kind: string; id: number } | undefined;
  if (subject?.kind === "staff") return { actorType: "STAFF", actorId: subject.id };
  const customerId =
    req.customerId ??
    (typeof res.locals.customerId === "number" ? res.locals.customerId : undefined) ??
    (subject?.kind === "customer" ? subject.id : undefined);
  if (customerId) return { actorType: "CUSTOMER", customerId };
  return { actorType: "ANONYMOUS" };
}

function fieldNames(req: Request, res: Response, pattern: string): string[] {
  if (Array.isArray(res.locals.activityFields)) return [...new Set(res.locals.activityFields as string[])];
  if (!pattern.startsWith("/api/admin") || pattern.includes("/auth/") || pattern.includes("/vault")) return [];
  if (req.method !== "PUT" && req.method !== "PATCH") return [];
  const body: unknown = req.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) return [];
  return Object.keys(body).filter((k) => /^[A-Za-z0-9_.-]{1,64}$/.test(k) && !SENSITIVE_FIELD.test(k));
}

/** Builds the feed row for a finished request, or null when it is not recorded. Exported for tests. */
export function buildEntry(req: Request, res: Response, path: string, app: string, sniffed: Sniffed): ActivityEntry | null {
  const status = res.statusCode;
  const route = matchedRoute(req);
  const mutating = MUTATING.has(req.method);
  // Reads are only recorded when access was refused.
  if (!mutating && status !== 403) return null;
  if (SKIP_ROUTES.has(route?.pattern ?? path) || SKIP_PREFIXES.some((p) => path.startsWith(p))) return null;
  // Unmatched paths (404 scans) are noise; refused admin calls are kept with a normalised path.
  const security = status === 401 || status === 403 || status === 429;
  if (!route?.pattern && !(security && path.startsWith("/api/admin"))) return null;
  const pattern = (route?.pattern ?? normalisePath(path)).replace(/(.)\/+$/, "$1");
  const params = route?.params ?? {};
  const key = `${req.method} ${pattern}`;
  const tpl = TEMPLATES[key];
  const actor = actorOf(req, res);
  const ip = req.ip ?? null;

  if (status >= 400 && !failureGuard.allow(ip ?? "unknown")) return null;
  if (status < 400 && LOW_PRIORITY.test(pattern) && !allowLowPriority(`${actor.customerId ?? ip} ${key}`)) return null;

  let target = targetFromRoute(pattern, params);
  if (!target && sniffed.orderNo) target = { type: "Order", id: sniffed.orderNo };
  if (!target && sniffed.productId) target = { type: "Product", id: sniffed.productId };
  const body = req.body as { status?: unknown; locationId?: unknown } | undefined;
  if (!target && Number.isInteger(body?.locationId)) target = { type: "Location", id: String(body!.locationId) };
  const routeTarget = res.locals.activityTarget as { type?: unknown; id?: unknown } | undefined;
  if (!target && typeof routeTarget?.type === "string" && typeof routeTarget.id === "string") {
    target = { type: routeTarget.type, id: routeTarget.id };
  }
  const subject = typeof res.locals.activitySubject === "string" ? res.locals.activitySubject : "a colleague";
  const detail = typeof res.locals.activityDetail === "string" ? res.locals.activityDetail : "a cash drawer entry";

  const orderNo = params.orderNo ?? sniffed.orderNo ?? "";
  const bodyStatus = typeof body?.status === "string" && body.status in OrderStatus ? titleCase(body.status) : "a new status";
  const fill = (s: string) =>
    s
      .replace("{app}", APP_LABELS[app] ?? app)
      .replace("{orderNo}", orderNo || "(new)")
      .replace("{id}", target?.id ?? params.id ?? sniffed.productId ?? "")
      .replace("{status}", bodyStatus)
      .replace("{service}", params.service ?? "")
      .replace("{key}", params.key ?? "")
      .replace("{subject}", subject)
      .replace("{detail}", detail)
      .replace("{target}", target ? `${target.type} ${target.id}` : "");

  let summary: string;
  let severity: ActivitySeverity = tpl?.severity ?? "INFO";
  if (status >= 400) {
    const base = tpl?.failure ? fill(tpl.failure) : fill(tpl?.summary ?? fallbackSummary(req.method, pattern, target));
    if (status === 401 || status === 403) severity = "SECURITY";
    else if (tpl?.failure || status === 429) severity = "SECURITY";
    else if (severity === "INFO") severity = "WARNING";
    const reason = status === 403 ? "access denied" : status === 401 ? "not signed in or bad credentials" : `HTTP ${status}`;
    // A refused read already says "tried to open", so it does not get the "Failed:" prefix.
    summary = tpl?.failure || (!tpl && READS.has(req.method)) ? `${base} (${reason})` : `Failed: ${base} (${reason})`;
  } else {
    summary = fill(tpl?.summary ?? fallbackSummary(req.method, pattern, target));
  }

  return {
    ...actor,
    app,
    method: req.method,
    route: pattern,
    category: tpl?.category ?? categoryFor(req.method, pattern),
    targetType: target?.type ?? null,
    targetId: target?.id ?? null,
    status,
    severity,
    summary,
    fields: fieldNames(req, res, pattern),
    ip,
    userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"].slice(0, 200) : null,
  };
}

/** Records state-changing /api requests (and refused reads) after the response finishes. Never throws into the request. */
export const activityMiddleware: RequestHandler = (req, res, next) => {
  if (!req.path.startsWith("/api")) return next();
  try {
    const path = req.path;
    const app = detectApp(req.headers);
    const sniffed: Sniffed = {};
    if (MUTATING.has(req.method)) sniffResponse(res, sniffed);
    res.once("finish", () => {
      if (res.locals.testMode) return;
      try {
        const entry = buildEntry(req, res, path, app, sniffed);
        if (entry) logActivity(entry);
      } catch (err) {
        console.error("[activity] capture failed", err);
      }
    });
  } catch (err) {
    console.error("[activity] setup failed", err);
  }
  next();
};
