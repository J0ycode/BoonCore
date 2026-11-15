import type { MessageTemplateKey } from "../../generated/prisma/client.js";

export const TEMPLATE_KEYS = ["ORDER_CONFIRMED", "PACKED", "SHIPPED", "DELIVERED", "CANCELLED", "POS_RECEIPT"] as const satisfies readonly MessageTemplateKey[];

export const TEMPLATE_MAX_LENGTH = 1000;

export const PLACEHOLDERS = ["name", "orderNo", "items", "total", "courier", "trackingNo", "trackingUrl", "shopName"] as const;
export type TemplateValues = Record<(typeof PLACEHOLDERS)[number], string>;

/** Used when staff have not edited a template yet, and by the seed. */
export const DEFAULT_TEMPLATES: Record<MessageTemplateKey, string> = {
  ORDER_CONFIRMED:
    "Hi {name}, thank you for shopping with {shopName}! Your order {orderNo} is confirmed.\n\n{items}\n\nTotal: {total}\n\nWe will message you when it is packed.",
  PACKED: "Hi {name}, your {shopName} order {orderNo} is packed and will be shipped soon.",
  SHIPPED:
    "Hi {name}, your {shopName} order {orderNo} has been shipped with {courier}.\nTracking number: {trackingNo}\nTrack here: {trackingUrl}",
  DELIVERED: "Hi {name}, your {shopName} order {orderNo} has been delivered. We hope your little one loves it!",
  CANCELLED:
    "Hi {name}, your {shopName} order {orderNo} has been cancelled. Please reply to this message if you have any questions.",
  POS_RECEIPT: "Hi {name}, thank you for visiting {shopName}! Bill {orderNo}\n\n{items}\n\nTotal: {total}",
};

const isPlaceholder = (name: string) => (PLACEHOLDERS as readonly string[]).includes(name);

/**
 * Replaces known {placeholders}; unknown braces are left as typed. Missing values become an empty string,
 * and a line whose placeholders are all empty is dropped (so "Track here: {trackingUrl}" vanishes without a link).
 */
export function fillTemplate(body: string, values: TemplateValues): string {
  return body
    .split("\n")
    .filter((line) => {
      const names = [...line.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).filter(isPlaceholder);
      return names.length === 0 || names.some((n) => values[n as keyof TemplateValues]?.trim());
    })
    .map((line) =>
      line.replace(/\{(\w+)\}/g, (match, name: string) => (isPlaceholder(name) ? values[name as keyof TemplateValues] : match)),
    )
    .join("\n");
}
