import { prisma } from "../../lib/prisma.js";
import { itemKey } from "./template.js";

export type SupplierSuggestion = { id: number; name: string; gstin: string | null; score: number; via: "gstin" | "name" };

/** Above this trigram similarity a dealer name is taken as the same dealer without asking. */
export const SUPPLIER_AUTO_SCORE = 0.6;
/** Above this a product name match is pre-selected on the line (still shown for review). */
export const ITEM_AUTO_SCORE = 0.55;

/** Dealer for a bill: exact GSTIN first, then the closest names by pg_trgm similarity. */
export async function matchSupplier(gstin: string | null, name: string | null): Promise<SupplierSuggestion[]> {
  if (gstin) {
    const exact = await prisma.supplier.findUnique({ where: { gstin }, select: { id: true, name: true, gstin: true } });
    if (exact) return [{ ...exact, score: 1, via: "gstin" }];
  }
  if (!name || name.trim().length < 3) return [];
  const rows = await prisma.$queryRaw<{ id: number; name: string; gstin: string | null; score: number }[]>`
    SELECT "id", "name", "gstin", similarity("name", ${name})::float AS score
    FROM "Supplier"
    WHERE "name" % ${name}
    ORDER BY score DESC, "id" ASC
    LIMIT 5`;
  // A dealer with a different GSTIN on file is a different business, however similar the name.
  return rows.filter((r) => !(gstin && r.gstin && r.gstin !== gstin)).map((r) => ({ ...r, via: "name" as const }));
}

export type ItemSuggestion = {
  variantId: number;
  productId: number;
  name: string;
  label: string;
  sku: string;
  mrp: number;
  price: number;
  score: number;
  via: "code" | "supplier" | "name";
};

type VariantRow = { variantId: number; productId: number; name: string; label: string; sku: string; mrp: number; price: number };

const variantRows = (ids: number[]) =>
  ids.length
    ? prisma.productVariant
        .findMany({
          where: { id: { in: ids } },
          select: { id: true, productId: true, label: true, sku: true, mrp: true, price: true, product: { select: { name: true } } },
        })
        .then((vs) =>
          vs.map<VariantRow>((v) => ({ variantId: v.id, productId: v.productId, name: v.product.name, label: v.label, sku: v.sku, mrp: v.mrp, price: v.price })),
        )
    : Promise.resolve<VariantRow[]>([]);

/**
 * Top matches for one bill line: a SKU or barcode printed on the line, then this dealer's learnt mapping, then
 * product + size names by pg_trgm similarity. Best first, at most five, one entry per variant.
 */
export async function matchItem(description: string, supplierId: number | null): Promise<ItemSuggestion[]> {
  const out: ItemSuggestion[] = [];
  const seen = new Set<number>();
  const add = (rows: VariantRow[], score: number | ((r: VariantRow) => number), via: ItemSuggestion["via"]) => {
    for (const r of rows) {
      if (seen.has(r.variantId)) continue;
      seen.add(r.variantId);
      out.push({ ...r, score: typeof score === "number" ? score : score(r), via });
    }
  };

  const tokens = [...new Set(description.toUpperCase().split(/[\s,()]+/).filter((t) => t.length >= 4 && /\d/.test(t)))];
  if (tokens.length) {
    const byCode = await prisma.$queryRaw<{ id: number }[]>`
      SELECT "id" FROM "ProductVariant" WHERE upper("sku") = ANY(${tokens}) OR "barcode" = ANY(${tokens}) LIMIT 5`;
    add(await variantRows(byCode.map((r) => r.id)), 1, "code");
  }

  if (supplierId) {
    const mapped = await prisma.supplierItemMap.findUnique({
      where: { supplierId_key: { supplierId, key: itemKey(description) } },
      select: { variantId: true },
    });
    if (mapped) add(await variantRows([mapped.variantId]), 0.99, "supplier");
  }

  const text = description.trim();
  if (text.length >= 3 && out.length < 5) {
    const byName = await prisma.$queryRaw<{ id: number; score: number }[]>`
      SELECT v."id", GREATEST(similarity(p."name" || ' ' || v."label", ${text}), similarity(p."name", ${text}))::float AS score
      FROM "ProductVariant" v JOIN "Product" p ON p."id" = v."productId"
      WHERE p."name" % ${text} OR (p."name" || ' ' || v."label") % ${text}
      ORDER BY score DESC, v."id" ASC
      LIMIT 8`;
    const scores = new Map(byName.map((r) => [r.id, r.score]));
    const rows = (await variantRows(byName.map((r) => r.id))).sort((a, b) => (scores.get(b.variantId) ?? 0) - (scores.get(a.variantId) ?? 0));
    add(rows, (r) => Math.round((scores.get(r.variantId) ?? 0) * 100) / 100, "name");
  }
  return out.slice(0, 5);
}

/** The suggestion to pre-select: a code or dealer-mapping match, or a strong name match. */
export const autoPick = (s: ItemSuggestion[]) => (s[0] && (s[0].via !== "name" || s[0].score >= ITEM_AUTO_SCORE) ? s[0] : null);
