import { z } from "zod";
import { indianPhone, personName } from "../../lib/validators.js";
import { loginId } from "../admin/routes.js";
import { currentPassword } from "../credentials/reauth.js";
import { deleteBody } from "../deletes/schema.js";

/** TEST: a test login that picks a role at sign-in and works only in the test copy (lib/testSandbox.ts). */
export const STAFF_ROLES = ["DEVELOPER", "OWNER", "STORE_STAFF", "STAFF", "TEST"] as const;
const ymd = z.iso.date();
const password = z.string().min(6, "Password must be at least 6 characters").max(200);
const optionalEmail = z
  .union([z.literal(""), z.email().max(200)])
  .nullish()
  .transform((s) => (s ? s.trim().toLowerCase() : null));
const locationIds = z.array(z.number().int().positive()).max(50);
/** Two-digit staff number printed on POS bills, "01" to "99". */
const staffCode = z.string().trim().regex(/^(0[1-9]|[1-9]\d)$/, "Staff code is 2 digits, 01 to 99");

export const staffCreateBody = z.object({
  name: personName,
  username: loginId,
  email: optionalEmail,
  role: z.enum(STAFF_ROLES),
  active: z.boolean().default(true),
  locationIds: locationIds.default([]),
  /** Leave out to take the next free code. */
  staffCode: staffCode.optional(),
  password,
  /** The acting developer's own password: creating an account sets a login ID, role and password. */
  currentPassword,
});

export const staffUpdateBody = z
  .object({
    name: personName,
    username: loginId,
    email: optionalEmail,
    role: z.enum(STAFF_ROLES),
    active: z.boolean(),
    locationIds,
    staffCode,
    /** New password; leave out to keep the current one. */
    password,
    /** Attendance kiosk PIN (STAFF and STORE_STAFF only): 4-6 digits to set or change, null to clear, leave out to keep. */
    attendancePin: z.union([z.string().regex(/^\d{4,6}$/, "PIN is 4 to 6 digits"), z.null()]),
    /** Required when the login ID, role or password changes or the account is deactivated. */
    currentPassword,
  })
  .partial();

export const passwordResetBody = z.object({ password, currentPassword });

/** Deleting staff, like every delete: reason and password, and the typed name must match the account's name (case and outer spaces ignored). */
export const staffDeleteBody = deleteBody.pick({ reason: true, password: true }).extend({ confirm: z.string().trim().min(1).max(120) });

export const customerListQuery = z.object({
  q: z.string().trim().max(80).optional(),
  hasOrders: z.enum(["yes", "no"]).optional(),
  channel: z.enum(["ONLINE", "POS"]).optional(),
  /** Website customers, shop customers, or customers who are both (see customers/scope.ts). */
  audience: z.enum(["website", "shop", "both"]).optional(),
  lastOrderFrom: ymd.optional(),
  lastOrderTo: ymd.optional(),
  tag: z.string().trim().toLowerCase().max(40).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const customerUpdateBody = z
  .object({
    name: personName.optional(),
    phone: indianPhone.optional(),
    email: optionalEmail.optional(),
    /** Required when the phone number changes: it is the customer's login. */
    currentPassword: z.string().min(1).max(200).optional(),
  })
  .strict();

export const noteBody = z.object({ text: z.string().trim().min(1).max(2000) });

export const tagsBody = z.object({
  tags: z
    .array(z.string().trim().toLowerCase().regex(/^[a-z0-9 _-]{1,40}$/, "Tags are 1-40 letters, digits, spaces, _ or -"))
    .max(20),
});

export const rangeQuery = z
  .object({
    from: ymd,
    to: ymd,
    groupBy: z.enum(["day", "month"]).default("day"),
  })
  .refine((r) => r.from <= r.to, { message: "From date must be on or before the to date", path: ["from"] })
  .refine((r) => Date.parse(r.to) - Date.parse(r.from) <= 731 * 24 * 3600_000, {
    message: "Pick a range of at most two years",
    path: ["to"],
  });

/** IST calendar date (YYYY-MM-DD) `daysAgo` days before today. */
const istYmd = (daysAgo = 0) => new Date(Date.now() + 330 * 60_000 - daysAgo * 24 * 3600_000).toISOString().slice(0, 10);

/** Staff performance: defaults to the last 30 IST days including today. */
/** Optional cap on ranked report rows (e.g. the Reports page asks for its top 5). */
export const reportLimitQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).optional() });

export const staffPerformanceQuery = z
  .object({
    from: ymd.default(() => istYmd(29)),
    to: ymd.default(() => istYmd()),
    locationId: z.coerce.number().int().positive().optional(),
  })
  .refine((r) => r.from <= r.to, { message: "From date must be on or before the to date", path: ["from"] })
  .refine((r) => Date.parse(r.to) - Date.parse(r.from) <= 731 * 24 * 3600_000, {
    message: "Pick a range of at most two years",
    path: ["to"],
  });

export const stockQuery =z.object({ locationId: z.coerce.number().int().positive().optional() });

/** POS bills across shops: one IST day range (defaults to today), newest first, a page at a time. */
export const billsQuery = z
  .object({
    from: ymd.default(() => istYmd()),
    to: ymd.default(() => istYmd()),
    locationId: z.coerce.number().int().positive().optional(),
    /** Bill number (POSB1-00012), its short number (12), or the customer's phone or name. */
    q: z.string().trim().max(80).optional(),
    cashierId: z.coerce.number().int().positive().optional(),
    method: z.enum(["CASH", "CARD", "UPI"]).optional(),
    /** Only bills with a return on them, or exchange bills. */
    returns: z.enum(["yes"]).optional(),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  })
  .refine((r) => r.from <= r.to, { message: "From date must be on or before the to date", path: ["from"] })
  .refine((r) => Date.parse(r.to) - Date.parse(r.from) <= 731 * 24 * 3600_000, {
    message: "Pick a range of at most two years",
    path: ["to"],
  });

export type BillsQuery = z.infer<typeof billsQuery>;

export const billNoParam = z.object({ orderNo: z.string().trim().min(1).max(40) });
