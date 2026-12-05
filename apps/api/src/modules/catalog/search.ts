import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";

/** Escapes LIKE wildcards so user input only ever matches literally. */
const likeEscape = (s: string) => s.replace(/[\\%_]/g, "\\$&");

type Hit = { id: number; score: number };

/**
 * Active product ids matching a search, best first. Every branch is served by a trigram GIN index
 * (migration 20261114160000_search) or the barcode unique index, so no branch scans a whole table.
 * Score: exact SKU/barcode 100, exact name 70, name prefix 60, word prefix 40, name infix 30,
 * SKU infix 25, category name 10, description 1 (listing only), plus up to 10 for trigram similarity.
 */
export async function searchProductIds(q: string, opts: { description: boolean; limit: number }): Promise<Hit[]> {
  const term = q.trim();
  const esc = likeEscape(term);
  const infix = `%${esc}%`;
  const description = opts.description
    ? Prisma.sql`UNION ALL SELECT id, 1 FROM "Product" WHERE description ILIKE ${infix}`
    : Prisma.empty;
  const rows = await prisma.$queryRaw<{ id: number; score: number }[]>`
    SELECT h.id, max(h.score)::float8 AS score
    FROM (
      SELECT id,
        CASE
          WHEN name ILIKE ${esc} THEN 70
          WHEN name ILIKE ${`${esc}%`} THEN 60
          WHEN name ILIKE ${`% ${esc}%`} THEN 40
          WHEN name ILIKE ${infix} THEN 30
          ELSE 0
        END + word_similarity(${term}, name) * 10 AS score
      FROM "Product"
      WHERE name ILIKE ${infix} OR ${term} <% name
      UNION ALL
      SELECT "productId", CASE WHEN lower(sku) = lower(${term}) OR barcode = ${term} THEN 100 ELSE 25 END
      FROM "ProductVariant"
      WHERE "isActive" AND (sku ILIKE ${infix} OR barcode = ${term})
      UNION ALL
      SELECT p.id, 10 FROM "Product" p JOIN "Category" sc ON sc.id = p."categoryId"
        JOIN "WebCategory" c ON c.id = COALESCE(p."websiteCategoryId", sc."webCategoryId") WHERE c.name ILIKE ${infix}
      ${description}
    ) h
    JOIN "Product" p ON p.id = h.id
    WHERE p."isActive" AND p."websiteStatus" = 'LIVE'
    GROUP BY h.id
    ORDER BY score DESC, h.id
    LIMIT ${opts.limit}`;
  return rows.map((r) => ({ id: Number(r.id), score: Number(r.score) }));
}

/** Typeahead: up to 8 products and 4 categories that have something to sell. */
export async function suggest(q: string) {
  const term = q.trim();
  const esc = likeEscape(term);
  const [hits, categories] = await Promise.all([
    searchProductIds(term, { description: false, limit: 8 }),
    prisma.$queryRaw<{ name: string; slug: string }[]>`
      SELECT c.name, c.slug
      FROM "WebCategory" c
      WHERE (c.name ILIKE ${`%${esc}%`} OR ${term} <% c.name)
        AND EXISTS (
          SELECT 1 FROM "Product" p JOIN "Category" sc ON sc.id = p."categoryId"
          JOIN "WebCategory" pc ON pc.id = COALESCE(p."websiteCategoryId", sc."webCategoryId")
          WHERE p."isActive" AND p."websiteStatus" = 'LIVE' AND (pc.id = c.id OR pc."parentId" = c.id)
        )
      ORDER BY (c.name ILIKE ${`${esc}%`}) DESC, word_similarity(${term}, c.name) DESC, c."sortOrder", c.id
      LIMIT 4`,
  ]);
  const rows = await prisma.product.findMany({
    where: { id: { in: hits.map((h) => h.id) } },
    select: {
      id: true,
      name: true,
      slug: true,
      price: true,
      mrp: true,
      images: { orderBy: { sortOrder: "asc" }, take: 1, select: { url: true, alt: true, width: true, height: true, variants: true } },
    },
  });
  const byId = new Map(rows.map(({ images, ...p }) => [p.id, { ...p, image: images[0] ?? null }]));
  return {
    products: hits.flatMap((h) => byId.get(h.id) ?? []),
    categories,
  };
}
