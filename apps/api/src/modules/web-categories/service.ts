import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { firstFreeSlug, slugify } from "../admin-products/service.js";

/**
 * The website's category tree (WebCategory): 4 main categories seeded by migration 20261205150000, renamable but
 * never created or deleted here, each with one level of subcategories. Store categories (Category) map onto it.
 */
type Tx = Prisma.TransactionClient;

async function uniqueSlug(tx: Tx, name: string) {
  const base = slugify(name);
  const rows = await tx.webCategory.findMany({ where: { slug: { startsWith: base } }, select: { slug: true } });
  return firstFreeSlug(base, rows.map((r) => r.slug));
}

/** Online products with no website category of their own and none through their store category. */
const unplacedWhere = {
  isActive: true,
  websiteStatus: "LIVE",
  websiteCategoryId: null,
  category: { webCategoryId: null },
} satisfies Prisma.ProductWhereInput;

export async function webTree() {
  return prisma.webCategory.findMany({
    where: { parentId: null },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
      slug: true,
      children: { orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true, name: true, slug: true, _count: { select: { products: true } } } },
    },
  });
}

/** Every store category with its link, for the mapping table. */
export async function storeMapping() {
  return prisma.category.findMany({
    orderBy: [{ parentId: { sort: "asc", nulls: "first" } }, { sortOrder: "asc" }, { name: "asc" }],
    select: { id: true, name: true, webCategoryId: true, parent: { select: { name: true } } },
  });
}

export async function unplacedProducts() {
  const [count, products] = await prisma.$transaction([
    prisma.product.count({ where: unplacedWhere }),
    prisma.product.findMany({
      where: unplacedWhere,
      orderBy: { name: "asc" },
      take: 100,
      select: { id: true, name: true, slug: true, category: { select: { id: true, name: true } } },
    }),
  ]);
  return { count, products };
}

async function findMain(tx: Tx, parentId: number) {
  const parent = await tx.webCategory.findUnique({ where: { id: parentId }, select: { parentId: true } });
  if (!parent || parent.parentId !== null) throw new HttpError(400, "Pick one of the main categories");
}

export async function createSub(tx: Tx, name: string, parentId: number) {
  await findMain(tx, parentId);
  const clash = await tx.webCategory.findFirst({ where: { parentId, name: { equals: name, mode: "insensitive" } }, select: { id: true } });
  if (clash) throw new HttpError(409, "This main category already has a subcategory with that name");
  const last = await tx.webCategory.aggregate({ where: { parentId }, _max: { sortOrder: true } });
  return tx.webCategory.create({
    data: { name, parentId, sortOrder: (last._max.sortOrder ?? 0) + 1, slug: await uniqueSlug(tx, name) },
    select: { id: true, name: true, slug: true, parentId: true },
  });
}

/** Renames keep the slug, so links already shared keep working. */
export async function renameCategory(id: number, name: string) {
  return prisma.$transaction(async (tx) => {
    const c = await tx.webCategory.findUnique({ where: { id }, select: { parentId: true } });
    if (!c) throw new HttpError(404, "Website category not found");
    const clash = await tx.webCategory.findFirst({
      where: { id: { not: id }, parentId: c.parentId, name: { equals: name, mode: "insensitive" } },
      select: { id: true },
    });
    if (clash) throw new HttpError(409, "A category with this name already exists here");
    return tx.webCategory.update({ where: { id }, data: { name }, select: { id: true, name: true, slug: true, parentId: true } });
  });
}

export async function reorderSubs(parentId: number, ids: number[]) {
  await prisma.$transaction(async (tx) => {
    const subs = await tx.webCategory.findMany({ where: { parentId }, select: { id: true } });
    const known = new Set(subs.map((s) => s.id));
    if (new Set(ids).size !== ids.length || ids.length !== known.size || ids.some((i) => !known.has(i))) {
      throw new HttpError(400, "List every subcategory of this main category once");
    }
    for (const [i, id] of ids.entries()) await tx.webCategory.update({ where: { id }, data: { sortOrder: i + 1 } });
  });
}

/** Deleting a subcategory un-files its products and store mappings (FKs set null); main categories stay. */
export async function deleteSub(id: number) {
  const c = await prisma.webCategory.findUnique({ where: { id }, select: { parentId: true } });
  if (!c) throw new HttpError(404, "Website category not found");
  if (c.parentId === null) throw new HttpError(409, "Main categories cannot be deleted");
  await prisma.webCategory.delete({ where: { id } });
}

export async function setMapping(categoryId: number, webCategoryId: number | null) {
  return prisma.$transaction(async (tx) => {
    if (!(await tx.category.findUnique({ where: { id: categoryId }, select: { id: true } }))) throw new HttpError(404, "Store category not found");
    if (webCategoryId !== null && !(await tx.webCategory.findUnique({ where: { id: webCategoryId }, select: { id: true } }))) {
      throw new HttpError(400, "Website category not found");
    }
    return tx.category.update({ where: { id: categoryId }, data: { webCategoryId }, select: { id: true, webCategoryId: true } });
  });
}

/** Website category for a product: an existing one, or a new subcategory under a main. */
export async function resolveWebCategory(tx: Tx, input: { websiteCategoryId?: number; newSubcategory?: { name: string; parentId: number } }) {
  if (input.newSubcategory) return (await createSub(tx, input.newSubcategory.name, input.newSubcategory.parentId)).id;
  const c = await tx.webCategory.findUnique({ where: { id: input.websiteCategoryId! }, select: { id: true } });
  if (!c) throw new HttpError(400, "Website category not found");
  return c.id;
}
