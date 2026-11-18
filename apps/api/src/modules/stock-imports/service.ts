import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";
import { barcodeProblem } from "../../lib/barcode.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import type { ImportMode, ImportRow } from "./schema.js";

type Db = Prisma.TransactionClient | PrismaClient;

/** Size label for rows with no size, as the store's new-product form uses. */
export const DEFAULT_SIZE = "Free size";
/**
 * Child category for rows that give only a parent. The import never creates a top-level category: those are always
 * listed on the website, so new ones would show there at once.
 */
export const OTHERS_CATEGORY = "Others";
export const IMPORT_REF_TYPE = "STOCK_IMPORT";

/** Lowercase, trimmed, inner spaces collapsed: how names, sizes, categories and suppliers are compared. */
export const norm = (s: string | null | undefined) => (s ?? "").trim().replace(/\s+/g, " ").toLowerCase();
const clean = (s: string | null | undefined) => (s ?? "").trim().replace(/\s+/g, " ");

/** Rupees text ("1,299", "₹ 499.50", "Rs. 99") to paise; null when it is not a price. */
export function toPaise(text: string | undefined): number | null {
  const s = (text ?? "").replace(/₹|rs\.?|inr|,|\s/gi, "");
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const paise = Math.round(Number(s) * 100);
  return paise <= 100_000_000 ? paise : null;
}

/** Whole pieces; "12" and "12.0" are fine, "-1", "1.5" and "" are not. */
export function toQty(text: string | undefined): { qty: number | null; error: string | null } {
  const s = (text ?? "").replace(/,|\s/g, "");
  if (!s) return { qty: null, error: "Quantity is missing" };
  if (/^-\d+(\.0+)?$/.test(s)) return { qty: null, error: "Quantity cannot be negative" };
  if (!/^\d+(\.0+)?$/.test(s)) return { qty: null, error: "Quantity must be a whole number" };
  const qty = Number(s.split(".")[0]);
  return qty <= 1_000_000 ? { qty, error: null } : { qty: null, error: "Quantity is too large" };
}

/**
 * A sheet date as YYYY-MM-DD: dd/mm/yyyy, d/m/yy (also with "-" or "."), yyyy-mm-dd, or an Excel serial day number
 * (1900 date system: 44204 = 2021-01-08). Null when it is none of these or not a real day.
 */
export function parseSheetDate(text: string | undefined): string | null {
  const s = (text ?? "").trim();
  let y: number, m: number, d: number;
  let match: RegExpExecArray | null;
  if ((match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  else if ((match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s))) {
    [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
    if (match[3].length === 2) y += 2000;
  } else if (/^\d{4,5}(\.\d+)?$/.test(s)) {
    // Serial 1 = 1900-01-01; Excel counts a 29 Feb 1900 that never was, so from serial 61 on day 0 is 1899-12-30.
    const serial = Math.floor(Number(s));
    if (serial < 61) return null;
    return new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000).toISOString().slice(0, 10);
  } else return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d || y < 1990) return null;
  return date.toISOString().slice(0, 10);
}

/** Parent and child from the parent column and the category column ("Parent > Child" also works in category). */
export function splitCategory(parent: string | undefined, category: string | undefined): { parent: string; child: string } {
  const cat = clean(category);
  const at = cat.search(/>|›/);
  if (at >= 0) return { parent: clean(parent) || clean(cat.slice(0, at)), child: clean(cat.slice(at + 1)) };
  return { parent: clean(parent), child: cat };
}

/** Rows with the same key make one product: name + parent + child category. */
export function groupKey(r: Pick<ImportRow, "name" | "category" | "parent">): string {
  const { parent, child } = splitCategory(r.parent, r.category);
  return `${norm(r.name)}|${norm(parent)}|${norm(child)}`;
}

/** Size label from the size and colour columns; no size and no colour = the default single size. */
export function sizeLabel(size: string | undefined, colour: string | undefined): string {
  const parts = [clean(size), clean(colour)].filter(Boolean);
  return parts.length ? parts.join(" / ") : DEFAULT_SIZE;
}

export type RowKind = "NEW_PRODUCT" | "NEW_SIZE" | "MATCH" | "ERROR";

export type ClassifiedRow = {
  row: number;
  /** Rows with the same group make one product: normalised name + category. */
  group: string;
  name: string;
  /** Category as shown: "Parent › Child" for new products, the sheet text otherwise. */
  category: string;
  parentCategory: string;
  childCategory: string;
  /** Existing category a new product goes into, or null when childCategory is created under parentCategoryId. */
  categoryId: number | null;
  parentCategoryId: number | null;
  label: string;
  mrp: number | null;
  price: number | null;
  qty: number | null;
  barcode: string | null;
  sku: string | null;
  notes: string | null;
  supplier: string | null;
  /** Purchase price (paise) from the sheet; owner/developer only. */
  costPrice: number | null;
  /** The size's saved purchase price. */
  currentCostPrice: number | null;
  /** Whether the import writes costPrice to the size. */
  setCost: boolean;
  /** "In stock since" date (YYYY-MM-DD) from the sheet. */
  stockedSince: string | null;
  setDate: boolean;
  kind: RowKind;
  matchedBy: "barcode" | "sku" | "name" | null;
  productId: number | null;
  productName: string | null;
  variantId: number | null;
  currentSku: string | null;
  currentBarcode: string | null;
  currentQty: number;
  newQty: number;
  delta: number;
  newCategory: boolean;
  newSupplier: boolean;
  errors: string[];
  warnings: string[];
};

type VariantHit = {
  id: number;
  sku: string;
  label: string;
  barcode: string | null;
  mrp: number;
  price: number;
  costPrice: number | null;
  stockedSince: Date | null;
  product: { id: number; name: string; supplier: { name: string } | null };
};
const variantSelect = {
  id: true,
  sku: true,
  label: true,
  barcode: true,
  mrp: true,
  price: true,
  costPrice: true,
  stockedSince: true,
  product: { select: { id: true, name: true, supplier: { select: { name: true } } } },
} as const;

const rupees = (p: number) => `₹${(p / 100).toFixed(2).replace(/\.00$/, "")}`;

/**
 * Checks every row and says what the import would do with it, without writing anything. Matching order: barcode,
 * then SKU, then product name + size. Duplicates are checked across the whole sheet.
 */
export type ClassifyOptions = {
  mode: ImportMode;
  /** Owner/developer: the purchase price column is read. */
  withCost: boolean;
  /** Overwrite saved purchase prices too. */
  updateCost: boolean;
  /** Existing top-level category for new products whose rows name no parent (chosen on the page). */
  defaultParentId?: number | null;
  /** Rows whose size nameSizesBySku filled from the SKU (for the warning). */
  skuSized?: Set<number>;
};

/**
 * Rows with no size or colour that share a product would all be "Free size" and clash. When a product has several
 * such rows, each with its own SKU, each becomes a size named after its SKU; a product's single row stays "Free size".
 * Run on the whole sheet before checking or batching, so the preview and every batch agree.
 */
export function nameSizesBySku(rows: ImportRow[]): { rows: ImportRow[]; skuSized: Set<number> } {
  const noSize = (r: ImportRow) => !clean(r.size) && !clean(r.colour);
  const count = new Map<string, number>();
  for (const r of rows) if (noSize(r)) count.set(groupKey(r), (count.get(groupKey(r)) ?? 0) + 1);
  const skuSized = new Set<number>();
  const out = rows.map((r) => {
    if (!noSize(r) || (count.get(groupKey(r)) ?? 0) < 2 || !clean(r.sku)) return r;
    skuSized.add(r.row);
    return { ...r, size: clean(r.sku).slice(0, 60) };
  });
  return { rows: out, skuSized };
}

export async function classifyRows(db: Db, rows: ImportRow[], locationId: number, opts: ClassifyOptions): Promise<ClassifiedRow[]> {
  const { mode } = opts;
  const parsed = rows.map((r) => parseRow(r));
  for (const p of parsed) if (opts.skuSized?.has(p.row)) p.warnings.push("No size given: this size is named after its SKU");

  const barcodes = [...new Set(parsed.flatMap((r) => (r.barcode ? [r.barcode] : [])))];
  const skus = [...new Set(parsed.flatMap((r) => (r.sku ? [r.sku.toUpperCase()] : [])))];
  const names = [...new Set(parsed.flatMap((r) => (r.name ? [norm(r.name)] : [])))];

  // One query at a time: inside an import batch `db` is a transaction, which runs on a single connection.
  const byBarcodeRows = barcodes.length ? await db.productVariant.findMany({ where: { barcode: { in: barcodes } }, select: variantSelect }) : [];
  const skuIds = skus.length ? await db.$queryRaw<{ id: number }[]>`SELECT id FROM "ProductVariant" WHERE upper(sku) = ANY(${skus}::text[])` : [];
  const nameIds = names.length
    ? await db.$queryRaw<{ id: number }[]>`SELECT id FROM "Product" WHERE lower(regexp_replace(trim(name), '\\s+', ' ', 'g')) = ANY(${names}::text[])`
    : [];
  const categories = await db.category.findMany({ select: { id: true, name: true, parentId: true }, orderBy: { id: "asc" } });
  const suppliers = await db.supplier.findMany({ select: { name: true }, orderBy: { id: "asc" } });
  const bySkuRows = skuIds.length ? await db.productVariant.findMany({ where: { id: { in: skuIds.map((r) => r.id) } }, select: variantSelect }) : [];
  // Products named in the sheet plus those its barcodes and SKUs point at, with all their sizes.
  const productIds = [...new Set([...nameIds.map((r) => r.id), ...byBarcodeRows.map((v) => v.product.id), ...bySkuRows.map((v) => v.product.id)])];
  const products = productIds.length
    ? await db.product.findMany({
        where: { id: { in: productIds } },
        orderBy: { id: "asc" },
        select: {
          id: true,
          name: true,
          supplier: { select: { name: true } },
          category: { select: { name: true } },
          variants: { select: variantSelect, orderBy: [{ sortOrder: "asc" }, { id: "asc" }] },
        },
      })
    : [];

  const nameIdSet = new Set(nameIds.map((r) => r.id));
  const byBarcode = new Map(byBarcodeRows.map((v) => [v.barcode!, v as VariantHit]));
  const bySku = new Map(bySkuRows.map((v) => [v.sku.toUpperCase(), v as VariantHit]));
  // SKUs saved on more than one size when compared without case: matching them would be a guess.
  const ambiguousSku = new Set(bySkuRows.map((v) => v.sku.toUpperCase()).filter((k, i, all) => all.indexOf(k) !== i));
  const tops = categories.filter((c) => c.parentId === null);
  const topName = new Map(tops.map((c) => [c.id, c.name]));
  const defaultParent = opts.defaultParentId ? tops.find((t) => t.id === opts.defaultParentId) : undefined;
  if (opts.defaultParentId && !defaultParent) throw new HttpError(400, "Choose a main category for rows without one");
  type Place = Pick<ClassifiedRow, "category" | "categoryId" | "parentCategoryId" | "childCategory">;
  /** Where a new product goes. Never a new top-level category: the parent must exist; a missing child is made under it. */
  const placeCategory = (parent: string, child: string): Place | { error: string } => {
    const choices = tops.map((t) => t.name).join(", ");
    if (parent) {
      const top = tops.find((t) => norm(t.name) === norm(parent));
      if (!top) return { error: `Parent category "${parent}" does not exist. Use one of: ${choices}` };
      const childName = child || OTHERS_CATEGORY;
      const found = categories.find((c) => c.parentId === top.id && norm(c.name) === norm(childName));
      const name = found?.name ?? childName;
      return { category: `${top.name} › ${name}`, categoryId: found?.id ?? null, parentCategoryId: top.id, childCategory: name };
    }
    const fallback = (): Place => {
      const childName = child || OTHERS_CATEGORY;
      const found = categories.find((c) => c.parentId === defaultParent!.id && norm(c.name) === norm(childName));
      const name = found?.name ?? childName;
      return { category: `${defaultParent!.name} › ${name}`, categoryId: found?.id ?? null, parentCategoryId: defaultParent!.id, childCategory: name };
    };
    if (!child) return defaultParent ? fallback() : { error: `Category is missing. Add a parent category (${choices})` };
    const top = tops.find((t) => norm(t.name) === norm(child));
    if (top) return { category: top.name, categoryId: top.id, parentCategoryId: null, childCategory: top.name };
    const kids = categories.filter((c) => c.parentId !== null && norm(c.name) === norm(child));
    if (kids.length === 1) {
      const k = kids[0];
      return { category: `${topName.get(k.parentId!)} › ${k.name}`, categoryId: k.id, parentCategoryId: k.parentId, childCategory: k.name };
    }
    if (kids.length > 1) return { error: `Category "${child}" is under more than one parent. Add the parent category` };
    if (defaultParent) return fallback();
    return { error: `Category "${child}" does not exist. Add its parent category, e.g. "${tops[0]?.name ?? "Baby Clothing"} > ${child}"` };
  };
  const supplierNames = new Set(suppliers.map((s) => norm(s.name)));

  // Matched sizes' current stock at the location.
  const matchedIds = new Set<number>();
  for (const v of [...byBarcodeRows, ...bySkuRows]) matchedIds.add(v.id);
  for (const p of products) for (const v of p.variants) matchedIds.add(v.id);
  const levels = matchedIds.size
    ? await db.inventoryLevel.findMany({ where: { locationId, variantId: { in: [...matchedIds] } }, select: { variantId: true, quantity: true } })
    : [];
  const levelOf = new Map(levels.map((l) => [l.variantId, l.quantity]));

  const seenBarcode = new Map<string, number>();
  const seenSku = new Map<string, number>();
  const seenSize = new Map<string, number>();
  const firstNewRow = new Map<string, number>();
  const groupSupplier = new Map<string, { name: string; row: number }>();

  const codeHit = (r: ClassifiedRow): { hit: VariantHit; by: "barcode" | "sku" } | null => {
    if (r.barcode && byBarcode.has(r.barcode)) return { hit: byBarcode.get(r.barcode)!, by: "barcode" };
    if (r.sku && bySku.has(r.sku.toUpperCase())) return { hit: bySku.get(r.sku.toUpperCase())!, by: "sku" };
    return null;
  };
  // The product a group's new sizes go to: the first existing product its rows' barcodes or SKUs point at, else one by name.
  const groupProduct = new Map<string, { id: number; name: string; supplier: string | null } | null>();
  for (const r of parsed) {
    const found = codeHit(r);
    if (found && !groupProduct.has(r.group)) {
      groupProduct.set(r.group, { id: found.hit.product.id, name: found.hit.product.name, supplier: found.hit.product.supplier?.name ?? null });
    }
  }

  return parsed.map((r) => {
    const out: ClassifiedRow = {
      ...r,
      kind: "ERROR",
      matchedBy: null,
      productId: null,
      productName: null,
      variantId: null,
      currentSku: null,
      currentBarcode: null,
      currentQty: 0,
      newQty: 0,
      delta: 0,
      newCategory: false,
      newSupplier: false,
    };
    const errors = out.errors;
    const warnings = out.warnings;

    // Duplicates inside the sheet.
    if (r.barcode) {
      const first = seenBarcode.get(r.barcode);
      if (first) errors.push(`Barcode also on row ${first}`);
      else seenBarcode.set(r.barcode, r.row);
    }
    if (r.sku) {
      const first = seenSku.get(r.sku.toUpperCase());
      if (first) errors.push(`SKU also on row ${first}`);
      else seenSku.set(r.sku.toUpperCase(), r.row);
    }

    // Match: barcode, then SKU, then product name + size.
    const found = codeHit(r);
    let hit: VariantHit | null = found?.hit ?? null;
    out.matchedBy = found?.by ?? null;
    if (found?.by === "sku" && r.barcode && found.hit.barcode && found.hit.barcode !== r.barcode) {
      warnings.push(`Sheet barcode not used: this size keeps ${found.hit.barcode}`);
    }
    // The owner's SKU codes are unique: one that belongs to a different size than the row matched is an error.
    const skuOwner = r.sku ? bySku.get(r.sku.toUpperCase()) : undefined;
    if (r.sku && ambiguousSku.has(r.sku.toUpperCase())) errors.push("SKU is saved on more than one size; fix it on the Products page first");
    else if (found?.by === "barcode" && skuOwner && skuOwner.id !== found.hit.id) {
      errors.push(`SKU ${r.sku} belongs to another size ("${skuOwner.product.name} · ${skuOwner.label}")`);
    }
    if (!groupProduct.has(r.group)) {
      const sameName = products.filter((p) => norm(p.name) === norm(r.name) && nameIdSet.has(p.id));
      const p = (r.childCategory && sameName.find((x) => norm(x.category.name) === norm(r.childCategory))) || sameName[0];
      if (sameName.length > 1) warnings.push(`${sameName.length} products are called "${p.name}"; using product ${p.id}`);
      groupProduct.set(r.group, p ? { id: p.id, name: p.name, supplier: p.supplier?.name ?? null } : null);
    }
    const target = groupProduct.get(r.group) ?? null;
    if (!hit && target) {
      const v = products.find((x) => x.id === target.id)?.variants.find((x) => norm(x.label) === norm(r.label));
      if (v) {
        hit = v as VariantHit;
        out.matchedBy = "name";
      }
    }

    if (hit) {
      out.productId = hit.product.id;
      out.productName = hit.product.name;
      out.variantId = hit.id;
      out.currentSku = hit.sku;
      out.currentBarcode = hit.barcode;
      out.label = hit.label;
      if (out.matchedBy !== "name" && norm(hit.product.name) !== norm(r.name)) {
        warnings.push(`Matched by ${out.matchedBy} to "${hit.product.name} · ${hit.label}"`);
      }
      if (r.mrp !== null && r.price !== null && (r.mrp !== hit.mrp || r.price !== hit.price)) {
        warnings.push(`Saved prices kept (MRP ${rupees(hit.mrp)}, price ${rupees(hit.price)}); sheet prices are not applied`);
      }
      out.currentCostPrice = hit.costPrice;
      if (r.costPrice !== null && r.costPrice !== hit.costPrice) {
        if (hit.costPrice === null || opts.updateCost) out.setCost = true;
        else warnings.push(`Saved purchase price ${rupees(hit.costPrice)} kept; tick "Update purchase price" to change it`);
      }
      if (r.stockedSince) {
        const saved = hit.stockedSince?.toISOString().slice(0, 10) ?? null;
        if (!saved) out.setDate = true;
        else if (saved !== r.stockedSince) warnings.push(`Saved "in stock since" date ${saved} kept`);
      }
    } else if (target) {
      out.productId = target.id;
      out.productName = target.name;
    }

    const sizeKey = hit ? `v${hit.id}` : `${out.productId ?? r.group}|${norm(r.label)}`;
    const firstSize = seenSize.get(sizeKey);
    if (firstSize) errors.push(`Same product and size as row ${firstSize}`);
    else seenSize.set(sizeKey, r.row);

    // New sizes need the columns an existing size does not.
    if (!hit && r.barcode && barcodeProblem(r.barcode)) errors.push(`Barcode: ${barcodeProblem(r.barcode)}`);
    if (!hit && r.sku && r.sku.length > 64) errors.push("SKU is longer than 64 characters");
    if (!hit && r.label.length > 60) errors.push("Size is longer than 60 characters");

    // Category: only used for new products.
    if (!target && !hit && r.name) {
      const place = placeCategory(r.parentCategory, r.childCategory);
      if ("error" in place) errors.push(place.error);
      else {
        Object.assign(out, place);
        out.newCategory = place.categoryId === null;
      }
    }
    if (!hit) {
      out.setCost = r.costPrice !== null;
      out.setDate = r.stockedSince !== null;
    }

    // Supplier: a name only. The first one named for a product wins; a product's existing supplier is never replaced.
    if (r.supplier) {
      const first = groupSupplier.get(r.group);
      // Only the product's first supplier is used, so only that one can be created.
      out.newSupplier = !supplierNames.has(norm(r.supplier)) && (!first || norm(first.name) === norm(r.supplier));
      if (!first) groupSupplier.set(r.group, { name: r.supplier, row: r.row });
      else if (norm(first.name) !== norm(r.supplier)) warnings.push(`Supplier differs from row ${first.row}; the product keeps "${first.name}"`);
      const owner = hit ? hit.product.supplier?.name : target?.supplier;
      if (owner && norm(owner) !== norm(r.supplier)) warnings.push(`Product already has supplier "${owner}"; not changed`);
    }

    if (errors.length === 0) {
      out.kind = hit ? "MATCH" : target ? "NEW_SIZE" : "NEW_PRODUCT";
      out.currentQty = hit ? (levelOf.get(hit.id) ?? 0) : 0;
      const qty = out.qty ?? 0;
      out.newQty = hit && mode === "ADD" ? out.currentQty + qty : qty;
      out.delta = out.newQty - out.currentQty;
      // Later rows of the same new product are its other sizes.
      if (out.kind === "NEW_PRODUCT") {
        if (firstNewRow.has(r.group)) out.kind = "NEW_SIZE";
        else firstNewRow.set(r.group, r.row);
      }
    }
    return out;
  });

  function parseRow(r: ImportRow): ClassifiedRow {
    const errors: string[] = [];
    const warnings: string[] = [];
    const name = clean(r.name);
    const { parent, child } = splitCategory(r.parent, r.category);
    const category = clean(r.category);
    if (!name) errors.push("Name is missing");
    else if (name.length < 2) errors.push("Name is too short");
    else if (name.length > 160) errors.push("Name is longer than 160 characters");
    if (child.length > 80 || parent.length > 80) errors.push("Category is longer than 80 characters");
    const costText = opts.withCost ? clean(r.cost) : "";
    const costPrice = costText ? toPaise(costText) : null;
    if (costText && costPrice === null) errors.push("Purchase price is not a valid price");
    const dateText = clean(r.date);
    const stockedSince = dateText ? parseSheetDate(dateText) : null;
    const todayIst = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
    if (dateText && !stockedSince) errors.push("Date is not a valid date (use dd/mm/yyyy)");
    else if (stockedSince && stockedSince > todayIst) errors.push("Date is in the future");
    // A sheet with only a selling price (no MRP column or cell) uses it as the MRP too.
    const mrpText = clean(r.mrp) || clean(r.price);
    const mrp = toPaise(mrpText);
    if (!mrpText) errors.push("MRP is missing");
    else if (mrp === null) errors.push(clean(r.mrp) ? "MRP is not a valid price" : "Selling price is not a valid price");
    const priceText = clean(r.price);
    let price = priceText ? toPaise(priceText) : mrp;
    if (priceText && price === null) errors.push("Selling price is not a valid price");
    if (mrp !== null && price !== null && price > mrp) {
      errors.push("Selling price is above MRP");
      price = null;
    }
    const { qty, error } = toQty(r.qty);
    if (error) errors.push(error);
    const supplier = clean(r.supplier) || null;
    if (supplier && supplier.length > 120) errors.push("Supplier is longer than 120 characters");
    return {
      row: r.row,
      group: groupKey(r),
      name,
      category,
      parentCategory: parent,
      childCategory: child,
      categoryId: null,
      parentCategoryId: null,
      costPrice,
      currentCostPrice: null,
      setCost: false,
      stockedSince,
      setDate: false,
      label: sizeLabel(r.size, r.colour),
      mrp,
      price,
      qty,
      barcode: clean(r.barcode) || null,
      sku: clean(r.sku) || null,
      notes: clean(r.notes).slice(0, 200) || null,
      supplier,
      errors,
      warnings,
    } as ClassifiedRow;
  }
}

export type PreviewSummary = {
  rows: number;
  newProducts: number;
  newSizes: number;
  matched: number;
  pieces: number;
  errorRows: number;
  warningRows: number;
  newCategories: string[];
  newSuppliers: string[];
};

export function summarise(rows: ClassifiedRow[]): PreviewSummary {
  const ok = rows.filter((r) => r.kind !== "ERROR");
  const unique = (list: string[]) => {
    const first = new Map<string, string>();
    for (const s of list) if (!first.has(norm(s))) first.set(norm(s), s);
    return [...first.values()];
  };
  return {
    rows: rows.length,
    newProducts: ok.filter((r) => r.kind === "NEW_PRODUCT").length,
    newSizes: ok.filter((r) => r.kind === "NEW_PRODUCT" || r.kind === "NEW_SIZE").length,
    matched: ok.filter((r) => r.kind === "MATCH").length,
    pieces: ok.reduce((n, r) => n + (r.qty ?? 0), 0),
    errorRows: rows.length - ok.length,
    warningRows: rows.filter((r) => r.warnings.length > 0).length,
    newCategories: unique(ok.filter((r) => r.newCategory).map((r) => r.category)),
    newSuppliers: unique(ok.filter((r) => r.newSupplier && r.supplier).map((r) => r.supplier!)),
  };
}

export async function importLocation(locationId: number) {
  const location = await prisma.location.findUnique({ where: { id: locationId }, select: { id: true, name: true, code: true, active: true, type: true } });
  if (!location || !location.active || location.type === "ONLINE") throw new HttpError(400, "Choose an active shop or store room");
  return location;
}

export async function previewImport(sheet: ImportRow[], locationId: number, opts: ClassifyOptions) {
  const location = await importLocation(locationId);
  const { rows, skuSized } = nameSizesBySku(sheet);
  const classified = await classifyRows(prisma, rows, locationId, { ...opts, skuSized });
  return { location, mode: opts.mode, summary: summarise(classified), rows: classified };
}
