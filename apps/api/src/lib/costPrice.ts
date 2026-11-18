import type { RequestHandler } from "express";
import { hasFullAccess } from "./access.js";

/**
 * Purchase prices (ProductVariant.costPrice, and any figure named costPrice or costValue) are owner/developer only.
 * Rather than trusting every select in every module, JSON responses are cleaned on the way out: anyone who is not a
 * signed-in OWNER or DEVELOPER never receives these keys, whatever route sent them.
 */
export const COST_KEYS = new Set(["costPrice", "costValue", "currentCostPrice", "costText"]);
/** Any other key that names a cost figure (e.g. "stockCostValue", "currentCostPrice") is stripped too. */
const COST_KEY_PATTERN = /cost(price|value|text)$/i;
const isCostKey = (k: string) => COST_KEYS.has(k) || COST_KEY_PATTERN.test(k);

export function stripCost(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripCost);
  if (value === null || typeof value !== "object") return value;
  const proto = Object.getPrototypeOf(value);
  // Dates, Buffers and other class instances are sent as they are; Prisma rows are plain objects.
  if (proto !== Object.prototype && proto !== null) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) if (!isCostKey(k)) out[k] = stripCost(v);
  return out;
}

export const canSeeCost = (role: string | undefined) => role !== undefined && hasFullAccess(role as Parameters<typeof hasFullAccess>[0]);

/** Wraps res.json: the role is read when the response is sent, after the route's own auth has run. */
export const hideCostPrice: RequestHandler = (req, res, next) => {
  const json = res.json.bind(res);
  res.json = (body?: unknown) => json(canSeeCost(req.staff?.role) ? body : stripCost(body));
  next();
};
