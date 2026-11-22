import { istYear } from "./istTime.js";

/**
 * Bill and order numbers.
 * - POS bills: `<shop billPrefix>-00001`, e.g. POSB1-00001 (one counter per shop).
 * - Website orders: `BBW<yy>-00001`, e.g. BBW26-00001, where yy is the IST year (the counter restarts each year).
 * Five digits, zero-padded; past 99999 the number simply grows. Older rows may still carry POS-000123 or
 * BB-2026-000123, so lookups accept those too.
 */

/** Zero-pads a counter to five digits. Larger values keep all their digits. */
export const padSeq = (n: number) => String(n).padStart(5, "0");

/** A shop's bill prefix: letters then digits, e.g. POSB1. */
export const BILL_PREFIX_RE = /^[A-Z]{2,8}\d{0,3}$/;

export const posBillNo = (prefix: string, n: number) => `${prefix}-${padSeq(n)}`;
export const posBillKey = (locationId: number) => `pos-bill:${locationId}`;

export const webOrderKey = (at = new Date()) => `web-${istYear(at)}`;
export const webOrderNo = (n: number, at = new Date()) => `BBW${String(istYear(at) % 100).padStart(2, "0")}-${padSeq(n)}`;

/** New website orders, plus the old BB-2026-000123 form. */
export const WEB_ORDER_NO_RE = /^(BBW\d{2}-\d{5,}|BB-\d{4}-\d{6,})$/;
/** Any order or bill number, new or old: BBW26-00001, POSB1-00001, BB-2026-000123, POS-000123. */
export const ORDER_NO_RE = /^([A-Z]{2,8}\d{0,3}-\d{5,9}|BB-\d{4}-\d{6,9})$/;

/** Trims a typed number and upper-cases it when it looks like an order number, so "bbw26-00001 " finds BBW26-00001. */
export const normalizeOrderNo = (s: string) => {
  const up = s.trim().toUpperCase();
  return ORDER_NO_RE.test(up) ? up : s.trim();
};
