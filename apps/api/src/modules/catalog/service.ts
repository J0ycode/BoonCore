import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { AgeBand, Gender } from "../../generated/prisma/enums.js";
import { priceBands, type ListProductsQuery, type PriceBandKey } from "./schema.js";
import { ratingSummary } from "../reviews/routes.js";
import { searchProductIds } from "./search.js";

/** Variants (and products, summed over sizes) at or below this stock get a "Low stock" badge. */
const LOW_STOCK = 3;
/** Products created this recently get a "New" badge. */
const NEW_DAYS = 30;
const DAY_MS = 86_400_000;
/** Best sellers: units sold in this many days; the top 10% of live products, and never fewer than BEST_SELLER_MIN. */
const BEST_SELLER_DAYS = 30;
const BEST_SELLER_MIN = 8;
const BEST_SELLER_TTL_MS = 30 * 60_000;
/** Most relevant search matches considered by a listing search. */
const SEARCH_LIMIT = 500;

const discountPercent = (mrp: number, price: number) => (mrp > price ? Math.round(((mrp - price) / mrp) * 100) : 0);
const isNew = (createdAt: Date, now = Date.now()) => now - createdAt.getTime() < NEW_DAYS * DAY_MS;

let bestSellerCache: { ids: Set<number>; until: number } | null = null;

/**
 * Product ids with the most units sold (website and shops) in the last 30 days. One grouped query, cached for 30
 * minutes in memory, so listings pay nothing per request.
 */
export async function bestSellerIds(now = Date.now()): Promise<Set<number>> {
  if (bestSellerCache && bestSellerCache.until > now) return bestSellerCache.ids;
  const [live, sold] = await Promise.all([
    prisma.product.count({ where: { isActive: true, websiteStatus: "LIVE" } }),
    prisma.orderItem.groupBy({
      by: ["productId"],
      where: {
        productId: { not: null },
        order: { status: { in: ["PAID", "PACKED", "SHIPPED", "DELIVERED"] }, createdAt: { gte: new Date(now - BEST_SELLER_DAYS * DAY_MS) } },
      },
      _sum: { qty: true },
    }),
  ]);
  const top = Math.max(BEST_SELLER_MIN, Math.ceil(live * 0.1));
  const ids = new Set(
    sold
      .filter((r) => (r._sum.qty ?? 0) > 0)
      .sort((a, b) => (b._sum.qty ?? 0) - (a._sum.qty ?? 0) || a.productId! - b.productId!)
      .slice(0, top)
      .map((r) => r.productId!),
  );
  bestSellerCache = { ids, until: now + BEST_SELLER_TTL_MS };
  return ids;
}

/** Test hook: forget the cached best sellers. */
export const resetBestSellers = () => {
  bestSellerCache = null;
};

const LIVE = { isActive: true, websiteStatus: "LIVE" } satisfies Prisma.ProductWhereInput;

/**
 * Products the website files under any of these website categories (WebCategory): the product's own
 * websiteCategoryId, else the website category its store category is mapped to. Products with neither are on no
 * category page (still reachable by URL and search).
 */
export const inWebCategory = (ids: number[]): Prisma.ProductWhereInput => ({
  OR: [{ websiteCategoryId: { in: ids } }, { websiteCategoryId: null, category: { webCategoryId: { in: ids } } }],
});

/** Website categories with at least one live product filed directly under them. */
export const hasWebProducts: Prisma.WebCategoryWhereInput = {
  OR: [{ products: { some: LIVE } }, { storeCategories: { some: { products: { some: { ...LIVE, websiteCategoryId: null } } } } }],
};

const crumbCategory = { select: { id: true, name: true, slug: true, parent: { select: { name: true, slug: true } } } } as const;
/** Select what webCategory() needs. */
export const webCategorySelect = { websiteCategory: crumbCategory, category: { select: { webCategory: crumbCategory } } } as const;
/** The product's website category, or null when it is on no category page. */
export const webCategory = <C>(p: { websiteCategory: C | null; category: { webCategory: C | null } }): C | null =>
  p.websiteCategory ?? p.category.webCategory;

/** The website menu: the main categories always, with the subcategories that have something to sell. */
export async function getCategoryTree() {
  return prisma.webCategory.findMany({
    where: { parentId: null },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
      slug: true,
      children: {
        where: hasWebProducts,
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
        select: { id: true, name: true, slug: true },
      },
    },
  });
}

/**
 * Where an old category URL should go: a store category slug mapped to a website category resolves to that
 * website category's slug. Null when the slug is a website category already or is unknown.
 */
export async function movedCategorySlug(slug: string): Promise<string | null> {
  if (await prisma.webCategory.findUnique({ where: { slug }, select: { id: true } })) return null;
  const old = await prisma.category.findUnique({ where: { slug }, select: { webCategory: { select: { slug: true } } } });
  return old?.webCategory?.slug ?? null;
}

export async function getCollections() {
  return prisma.collection.findMany({ orderBy: { sortOrder: "asc" }, select: { id: true, name: true, slug: true } });
}

/** A website category and its subcategories (the tree is two levels). Old store category slugs resolve through the mapping. */
async function categoryWithDescendants(slug: string) {
  const all = await prisma.webCategory.findMany({ select: { id: true, slug: true, name: true, parentId: true } });
  const moved = all.some((c) => c.slug === slug) ? null : await movedCategorySlug(slug);
  const root = all.find((c) => c.slug === (moved ?? slug));
  if (!root) throw new HttpError(404, "Category not found");
  const ids = [root.id, ...all.filter((c) => c.parentId === root.id).map((c) => c.id)];
  const parent = all.find((c) => c.id === root.parentId);
  return {
    ids,
    category: {
      name: root.name,
      slug: root.slug,
      parent: parent ? { name: parent.name, slug: parent.slug } : null,
    },
  };
}

const listSelect = {
  id: true,
  name: true,
  slug: true,
  price: true,
  mrp: true,
  gender: true,
  createdAt: true,
  images: { orderBy: { sortOrder: "asc" }, take: 1, select: { url: true, alt: true, width: true, height: true, variants: true } },
  // Every active size, for the size run on the card and the stock badges.
  variants: { where: { isActive: true }, orderBy: { sortOrder: "asc" }, select: { label: true, stock: true } },
} satisfies Prisma.ProductSelect;

type ListRow = Prisma.ProductGetPayload<{ select: typeof listSelect }>;

type Rating = { avgRating: number | null; reviewCount: number };

const toListItem = ({ images, variants, createdAt, ...p }: ListRow, rating: Rating, best: Set<number>) => {
  const stock = variants.reduce((sum, v) => sum + v.stock, 0);
  return {
    ...p,
    image: images[0] ?? null,
    inStock: stock > 0,
    // Exact counts stay internal; the card only shows a badge.
    lowStock: stock > 0 && stock <= LOW_STOCK,
    isNew: isNew(createdAt),
    bestSeller: best.has(p.id),
    sizes: variants.map((v) => ({ label: v.label, inStock: v.stock > 0 })),
    discountPercent: discountPercent(p.mrp, p.price),
    ...rating,
  };
};

/** List items with rating summaries, loaded in one grouped query for the whole page. */
async function toListItems(rows: ListRow[]) {
  if (rows.length === 0) return [];
  const [groups, best] = await Promise.all([
    prisma.review.groupBy({
      by: ["productId"],
      where: { productId: { in: rows.map((r) => r.id) } },
      _avg: { rating: true },
      _count: { _all: true },
    }),
    bestSellerIds(),
  ]);
  const ratings = new Map<number, Rating>(
    groups.map((g) => [
      g.productId,
      {
        avgRating: g._avg.rating === null ? null : Math.round(g._avg.rating * 10) / 10,
        reviewCount: g._count._all,
      },
    ]),
  );
  return rows.map((r) => toListItem(r, ratings.get(r.id) ?? { avgRating: null, reviewCount: 0 }, best));
}

export async function listProducts(q: ListProductsQuery) {
  const where: Prisma.ProductWhereInput = { isActive: true, websiteStatus: "LIVE" };
  let category = null;

  if (q.category) {
    const found = await categoryWithDescendants(q.category);
    Object.assign(where, inWebCategory(found.ids));
    category = found.category;
  }
  if (q.collection) where.collections = { some: { slug: q.collection } };
  // Search runs once through the trigram-indexed query; filters and facets then work on the matched ids.
  let rank: Map<number, number> | null = null;
  if (q.q) {
    const hits = await searchProductIds(q.q, { description: true, limit: SEARCH_LIMIT });
    rank = new Map(hits.map((h, i) => [h.id, i]));
    where.id = { in: hits.map((h) => h.id) };
  }

  const orderBy: Prisma.ProductOrderByWithRelationInput[] = {
    featured: [{ createdAt: "asc" as const }],
    newest: [{ createdAt: "desc" as const }],
    "price-asc": [{ price: "asc" as const }],
    "price-desc": [{ price: "desc" as const }],
  }[q.sort];
  orderBy.push({ id: "asc" });

  const filtered = { AND: [where, ...filters(q)] };
  const skip = (q.page - 1) * q.limit;
  const page = async (): Promise<[number, ListRow[]]> => {
    // "featured" with a search term means most relevant first.
    if (rank && q.sort === "featured") {
      const r = rank;
      const ids = (await prisma.product.findMany({ where: filtered, select: { id: true } }))
        .map((p) => p.id)
        .sort((a, b) => r.get(a)! - r.get(b)!);
      const pageIds = ids.slice(skip, skip + q.limit);
      const rows = await prisma.product.findMany({ where: { id: { in: pageIds } }, select: listSelect });
      return [ids.length, rows.sort((a, b) => r.get(a.id)! - r.get(b.id)!)];
    }
    return prisma.$transaction([
      prisma.product.count({ where: filtered }),
      prisma.product.findMany({ where: filtered, orderBy, skip, take: q.limit, select: listSelect }),
    ]);
  };
  const [[total, rows], facets] = await Promise.all([page(), getFacets(where, q)]);

  return {
    items: await toListItems(rows),
    total,
    page: q.page,
    pageCount: Math.max(1, Math.ceil(total / q.limit)),
    category,
    facets,
  };
}

type FilterKey = "gender" | "age" | "price";

function priceRange(key: PriceBandKey): Prisma.IntFilter {
  const band: { min?: number; max?: number } = priceBands.find((b) => b.key === key)!;
  return { ...(band.min !== undefined && { gte: band.min }), ...(band.max !== undefined && { lte: band.max }) };
}

/** User-selected filters as AND clauses, optionally leaving one out (for that facet's own counts). */
function filters(q: ListProductsQuery, skip?: FilterKey): Prisma.ProductWhereInput[] {
  const and: Prisma.ProductWhereInput[] = [];
  if (skip !== "gender" && q.gender?.length) and.push({ gender: { in: q.gender } });
  if (skip !== "age" && q.age?.length) and.push({ variants: { some: { ageBand: { in: q.age } } } });
  if (skip !== "price" && q.price) and.push({ price: priceRange(q.price) });
  if (q.inStock) and.push({ variants: { some: { isActive: true, stock: { gt: 0 } } } });
  return and;
}

/**
 * Filter options with product counts. Each facet is counted with the other filters applied
 * but not its own, so options stay selectable. Options with no products are left out.
 */
async function getFacets(base: Prisma.ProductWhereInput, q: ListProductsQuery) {
  const without = (key: FilterKey) => ({ AND: [base, ...filters(q, key)] });

  const [genderRows, ageRows, priceCounts] = await Promise.all([
    prisma.product.groupBy({ by: ["gender"], where: without("gender"), _count: { _all: true } }),
    prisma.productVariant.findMany({
      where: { product: without("age"), ageBand: { not: null } },
      distinct: ["productId", "ageBand"],
      select: { ageBand: true },
    }),
    Promise.all(
      priceBands.map((b) => prisma.product.count({ where: { AND: [without("price"), { price: priceRange(b.key) }] } })),
    ),
  ]);

  const genderCount = new Map(genderRows.map((r) => [r.gender, r._count._all]));
  // Most items are unisex: only offer a gender filter where boy/girl items exist.
  const hasGendered = (genderCount.get("BOY") ?? 0) + (genderCount.get("GIRL") ?? 0) > 0 || !!q.gender?.length;

  const ageCount = new Map<AgeBand, number>();
  for (const { ageBand } of ageRows) if (ageBand) ageCount.set(ageBand, (ageCount.get(ageBand) ?? 0) + 1);

  return {
    gender: hasGendered
      ? Object.values(Gender)
          .map((value) => ({ value, count: genderCount.get(value) ?? 0 }))
          .filter((o) => o.count > 0 || q.gender?.includes(o.value))
      : [],
    // "MOM" is a maternity size marker, not a useful age filter.
    age: Object.values(AgeBand)
      .filter((value) => value !== "MOM")
      .map((value) => ({ value, count: ageCount.get(value) ?? 0 }))
      .filter((o) => o.count > 0 || q.age?.includes(o.value)),
    price: priceBands
      .map((b, i) => ({ key: b.key, label: b.label, count: priceCounts[i] }))
      .filter((o) => o.count > 0 || o.key === q.price),
  };
}

export async function getProduct(slug: string) {
  const p = await prisma.product.findFirst({
    where: { slug, isActive: true, websiteStatus: "LIVE" },
    select: {
      id: true,
      name: true,
      slug: true,
      description: true,
      gender: true,
      price: true,
      mrp: true,
      createdAt: true,
      ...webCategorySelect,
      images: { orderBy: { sortOrder: "asc" }, select: { id: true, url: true, alt: true, width: true, height: true, variants: true } },
      variants: {
        orderBy: { sortOrder: "asc" },
        select: { id: true, sku: true, label: true, ageBand: true, price: true, mrp: true, stock: true, isActive: true },
      },
    },
  });
  if (!p) throw new HttpError(404, "Product not found");

  const [related, rating, best] = await Promise.all([
    prisma.product.findMany({
    where: { ...LIVE, ...inWebCategory([webCategory(p)?.id ?? 0]), id: { not: p.id } },
    orderBy: { createdAt: "desc" },
    take: 8,
    select: listSelect,
    }),
    ratingSummary(p.id),
    bestSellerIds(),
  ]);

  const { category: _category, websiteCategory: _websiteCategory, variants, createdAt, ...rest } = p;
  const filed = webCategory(p);
  const category = filed && { name: filed.name, slug: filed.slug, parent: filed.parent };
  const totalStock = variants.reduce((sum, v) => sum + (v.isActive ? v.stock : 0), 0);
  return {
    ...rest,
    category,
    discountPercent: discountPercent(p.mrp, p.price),
    isNew: isNew(createdAt),
    bestSeller: best.has(p.id),
    lowStock: totalStock > 0 && totalStock <= LOW_STOCK,
    ...rating,
    // Exact stock counts stay internal; the shop only needs availability.
    variants: variants.map(({ stock, isActive: _isActive, ...v }) => ({
      ...v,
      inStock: stock > 0,
      lowStock: stock > 0 && stock <= LOW_STOCK,
      discountPercent: discountPercent(v.mrp, v.price),
    })),
    related: await toListItems(related),
  };
}
