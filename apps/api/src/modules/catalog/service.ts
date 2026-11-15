import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { AgeBand, Gender } from "../../generated/prisma/enums.js";
import { priceBands, type ListProductsQuery, type PriceBandKey } from "./schema.js";
import { ratingSummary } from "../reviews/routes.js";
import { searchProductIds } from "./search.js";

/** Variants at or below this stock show a "few left" hint. */
const LOW_STOCK = 3;
/** Most relevant search matches considered by a listing search. */
const SEARCH_LIMIT = 500;

const discountPercent = (mrp: number, price: number) => (mrp > price ? Math.round(((mrp - price) / mrp) * 100) : 0);

export async function getCategoryTree() {
  return prisma.category.findMany({
    where: { parentId: null },
    orderBy: { sortOrder: "asc" },
    select: {
      id: true,
      name: true,
      slug: true,
      // Subcategories are created as products are added (brand, speciality…); hide ones with nothing to sell.
      children: {
        where: { products: { some: { isActive: true, websiteStatus: "LIVE" } } },
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
        select: { id: true, name: true, slug: true },
      },
    },
  });
}

export async function getCollections() {
  return prisma.collection.findMany({ orderBy: { sortOrder: "asc" }, select: { id: true, name: true, slug: true } });
}

/** A category and every category below it (tree is shallow, so load the whole table). */
async function categoryWithDescendants(slug: string) {
  const all = await prisma.category.findMany({ select: { id: true, slug: true, name: true, parentId: true } });
  const root = all.find((c) => c.slug === slug);
  if (!root) throw new HttpError(404, "Category not found");
  const ids = [root.id];
  for (let i = 0; i < ids.length; i++) {
    for (const c of all) if (c.parentId === ids[i]) ids.push(c.id);
  }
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
  images: { orderBy: { sortOrder: "asc" }, take: 1, select: { url: true, alt: true, width: true, height: true, variants: true } },
  variants: { where: { stock: { gt: 0 } }, take: 1, select: { id: true } },
} satisfies Prisma.ProductSelect;

type ListRow = Prisma.ProductGetPayload<{ select: typeof listSelect }>;

type Rating = { avgRating: number | null; reviewCount: number };

const toListItem = ({ images, variants, ...p }: ListRow, rating: Rating) => ({
  ...p,
  image: images[0] ?? null,
  inStock: variants.length > 0,
  discountPercent: discountPercent(p.mrp, p.price),
  ...rating,
});

/** List items with rating summaries, loaded in one grouped query for the whole page. */
async function toListItems(rows: ListRow[]) {
  if (rows.length === 0) return [];
  const groups = await prisma.review.groupBy({
    by: ["productId"],
    where: { productId: { in: rows.map((r) => r.id) } },
    _avg: { rating: true },
    _count: { _all: true },
  });
  const ratings = new Map<number, Rating>(
    groups.map((g) => [
      g.productId,
      {
        avgRating: g._avg.rating === null ? null : Math.round(g._avg.rating * 10) / 10,
        reviewCount: g._count._all,
      },
    ]),
  );
  return rows.map((r) => toListItem(r, ratings.get(r.id) ?? { avgRating: null, reviewCount: 0 }));
}

export async function listProducts(q: ListProductsQuery) {
  const where: Prisma.ProductWhereInput = { isActive: true, websiteStatus: "LIVE" };
  let category = null;

  if (q.category) {
    const found = await categoryWithDescendants(q.category);
    where.categoryId = { in: found.ids };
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
      categoryId: true,
      category: { select: { name: true, slug: true, parent: { select: { name: true, slug: true } } } },
      images: { orderBy: { sortOrder: "asc" }, select: { id: true, url: true, alt: true, width: true, height: true, variants: true } },
      variants: {
        orderBy: { sortOrder: "asc" },
        select: { id: true, sku: true, label: true, ageBand: true, price: true, mrp: true, stock: true },
      },
    },
  });
  if (!p) throw new HttpError(404, "Product not found");

  const [related, rating] = await Promise.all([
    prisma.product.findMany({
    where: { isActive: true, websiteStatus: "LIVE", categoryId: p.categoryId, id: { not: p.id } },
    orderBy: { createdAt: "desc" },
    take: 8,
    select: listSelect,
    }),
    ratingSummary(p.id),
  ]);

  const { categoryId: _categoryId, variants, ...rest } = p;
  return {
    ...rest,
    discountPercent: discountPercent(p.mrp, p.price),
    ...rating,
    // Exact stock counts stay internal; the shop only needs availability.
    variants: variants.map(({ stock, ...v }) => ({
      ...v,
      inStock: stock > 0,
      lowStock: stock > 0 && stock <= LOW_STOCK,
      discountPercent: discountPercent(v.mrp, v.price),
    })),
    related: await toListItems(related),
  };
}
