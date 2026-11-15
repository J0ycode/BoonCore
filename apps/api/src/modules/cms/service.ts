import { Prisma } from "../../generated/prisma/client.js";
import { storeImage, uploadInfo } from "../../lib/images.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { slugify } from "../admin-products/service.js";
import type { BannerInput, PageInput, PostInput, SectionInput } from "./schema.js";

/**
 * Removes raw HTML tags from markdown so stored content can never carry markup. Repeats until stable so
 * nested tricks like "<scr<script>ipt>" do not reassemble. Text such as "<3 months" is kept.
 */
export function stripHtml(markdown: string): string {
  let out = markdown;
  for (let prev = ""; prev !== out; ) {
    prev = out;
    out = out.replace(/<!--[\s\S]*?-->/g, "").replace(/<\/?[a-z!][^>]*>/gi, "");
  }
  return out;
}

const isUniqueViolation = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";

async function withSlugCheck<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (isUniqueViolation(err)) throw new HttpError(409, "That slug is already in use");
    throw err;
  }
}

async function orNotFound<T>(what: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") throw new HttpError(404, `${what} not found`);
    throw err;
  }
}

// ---------------------------------------------------------------- Images

export async function saveImage(buffer: Buffer | undefined): Promise<string> {
  if (!buffer) throw new HttpError(400, "Choose an image to upload");
  return (await storeImage(buffer)).url;
}

// ---------------------------------------------------------------- Ordering

type Orderable = "cmsBanner" | "cmsSection";

async function reorder(model: Orderable, ids: number[]) {
  const rows = model === "cmsBanner" ? await prisma.cmsBanner.findMany({ select: { id: true } }) : await prisma.cmsSection.findMany({ select: { id: true } });
  const own = new Set(rows.map((r) => r.id));
  if (ids.length !== own.size || new Set(ids).size !== own.size || ids.some((id) => !own.has(id))) {
    throw new HttpError(400, "Send every item exactly once");
  }
  await prisma.$transaction(
    ids.map((id, sortOrder) =>
      model === "cmsBanner" ? prisma.cmsBanner.update({ where: { id }, data: { sortOrder } }) : prisma.cmsSection.update({ where: { id }, data: { sortOrder } }),
    ),
  );
}

async function nextSortOrder(model: Orderable) {
  const agg = model === "cmsBanner" ? await prisma.cmsBanner.aggregate({ _max: { sortOrder: true } }) : await prisma.cmsSection.aggregate({ _max: { sortOrder: true } });
  return (agg._max.sortOrder ?? -1) + 1;
}

// ---------------------------------------------------------------- Banners

const bannerOrder = [{ sortOrder: "asc" as const }, { id: "asc" as const }];

export const listBanners = () => prisma.cmsBanner.findMany({ orderBy: bannerOrder });

export async function getBanner(id: number) {
  const banner = await prisma.cmsBanner.findUnique({ where: { id } });
  if (!banner) throw new HttpError(404, "Banner not found");
  return banner;
}

export async function createBanner(input: BannerInput) {
  return prisma.cmsBanner.create({ data: { ...input, sortOrder: await nextSortOrder("cmsBanner") } });
}

export const updateBanner = (id: number, input: BannerInput) => orNotFound("Banner", () => prisma.cmsBanner.update({ where: { id }, data: input }));
export const deleteBanner = (id: number) => orNotFound("Banner", () => prisma.cmsBanner.delete({ where: { id } }));
export const reorderBanners = async (ids: number[]) => {
  await reorder("cmsBanner", ids);
  return listBanners();
};

// ---------------------------------------------------------------- Sections

const sectionData = (input: SectionInput) => ({
  type: input.type,
  title: input.title,
  isActive: input.isActive,
  config: input.type === "RICH_TEXT" ? { body: stripHtml(input.config.body) } : input.config,
});

export const listSections = () => prisma.cmsSection.findMany({ orderBy: bannerOrder });

export async function getSection(id: number) {
  const section = await prisma.cmsSection.findUnique({ where: { id } });
  if (!section) throw new HttpError(404, "Section not found");
  return section;
}

export async function createSection(input: SectionInput) {
  return prisma.cmsSection.create({ data: { ...sectionData(input), sortOrder: await nextSortOrder("cmsSection") } });
}

export const updateSection = (id: number, input: SectionInput) =>
  orNotFound("Section", () => prisma.cmsSection.update({ where: { id }, data: sectionData(input) }));
export const deleteSection = (id: number) => orNotFound("Section", () => prisma.cmsSection.delete({ where: { id } }));
export const reorderSections = async (ids: number[]) => {
  await reorder("cmsSection", ids);
  return listSections();
};

// ---------------------------------------------------------------- Pages

const pageData = (input: PageInput) => ({ ...input, slug: input.slug || slugify(input.title), body: stripHtml(input.body) });

export const listPages = () =>
  prisma.cmsPage.findMany({
    orderBy: { title: "asc" },
    select: { id: true, slug: true, title: true, isPublished: true, updatedAt: true },
  });

export async function getPage(id: number) {
  const page = await prisma.cmsPage.findUnique({ where: { id } });
  if (!page) throw new HttpError(404, "Page not found");
  return page;
}

export const createPage = (input: PageInput) => withSlugCheck(() => prisma.cmsPage.create({ data: pageData(input) }));
export const updatePage = (id: number, input: PageInput) =>
  withSlugCheck(() => orNotFound("Page", () => prisma.cmsPage.update({ where: { id }, data: pageData(input) })));
export const deletePage = (id: number) => orNotFound("Page", () => prisma.cmsPage.delete({ where: { id } }));

// ---------------------------------------------------------------- Posts

const postData = (input: PostInput) => ({
  ...input,
  slug: input.slug || slugify(input.title),
  body: stripHtml(input.body),
  tags: [...new Set(input.tags)],
  // Publishing without a date publishes now; the date can also be set ahead to schedule a post.
  publishedAt: input.publishedAt ?? (input.isPublished ? new Date() : null),
});

const postSummary = {
  id: true,
  slug: true,
  title: true,
  coverImageUrl: true,
  excerpt: true,
  authorName: true,
  tags: true,
  isPublished: true,
  publishedAt: true,
  updatedAt: true,
} as const;

export async function listPosts(q: { page: number; pageSize: number; q?: string }) {
  const where: Prisma.CmsPostWhereInput = q.q ? { title: { contains: q.q, mode: "insensitive" } } : {};
  const [items, total] = await Promise.all([
    prisma.cmsPost.findMany({ where, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], skip: (q.page - 1) * q.pageSize, take: q.pageSize, select: postSummary }),
    prisma.cmsPost.count({ where }),
  ]);
  return { items, total, page: q.page, pageSize: q.pageSize };
}

export async function getPost(id: number) {
  const post = await prisma.cmsPost.findUnique({ where: { id } });
  if (!post) throw new HttpError(404, "Post not found");
  return post;
}

export const createPost = (input: PostInput) => withSlugCheck(() => prisma.cmsPost.create({ data: postData(input) }));
export const updatePost = (id: number, input: PostInput) =>
  withSlugCheck(() => orNotFound("Post", () => prisma.cmsPost.update({ where: { id }, data: postData(input) })));
export const deletePost = (id: number) => orNotFound("Post", () => prisma.cmsPost.delete({ where: { id } }));

// ---------------------------------------------------------------- Public reads

export async function publicHome(now = new Date()) {
  const [banners, sections] = await Promise.all([
    prisma.cmsBanner.findMany({
      where: {
        isActive: true,
        AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gt: now } }] }],
      },
      orderBy: bannerOrder,
      select: { id: true, heading: true, subtext: true, buttonLabel: true, buttonLink: true, imageUrl: true, mobileImageUrl: true },
    }),
    prisma.cmsSection.findMany({ where: { isActive: true }, orderBy: bannerOrder }),
  ]);

  const collectionIds = new Set<number>();
  const categoryIds = new Set<number>();
  for (const s of sections) {
    const c = s.config as Record<string, unknown>;
    if (s.type === "COLLECTION_PRODUCTS") collectionIds.add(Number(c.collectionId));
    if (s.type === "CATEGORY_TILES") for (const id of c.categoryIds as number[]) categoryIds.add(id);
  }
  const [collections, categories] = await Promise.all([
    prisma.collection.findMany({ where: { id: { in: [...collectionIds] } }, select: { id: true, name: true, slug: true } }),
    prisma.category.findMany({ where: { id: { in: [...categoryIds] } }, select: { id: true, name: true, slug: true } }),
  ]);
  const collectionById = new Map(collections.map((c) => [c.id, c]));
  const categoryById = new Map(categories.map((c) => [c.id, c]));

  // Sections whose collection or categories were deleted are skipped instead of rendering empty.
  const resolved = sections.flatMap((s): Record<string, unknown>[] => {
    const c = s.config as Record<string, unknown>;
    const base = { id: s.id, type: s.type, title: s.title };
    switch (s.type) {
      case "COLLECTION_PRODUCTS": {
        const collection = collectionById.get(Number(c.collectionId));
        return collection ? [{ ...base, collection: { name: collection.name, slug: collection.slug }, limit: Number(c.limit) || 12 }] : [];
      }
      case "CATEGORY_TILES": {
        const list = (c.categoryIds as number[]).flatMap((id) => categoryById.get(id) ?? []);
        return list.length ? [{ ...base, categories: list }] : [];
      }
      case "BANNER_STRIP":
        return [{ ...base, text: c.text, linkLabel: c.linkLabel, link: c.link, imageUrl: c.imageUrl ?? null }];
      case "RICH_TEXT":
        return [{ ...base, body: c.body }];
    }
  });
  const [bannersOut, sectionsOut] = await Promise.all([
    Promise.all(
      banners.map(async (b) => ({ ...b, imageInfo: await uploadInfo(b.imageUrl), mobileImageInfo: await uploadInfo(b.mobileImageUrl) })),
    ),
    Promise.all(
      resolved.map(async (s) => (s.type === "BANNER_STRIP" ? { ...s, imageInfo: await uploadInfo(s.imageUrl as string | null) } : s)),
    ),
  ]);
  return { banners: bannersOut, sections: sectionsOut };
}

export const publicPages = () =>
  prisma.cmsPage.findMany({ where: { isPublished: true }, orderBy: { title: "asc" }, select: { slug: true, title: true } });

export async function publicPage(slug: string) {
  const page = await prisma.cmsPage.findFirst({
    where: { slug, isPublished: true },
    select: { slug: true, title: true, body: true, seoTitle: true, seoDescription: true, updatedAt: true },
  });
  if (!page) throw new HttpError(404, "Page not found");
  return page;
}

const livePost = (now: Date): Prisma.CmsPostWhereInput => ({ isPublished: true, publishedAt: { lte: now } });

export async function publicPosts(q: { page: number; pageSize: number; tag?: string }, now = new Date()) {
  const where: Prisma.CmsPostWhereInput = { ...livePost(now), ...(q.tag ? { tags: { has: q.tag } } : {}) };
  const [items, total] = await Promise.all([
    prisma.cmsPost.findMany({
      where,
      orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      select: { slug: true, title: true, coverImageUrl: true, excerpt: true, authorName: true, tags: true, publishedAt: true },
    }),
    prisma.cmsPost.count({ where }),
  ]);
  const withInfo = await Promise.all(items.map(async (p) => ({ ...p, coverImageInfo: await uploadInfo(p.coverImageUrl) })));
  return { items: withInfo, total, page: q.page, pageCount: Math.max(1, Math.ceil(total / q.pageSize)) };
}

export async function publicPost(slug: string, now = new Date()) {
  const post = await prisma.cmsPost.findFirst({
    where: { slug, ...livePost(now) },
    select: {
      slug: true,
      title: true,
      coverImageUrl: true,
      excerpt: true,
      body: true,
      authorName: true,
      tags: true,
      publishedAt: true,
      seoTitle: true,
      seoDescription: true,
    },
  });
  if (!post) throw new HttpError(404, "Post not found");
  return { ...post, coverImageInfo: await uploadInfo(post.coverImageUrl) };
}
