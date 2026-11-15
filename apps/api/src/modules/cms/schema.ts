import { z } from "zod";

/** Only files written by our own upload endpoint. */
const uploadUrl = z.string().regex(/^\/uploads\/[a-f0-9-]{36}\.(jpg|png|webp)$/, "Upload the image first");
/** A shop path ("/collections/sale") or an absolute http(s) URL. Blocks javascript: and protocol-relative links. */
const link = z
  .string()
  .trim()
  .max(500)
  .regex(/^(\/(?!\/)\S*|https?:\/\/\S+)$/, "Use a shop path like /collections/sale or a full https:// link");
const text = (max: number) => z.string().trim().max(max).default("");
/** ISO instant with offset (the admin sends IST as +05:30); null clears it. */
const instant = z.iso
  .datetime({ offset: true })
  .transform((s) => new Date(s))
  .nullish()
  .transform((d) => d ?? null);
const slug = z
  .string()
  .trim()
  .toLowerCase()
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers and hyphens");

export const idParam = z.object({ id: z.coerce.number().int().positive() });
export const slugParam = z.object({ slug: z.string().trim().toLowerCase().max(80) });
export const orderBody = z.object({ ids: z.array(z.number().int().positive()).min(1).max(200) });

export const bannerBody = z
  .object({
    heading: z.string().trim().min(1).max(120),
    subtext: text(300),
    buttonLabel: text(40),
    buttonLink: z.union([z.literal(""), link]).default(""),
    imageUrl: uploadUrl,
    mobileImageUrl: uploadUrl.nullish().transform((v) => v ?? null),
    isActive: z.boolean().default(true),
    startsAt: instant,
    endsAt: instant,
  })
  .refine((b) => !b.startsAt || !b.endsAt || b.startsAt < b.endsAt, { message: "End must be after start", path: ["endsAt"] })
  .refine((b) => !b.buttonLabel === !b.buttonLink, { message: "Give the button both a label and a link", path: ["buttonLink"] });
export type BannerInput = z.infer<typeof bannerBody>;

export const sectionConfig = {
  COLLECTION_PRODUCTS: z.object({ collectionId: z.number().int().positive(), limit: z.number().int().min(4).max(24).default(12) }),
  CATEGORY_TILES: z.object({ categoryIds: z.array(z.number().int().positive()).min(1).max(12) }),
  BANNER_STRIP: z.object({
    text: z.string().trim().min(1).max(200),
    linkLabel: text(40),
    link: z.union([z.literal(""), link]).default(""),
    imageUrl: uploadUrl.nullish().transform((v) => v ?? null),
  }),
  RICH_TEXT: z.object({ body: z.string().max(20_000) }),
};

const sectionBase = { title: text(120), isActive: z.boolean().default(true) };
export const sectionBody = z.discriminatedUnion("type", [
  z.object({ type: z.literal("COLLECTION_PRODUCTS"), config: sectionConfig.COLLECTION_PRODUCTS, ...sectionBase }),
  z.object({ type: z.literal("CATEGORY_TILES"), config: sectionConfig.CATEGORY_TILES, ...sectionBase }),
  z.object({ type: z.literal("BANNER_STRIP"), config: sectionConfig.BANNER_STRIP, ...sectionBase }),
  z.object({ type: z.literal("RICH_TEXT"), config: sectionConfig.RICH_TEXT, ...sectionBase }),
]);
export type SectionInput = z.infer<typeof sectionBody>;

const seo = { seoTitle: text(70), seoDescription: text(170) };

export const pageBody = z.object({
  title: z.string().trim().min(1).max(120),
  slug: slug.optional(),
  body: z.string().max(50_000).default(""),
  isPublished: z.boolean().default(false),
  ...seo,
});
export type PageInput = z.infer<typeof pageBody>;

export const postBody = z.object({
  title: z.string().trim().min(1).max(160),
  slug: slug.optional(),
  coverImageUrl: uploadUrl.nullish().transform((v) => v ?? null),
  excerpt: text(300),
  body: z.string().max(100_000).default(""),
  authorName: text(80),
  tags: z.array(z.string().trim().toLowerCase().min(1).max(30)).max(10).default([]),
  isPublished: z.boolean().default(false),
  publishedAt: instant,
  ...seo,
});
export type PostInput = z.infer<typeof postBody>;

export const postListQuery = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(12),
  q: z.string().trim().max(100).optional(),
  tag: z.string().trim().toLowerCase().max(30).optional(),
});
