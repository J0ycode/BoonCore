import { Prisma } from "../../generated/prisma/client.js";
import { autoSku } from "../../lib/autoSku.js";
import { nextBarcode } from "../../lib/barcode.js";
import { removeImageFiles, sniffImage, storeImage, type ProcessedImage } from "../../lib/images.js";
import { prisma } from "../../lib/prisma.js";
import { syncProductWebsiteStock } from "../../lib/stock.js";
import { HttpError } from "../../middleware/error.js";
import { resolveWebCategory } from "../web-categories/service.js";
import type { ProductInput, WebsiteContentInput } from "./schema.js";

export { sniffImage };

type Tx = Prisma.TransactionClient;

export const MAX_IMAGES = 10;

/** A size counts as low on the website at this pooled quantity or below. */
export const WEBSITE_LOW_STOCK = 3;

export function slugify(text: string): string {
  const slug = text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/, "");
  return slug || "item";
}

/** Returns base, or base-2, base-3, ... whichever is free. `taken` lists the slugs already in use with this prefix. */
export function firstFreeSlug(base: string, taken: string[]): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) if (!used.has(`${base}-${n}`)) return `${base}-${n}`;
}

export async function uniqueProductSlug(tx: Tx, name: string, exceptId?: number) {
  const base = slugify(name);
  const rows = await tx.product.findMany({
    where: { slug: { startsWith: base }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { slug: true },
  });
  return firstFreeSlug(base, rows.map((r) => r.slug));
}

export async function uniqueCategorySlug(tx: Tx, name: string) {
  const base = slugify(name);
  const rows = await tx.category.findMany({ where: { slug: { startsWith: base } }, select: { slug: true } });
  return firstFreeSlug(base, rows.map((r) => r.slug));
}

/** Product.price/mrp follow the cheapest active variant (the cheapest of all when none is active). */
function headlinePrice(variants: ProductInput["variants"]) {
  const pool = variants.some((v) => v.isActive) ? variants.filter((v) => v.isActive) : variants;
  const cheapest = pool.reduce((a, b) => (b.price < a.price ? b : a));
  return { price: cheapest.price, mrp: cheapest.mrp };
}

async function resolveCategory(tx: Tx, input: Pick<ProductInput, "categoryId" | "newSubcategory">): Promise<number> {
  if (input.newSubcategory) {
    const { name, parentId } = input.newSubcategory;
    const parent = await tx.category.findUnique({ where: { id: parentId }, select: { parentId: true } });
    if (!parent || parent.parentId !== null) throw new HttpError(400, "Parent must be a top-level category");
    const created = await tx.category.create({ data: { name, parentId, slug: await uniqueCategorySlug(tx, name) } });
    return created.id;
  }
  const category = await tx.category.findUnique({ where: { id: input.categoryId! }, select: { id: true } });
  if (!category) throw new HttpError(400, "Category not found");
  return category.id;
}

async function checkCollections(tx: Tx, ids: number[]) {
  const unique = [...new Set(ids)];
  const count = await tx.collection.count({ where: { id: { in: unique } } });
  if (count !== unique.length) throw new HttpError(400, "Collection not found");
  return unique.map((id) => ({ id }));
}

function variantData(v: ProductInput["variants"][number]) {
  return {
    // An empty SKU never clears a stored one; new sizes get a generated SKU from the caller.
    ...(v.sku ? { sku: v.sku } : {}),
    label: v.label,
    ageBand: v.ageBand ?? null,
    mrp: v.mrp,
    price: v.price,
    // An empty barcode never clears one already stored: sizes keep their generated or supplier code.
    ...(v.barcode ? { barcode: v.barcode } : {}),
    ...(v.costPrice !== undefined ? { costPrice: v.costPrice } : {}),
    isActive: v.isActive,
    sortOrder: v.sortOrder,
  };
}

/** Upper-cased SKUs typed for sizes in this save, so a generated SKU never takes one of them. */
function typedSkus(variants: ProductInput["variants"]) {
  return new Set(variants.flatMap((v) => (v.sku ? [v.sku.toUpperCase()] : [])));
}

/** A generated SKU for a new size of an existing product, based on that product's id and the month it was added. */
async function autoSkuFor(tx: Tx, productId: number, reserved?: Set<string>) {
  const product = await tx.product.findUnique({ where: { id: productId }, select: { createdAt: true } });
  if (!product) throw new HttpError(404, "Product not found");
  return autoSku(tx, productId, product.createdAt, reserved);
}

/** Unique-constraint violations (SKU, barcode) become a readable 409 instead of a 500. */
export async function withConflicts<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      const target = String((err.meta as { target?: unknown } | undefined)?.target ?? "");
      if (target.includes("barcode")) throw new HttpError(409, "A variant with this barcode already exists");
      if (target.includes("sku")) throw new HttpError(409, "A variant with this SKU already exists");
      throw new HttpError(409, "This value is already in use");
    }
    throw err;
  }
}

const detailInclude = {
  category: { select: { id: true, name: true, parentId: true } },
  websiteCategory: { select: { id: true, name: true, parentId: true } },
  supplier: { select: { id: true, name: true } },
  collections: { select: { id: true, name: true }, orderBy: { sortOrder: "asc" } },
  images: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }] },
  variants: {
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    include: {
      // Physical locations only; the website sells their pooled stock (ProductVariant.stock).
      inventory: {
        where: { location: { type: { not: "ONLINE" } } },
        select: { quantity: true, lowStockThreshold: true, location: { select: { id: true, name: true, code: true, active: true } } },
        orderBy: { locationId: "asc" },
      },
    },
  },
} satisfies Prisma.ProductInclude;

export async function getProduct(id: number) {
  const product = await prisma.product.findUnique({ where: { id }, include: detailInclude });
  if (!product) throw new HttpError(404, "Product not found");
  return product;
}

const nextDay = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/**
 * "Date added" filter. A size's "in stock since" date (from the stock sheet) wins; a product with no such date on any
 * size falls back to the day it was created. Days are India days: created-at is an instant, stockedSince a plain date.
 */
function addedBetween(from?: string, to?: string): Prisma.ProductWhereInput {
  const stocked: Prisma.DateTimeFilter = {};
  const created: Prisma.DateTimeFilter = {};
  if (from) {
    stocked.gte = new Date(`${from}T00:00:00Z`);
    created.gte = new Date(`${from}T00:00:00+05:30`);
  }
  if (to) {
    stocked.lte = new Date(`${to}T00:00:00Z`);
    created.lt = new Date(`${nextDay(to)}T00:00:00+05:30`);
  }
  return {
    OR: [
      { variants: { some: { stockedSince: stocked } } },
      { variants: { none: { stockedSince: { not: null } } }, createdAt: created },
    ],
  };
}

export async function listProducts(query: {
  q?: string;
  page: number;
  pageSize: number;
  categoryId?: number;
  active?: boolean;
  lowStock?: boolean;
  websiteStatus?: "NOT_LISTED" | "DRAFT" | "LIVE";
  supplierId?: number;
  addedFrom?: string;
  addedTo?: string;
}) {
  const where: Prisma.ProductWhereInput = {};
  if (query.websiteStatus) where.websiteStatus = query.websiteStatus;
  if (query.q) {
    where.OR = [
      { name: { contains: query.q, mode: "insensitive" } },
      { variants: { some: { sku: { contains: query.q, mode: "insensitive" } } } },
      { variants: { some: { barcode: query.q } } },
    ];
  }
  if (query.categoryId) where.category = { OR: [{ id: query.categoryId }, { parentId: query.categoryId }] };
  if (query.active !== undefined) where.isActive = query.active;
  if (query.supplierId) where.supplierId = query.supplierId;
  if (query.addedFrom || query.addedTo) where.AND = [addedBetween(query.addedFrom, query.addedTo)];
  // Website stock is the pooled number cached on ProductVariant.stock.
  if (query.lowStock) where.variants = { some: { isActive: true, stock: { lte: WEBSITE_LOW_STOCK } } };

  const [total, products] = await Promise.all([
    prisma.product.count({ where }),
    prisma.product.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: {
        category: { select: { id: true, name: true } },
        supplier: { select: { id: true, name: true } },
        images: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }], take: 1, select: { url: true, alt: true, variants: true } },
        variants: {
          select: { id: true, stock: true, isActive: true, costPrice: true },
        },
      },
    }),
  ]);

  const items = products.map(({ variants, images, ...p }) => ({
    id: p.id,
    name: p.name,
    slug: p.slug,
    isActive: p.isActive,
    websiteStatus: p.websiteStatus,
    websiteCategoryId: p.websiteCategoryId,
    websiteReserve: p.websiteReserve,
    price: p.price,
    mrp: p.mrp,
    category: p.category,
    supplier: p.supplier,
    thumbnail: images[0] ?? null,
    variantCount: variants.length,
    /** Lowest purchase price over the sizes; owner/developer only (stripped from other roles' responses). */
    costPrice: variants.reduce<number | null>((min, v) => (v.costPrice !== null && (min === null || v.costPrice < min) ? v.costPrice : min), null),
    // ProductVariant.stock is the pooled website quantity.
    totalStock: variants.reduce((sum, v) => sum + v.stock, 0),
    webLowStock: variants.some((v) => v.isActive && v.stock <= WEBSITE_LOW_STOCK),
    updatedAt: p.updatedAt,
  }));
  return { items, total, page: query.page, pageSize: query.pageSize };
}

/** Creates the product inside the caller's transaction (also used by Add product, which receives stock at once). Returns its id. */
export async function createProductTx(tx: Tx, input: ProductInput): Promise<number> {
  const categoryId = await resolveCategory(tx, input);
  const collections = await checkCollections(tx, input.collectionIds ?? []);
  const product = await tx.product.create({
    data: {
      name: input.name,
      slug: await uniqueProductSlug(tx, input.name),
      description: input.description ?? "",
      gender: input.gender,
      isActive: input.isActive,
      ...(input.websiteReserve !== undefined ? { websiteReserve: input.websiteReserve } : {}),
      categoryId,
      ...headlinePrice(input.variants),
      collections: { connect: collections },
    },
    select: { id: true, createdAt: true },
  });
  // Sizes are created one by one, in input order, so generated SKUs get "-2", "-3"... in that order.
  const reserved = typedSkus(input.variants);
  for (const v of input.variants) {
    const sku = v.sku || (await autoSku(tx, product.id, product.createdAt, reserved));
    await tx.productVariant.create({ data: { ...variantData(v), sku, barcode: v.barcode || (await nextBarcode(tx)), stock: 0, productId: product.id } });
  }
  return product.id;
}

/** Adds one size to an existing product inside the caller's transaction. Empty barcode = the next in-store EAN-13. */
export async function createVariantTx(tx: Tx, productId: number, v: ProductInput["variants"][number]) {
  const sku = v.sku || (await autoSkuFor(tx, productId));
  return tx.productVariant.create({
    data: { ...variantData(v), sku, barcode: v.barcode || (await nextBarcode(tx)), stock: 0, productId },
    select: { id: true },
  });
}

export async function createProduct(input: ProductInput) {
  const id = await withConflicts(() => prisma.$transaction((tx) => createProductTx(tx, input)));
  return getProduct(id);
}

export async function updateProduct(id: number, input: ProductInput) {
  await withConflicts(() =>
    prisma.$transaction(async (tx) => {
      const existing = await tx.product.findUnique({
        where: { id },
        select: { name: true, variants: { select: { id: true } } },
      });
      if (!existing) throw new HttpError(404, "Product not found");

      const ownIds = new Set(existing.variants.map((v) => v.id));
      for (const v of input.variants) {
        if (v.id !== undefined && !ownIds.has(v.id)) throw new HttpError(400, "Variant does not belong to this product");
      }

      const categoryId = await resolveCategory(tx, input);
      const collections = input.collectionIds && (await checkCollections(tx, input.collectionIds));

      const keep = new Set(input.variants.flatMap((v) => (v.id === undefined ? [] : [v.id])));
      const removed = [...ownIds].filter((vid) => !keep.has(vid));
      if (removed.length) {
        // Variants with stock history, orders or transfers are kept for the ledger and only deactivated.
        const referenced = await tx.productVariant.findMany({
          where: {
            id: { in: removed },
            OR: [{ movements: { some: {} } }, { orderItems: { some: {} } }, { transferItems: { some: {} } }],
          },
          select: { id: true },
        });
        const keepIds = referenced.map((r) => r.id);
        await tx.productVariant.updateMany({ where: { id: { in: keepIds } }, data: { isActive: false } });
        await tx.productVariant.deleteMany({ where: { id: { in: removed.filter((r) => !keepIds.includes(r)) } } });
      }

      const reserved = typedSkus(input.variants);
      for (const v of input.variants) {
        if (v.id === undefined)
          await tx.productVariant.create({ data: { ...variantData(v), sku: v.sku || (await autoSkuFor(tx, id, reserved)), barcode: v.barcode || (await nextBarcode(tx)), stock: 0, productId: id } });
        else await tx.productVariant.update({ where: { id: v.id }, data: variantData(v) });
      }

      await tx.product.update({
        where: { id },
        data: {
          name: input.name,
          ...(input.name !== existing.name ? { slug: await uniqueProductSlug(tx, input.name, id) } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          gender: input.gender,
          isActive: input.isActive,
          ...(input.websiteReserve !== undefined ? { websiteReserve: input.websiteReserve } : {}),
          categoryId,
          ...headlinePrice(input.variants),
          ...(collections ? { collections: { set: collections } } : {}),
        },
      });
      // The reserve or the sizes may have changed, so refresh the pooled website quantity.
      await syncProductWebsiteStock(tx, id);
    }),
  );
  return getProduct(id);
}

/** Website admin edit: description, category, collections and listing status. Sizes and prices stay with the store system. */
export async function updateWebsiteContent(id: number, input: WebsiteContentInput) {
  await prisma.$transaction(async (tx) => {
    const existing = await tx.product.findUnique({ where: { id }, select: { isActive: true } });
    if (!existing) throw new HttpError(404, "Product not found");
    if (input.websiteStatus === "LIVE" && !existing.isActive) throw new HttpError(409, "Restore the product before publishing it");
    const websiteCategoryId = await resolveWebCategory(tx, input);
    const collections = await checkCollections(tx, input.collectionIds);
    await tx.product.update({
      where: { id },
      data: { description: input.description, websiteCategoryId, websiteStatus: input.websiteStatus, collections: { set: collections } },
    });
  });
  return getProduct(id);
}

/** Publish, unpublish or unlist a product on the website. */
export async function setWebsiteStatus(id: number, websiteStatus: "NOT_LISTED" | "DRAFT" | "LIVE", websiteCategoryId?: number) {
  await prisma.$transaction(async (tx) => {
    const existing = await tx.product.findUnique({ where: { id }, select: { isActive: true, websiteCategoryId: true } });
    if (!existing) throw new HttpError(404, "Product not found");
    if (websiteStatus === "LIVE" && !existing.isActive) throw new HttpError(409, "Restore the product before publishing it");
    const categoryId = websiteCategoryId !== undefined ? await resolveWebCategory(tx, { websiteCategoryId }) : existing.websiteCategoryId;
    if (websiteStatus === "LIVE" && categoryId === null) throw new HttpError(400, "Pick the website category before publishing");
    await tx.product.update({ where: { id }, data: { websiteStatus, websiteCategoryId: categoryId } });
  });
  return getProduct(id);
}

export async function categoryTree() {
  const roots = await prisma.category.findMany({
    where: { parentId: null },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      slug: true,
      children: { orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true, name: true, slug: true } },
    },
  });
  return roots;
}

/** A top-level category with just a name. Names are unique regardless of case, so a duplicate is a 409. */
export async function createCategory(name: string) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.category.findFirst({ where: { name: { equals: name, mode: "insensitive" } }, select: { id: true } });
    if (existing) throw new HttpError(409, "A category with this name already exists");
    return tx.category.create({ data: { name, slug: await uniqueCategorySlug(tx, name) }, select: { id: true, name: true, slug: true } });
  });
}

export function listCollections() {
  return prisma.collection.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true, name: true } });
}

export async function addImages(productId: number, files: { buffer: Buffer }[], alt: string) {
  if (files.length === 0) throw new HttpError(400, "Choose an image to upload");
  const exts = files.map((f) => sniffImage(f.buffer));
  if (exts.some((e) => e === null)) throw new HttpError(400, "Only JPEG, PNG or WebP images are allowed");

  const product = await prisma.product.findUnique({
    where: { id: productId },
    select: { name: true, _count: { select: { images: true } } },
  });
  if (!product) throw new HttpError(404, "Product not found");
  if (product._count.images + files.length > MAX_IMAGES) throw new HttpError(400, `A product can have at most ${MAX_IMAGES} images`);

  const stored: ProcessedImage[] = [];
  try {
    for (const f of files) stored.push(await storeImage(f.buffer));
    await prisma.$transaction(async (tx) => {
      const last = await tx.productImage.aggregate({ where: { productId }, _max: { sortOrder: true } });
      const start = (last._max.sortOrder ?? -1) + 1;
      await tx.productImage.createMany({
        data: stored.map((img, i) => ({
          productId,
          storageKey: img.storageKey,
          url: img.url,
          width: img.width,
          height: img.height,
          variants: img.variants,
          alt: alt || product.name,
          sortOrder: start + i,
        })),
      });
    });
  } catch (err) {
    await Promise.all(stored.map((img) => removeImageFiles(img.storageKey)));
    throw err;
  }
  return getProduct(productId);
}

export async function reorderImages(productId: number, imageIds: number[]) {
  const images = await prisma.productImage.findMany({ where: { productId }, select: { id: true } });
  const own = new Set(images.map((i) => i.id));
  if (imageIds.length !== own.size || new Set(imageIds).size !== own.size || imageIds.some((i) => !own.has(i))) {
    throw new HttpError(400, "Send every image of this product exactly once");
  }
  await prisma.$transaction(
    imageIds.map((id, sortOrder) => prisma.productImage.update({ where: { id }, data: { sortOrder } })),
  );
  return getProduct(productId);
}

export async function deleteImage(productId: number, imageId: number) {
  const image = await prisma.productImage.findFirst({ where: { id: imageId, productId } });
  if (!image) throw new HttpError(404, "Image not found");
  await prisma.productImage.delete({ where: { id: imageId } });
  if (image.storageKey) await removeImageFiles(image.storageKey);
  return getProduct(productId);
}
