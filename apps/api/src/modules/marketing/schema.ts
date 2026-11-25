import { z } from "zod";

export const campaignStatuses = ["PLANNING", "ACTIVE", "DONE"] as const;
export const itemTypes = ["PLAN", "VIDEO_SCRIPT", "POST", "WHATSAPP", "GOOGLE_POST", "IDEA"] as const;
export const channels = ["INSTAGRAM", "FACEBOOK", "WHATSAPP", "GOOGLE", "WEBSITE", "IN_STORE", "ALL"] as const;
export const itemStatuses = ["DRAFT", "READY", "POSTED"] as const;

/** An IST calendar day, "YYYY-MM-DD". */
const ymd = z.iso.date();
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((s) => s || null);

export const campaignBody = z
  .object({
    name: z.string().trim().min(1, "Give the campaign a name").max(120),
    startDate: ymd,
    endDate: ymd,
    goal: text(500),
    notes: text(20_000),
    status: z.enum(campaignStatuses).default("PLANNING"),
  })
  .refine((b) => b.endDate >= b.startDate, { message: "The end date cannot be before the start date", path: ["endDate"] });
export type CampaignBody = z.infer<typeof campaignBody>;

export const itemBody = z.object({
  campaignId: z.number().int().positive().nullish().transform((n) => n ?? null),
  type: z.enum(itemTypes),
  title: z.string().trim().min(1, "Give the item a title").max(160),
  channels: z
    .array(z.enum(channels))
    .max(channels.length)
    .default([])
    .transform((list) => [...new Set(list)]),
  scheduledFor: ymd.nullish().transform((s) => s ?? null),
  body: z.string().max(20_000).default(""),
  bodyMl: text(20_000),
  hashtags: text(1_000),
  status: z.enum(itemStatuses).default("DRAFT"),
  assetIds: z.array(z.number().int().positive()).max(20).default([]),
});
export type ItemBody = z.infer<typeof itemBody>;

export const itemListQuery = z
  .object({
    /** A campaign id, or "none" for items outside any campaign. */
    campaignId: z.union([z.literal("none"), z.coerce.number().int().positive()]).optional(),
    type: z.enum(itemTypes).optional(),
    channel: z.enum(channels).optional(),
    status: z.enum(itemStatuses).optional(),
    from: ymd.optional(),
    to: ymd.optional(),
  })
  .refine((q) => !q.from || !q.to || q.to >= q.from, { message: "The end date cannot be before the start date", path: ["to"] });
export type ItemListQuery = z.infer<typeof itemListQuery>;

export const idParam = z.object({ id: z.coerce.number().int().positive() });
