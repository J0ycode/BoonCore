import type { Response } from "express";
import type { Prisma } from "../../generated/prisma/client.js";
import { istDateStart } from "../../lib/istTime.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { filesOf, readBillFile, removeBillFiles, storeBillThumbnail } from "./files.js";
import type { BillFilters, PaymentInput } from "./schema.js";
import { ZipWriter } from "./zip.js";

const READ_STATES = { reading: ["PENDING", "RUNNING"], done: ["DONE"], failed: ["FAILED"] } as const;
const ci = (q: string) => ({ contains: q, mode: "insensitive" as const });
const nextDay = (ymd: string) => new Date(istDateStart(ymd).getTime() + 86_400_000);
const istMonthStart = (year: number, month: number) => istDateStart(`${year}-${String(month).padStart(2, "0")}-01`);
const utcDate = (ymd: string) => new Date(`${ymd}T00:00:00Z`);

/** Turns the archive filters into one Prisma filter. Text matches are ILIKE, served by the pg_trgm GIN indexes. */
export function billWhere(f: BillFilters): Prisma.PurchaseBillWhereInput {
  const and: Prisma.PurchaseBillWhereInput[] = [];
  if (f.q) {
    and.push({
      OR: [
        { billNumber: ci(f.q) },
        { notes: ci(f.q) },
        { supplier: { name: ci(f.q) } },
        { supplier: { gstin: { contains: f.q.toUpperCase() } } },
        { items: { some: { description: ci(f.q) } } },
      ],
    });
  }
  if (f.status) and.push({ status: { in: f.status } });
  if (f.read) and.push({ extractStatus: { in: f.read.flatMap((r) => READ_STATES[r]) } });
  if (f.supplier) and.push({ supplierId: { in: f.supplier } });
  if (f.location) and.push({ locationId: { in: f.location } });
  if (f.uploadedBy) and.push({ uploadedById: { in: f.uploadedBy } });
  if (f.verifiedBy) and.push({ verifiedById: { in: f.verifiedBy } });
  if (f.folder) and.push({ folders: { some: { folderId: { in: f.folder } } } });
  if (f.billFrom || f.billTo) {
    and.push({ billDate: { ...(f.billFrom && { gte: utcDate(f.billFrom) }), ...(f.billTo && { lte: utcDate(f.billTo) }) } });
  }
  if (f.upFrom || f.upTo) {
    and.push({ createdAt: { ...(f.upFrom && { gte: istDateStart(f.upFrom) }), ...(f.upTo && { lt: nextDay(f.upTo) }) } });
  }
  if (f.minTotal !== undefined || f.maxTotal !== undefined) {
    and.push({ total: { ...(f.minTotal !== undefined && { gte: f.minTotal }), ...(f.maxTotal !== undefined && { lte: f.maxTotal }) } });
  }
  if (f.source) and.push({ pageCount: f.source === "file" ? { gt: 0 } : 0 });
  if (f.product) {
    const p = f.product;
    and.push({
      items: {
        some: {
          OR: [{ description: ci(p) }, { variant: { OR: [{ sku: ci(p) }, { label: ci(p) }, { product: { name: ci(p) } }] } }],
        },
      },
    });
  }
  if (f.variant) and.push({ items: { some: { variantId: f.variant } } });
  if (f.duplicate !== undefined) and.push({ duplicateOfId: f.duplicate ? { not: null } : null });
  if (f.due) and.push(dueSoonWhere());
  if (f.year) {
    const [y, m] = [f.year, f.month];
    const fromYmd = `${y}-${String(m ?? 1).padStart(2, "0")}-01`;
    const end = m ? (m === 12 ? { y: y + 1, m: 1 } : { y, m: m + 1 }) : { y: y + 1, m: 1 };
    const toYmd = `${end.y}-${String(end.m).padStart(2, "0")}-01`;
    // Bill date when printed on the bill, otherwise the IST day it was uploaded (same rule as archiveTree).
    and.push({
      OR: [
        { billDate: { gte: utcDate(fromYmd), lt: utcDate(toYmd) } },
        { billDate: null, createdAt: { gte: istDateStart(fromYmd), lt: istMonthStart(end.y, end.m) } },
      ],
    });
  }
  return and.length ? { AND: and } : {};
}

export function billOrder({ sort, dir }: Pick<BillFilters, "sort" | "dir">): Prisma.PurchaseBillOrderByWithRelationInput[] {
  const nullsLast = { sort: dir, nulls: "last" as const };
  const first: Prisma.PurchaseBillOrderByWithRelationInput =
    sort === "billDate"
      ? { billDate: nullsLast }
      : sort === "dueDate"
        ? { dueDate: nullsLast }
      : sort === "total"
        ? { total: nullsLast }
        : sort === "billNumber"
          ? { billNumber: nullsLast }
          : sort === "supplier"
            ? { supplier: { name: dir } }
            : { createdAt: dir };
  return [first, { id: dir }];
}

const listSelect = {
  id: true,
  billNumber: true,
  billDate: true,
  total: true,
  status: true,
  extractStatus: true,
  confidence: true,
  createdAt: true,
  verifiedAt: true,
  pageCount: true,
  thumb: true,
  duplicateOfId: true,
  notes: true,
  paymentStatus: true,
  amountPaid: true,
  dueDate: true,
  returnedTotal: true,
  supplier: { select: { id: true, name: true, gstin: true } },
  location: { select: { id: true, name: true, code: true } },
  uploadedBy: { select: { id: true, name: true } },
  verifiedBy: { select: { id: true, name: true } },
  folders: { select: { folder: { select: { id: true, name: true } } } },
  _count: { select: { items: true } },
} satisfies Prisma.PurchaseBillSelect;

type ListRow = Prisma.PurchaseBillGetPayload<{ select: typeof listSelect }>;
const listRow = ({ _count, thumb, folders, ...b }: ListRow) => ({
  ...b,
  itemCount: _count.items,
  hasThumb: thumb !== null,
  folders: folders.map((f) => f.folder),
});

export async function listBills(f: BillFilters) {
  const where = billWhere(f);
  const [total, items] = await Promise.all([
    prisma.purchaseBill.count({ where }),
    prisma.purchaseBill.findMany({ where, select: listSelect, orderBy: billOrder(f), skip: (f.page - 1) * f.pageSize, take: f.pageSize }),
  ]);
  return { items: items.map(listRow), total, page: f.page, pageSize: f.pageSize };
}

// ---------------------------------------------------------------- Automatic and custom folders

/** Counts for every automatic folder plus the custom folders, and the people/places the filters can pick from. */
export async function archiveTree() {
  const [byStatus, bySupplier, byLocation, byUploader, byVerifier, months, folders, total] = await Promise.all([
    prisma.purchaseBill.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.purchaseBill.groupBy({ by: ["supplierId"], _count: { _all: true } }),
    prisma.purchaseBill.groupBy({ by: ["locationId"], _count: { _all: true } }),
    prisma.purchaseBill.groupBy({ by: ["uploadedById"], _count: { _all: true } }),
    prisma.purchaseBill.groupBy({ by: ["verifiedById"], _count: { _all: true }, where: { verifiedById: { not: null } } }),
    prisma.$queryRaw<{ year: number; month: number; n: number }[]>`
      SELECT EXTRACT(YEAR FROM d)::int AS year, EXTRACT(MONTH FROM d)::int AS month, COUNT(*)::int AS n
      FROM (
        SELECT COALESCE("billDate", (("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata')::date) AS d FROM "PurchaseBill"
      ) s
      GROUP BY 1, 2 ORDER BY 1 DESC, 2 DESC`,
    listFolders(),
    prisma.purchaseBill.count(),
  ]);
  const supplierIds = bySupplier.flatMap((s) => (s.supplierId ? [s.supplierId] : []));
  const locationIds = byLocation.flatMap((l) => (l.locationId ? [l.locationId] : []));
  const userIds = [...new Set([...byUploader.map((u) => u.uploadedById), ...byVerifier.flatMap((u) => (u.verifiedById ? [u.verifiedById] : []))])];
  const [suppliers, locations, users] = await Promise.all([
    prisma.supplier.findMany({ where: { id: { in: supplierIds } }, select: { id: true, name: true } }),
    prisma.location.findMany({ where: { id: { in: locationIds } }, select: { id: true, name: true } }),
    prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }),
  ]);
  const name = (rows: { id: number; name: string }[], id: number) => rows.find((r) => r.id === id)?.name ?? `#${id}`;
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

  const years = new Map<number, { year: number; count: number; months: { month: number; count: number }[] }>();
  for (const m of months) {
    const y = years.get(m.year) ?? { year: m.year, count: 0, months: [] };
    y.count += m.n;
    y.months.push({ month: m.month, count: m.n });
    years.set(m.year, y);
  }
  return {
    total,
    status: byStatus.map((s) => ({ status: s.status, count: s._count._all })),
    suppliers: bySupplier
      .filter((s) => s.supplierId)
      .map((s) => ({ id: s.supplierId!, name: name(suppliers, s.supplierId!), count: s._count._all }))
      .sort(byName),
    noSupplier: bySupplier.find((s) => !s.supplierId)?._count._all ?? 0,
    locations: byLocation
      .filter((l) => l.locationId)
      .map((l) => ({ id: l.locationId!, name: name(locations, l.locationId!), count: l._count._all }))
      .sort(byName),
    years: [...years.values()],
    folders,
    uploaders: byUploader.map((u) => ({ id: u.uploadedById, name: name(users, u.uploadedById), count: u._count._all })).sort(byName),
    verifiers: byVerifier.map((u) => ({ id: u.verifiedById!, name: name(users, u.verifiedById!), count: u._count._all })).sort(byName),
  };
}

const folderKey = (name: string) => name.toLowerCase();
const errCode = (err: unknown) => (typeof err === "object" && err !== null ? (err as { code?: string }).code : undefined);

export async function listFolders() {
  const rows = await prisma.billFolder.findMany({
    orderBy: { name: "asc" },
    select: { id: true, name: true, createdAt: true, _count: { select: { bills: true } } },
  });
  return rows.map(({ _count, ...f }) => ({ ...f, count: _count.bills }));
}

export async function saveFolder(name: string, id?: number) {
  try {
    const data = { name, nameKey: folderKey(name) };
    return id
      ? await prisma.billFolder.update({ where: { id }, data, select: { id: true, name: true } })
      : await prisma.billFolder.create({ data, select: { id: true, name: true } });
  } catch (err) {
    if (errCode(err) === "P2002") throw new HttpError(409, "A folder with this name already exists");
    if (errCode(err) === "P2025") throw new HttpError(404, "Folder not found");
    throw err;
  }
}

/** Deletes an empty folder. With bills in it, refuses unless `removeBills` (the bills themselves are never deleted). */
export async function deleteFolder(id: number, removeBills: boolean) {
  return prisma.$transaction(async (tx) => {
    const folder = await tx.billFolder.findUnique({ where: { id }, select: { _count: { select: { bills: true } } } });
    if (!folder) throw new HttpError(404, "Folder not found");
    const bills = folder._count.bills;
    if (bills && !removeBills) {
      throw new HttpError(409, `This folder has ${bills} bill${bills === 1 ? "" : "s"}. Remove them from the folder first`, { bills });
    }
    await tx.purchaseBillFolder.deleteMany({ where: { folderId: id } });
    await tx.billFolder.delete({ where: { id } });
    return { removedFromFolder: bills };
  });
}

/** Adds bills to a folder (already-filed bills are skipped) or takes them out. Returns how many links changed. */
export async function fileBills(folderId: number, billIds: number[], remove: boolean) {
  const unique = [...new Set(billIds)];
  if (!(await prisma.billFolder.findUnique({ where: { id: folderId }, select: { id: true } }))) throw new HttpError(404, "Folder not found");
  if ((await prisma.purchaseBill.count({ where: { id: { in: unique } } })) !== unique.length) throw new HttpError(404, "A selected bill no longer exists");
  const { count } = remove
    ? await prisma.purchaseBillFolder.deleteMany({ where: { folderId, billId: { in: unique } } })
    : await prisma.purchaseBillFolder.createMany({ data: unique.map((billId) => ({ billId, folderId })), skipDuplicates: true });
  return { changed: count };
}

export async function setBillNotes(id: number, notes: string | null | undefined) {
  try {
    await prisma.purchaseBill.update({ where: { id }, data: { notes: notes ?? null }, select: { id: true } });
  } catch (err) {
    if (errCode(err) === "P2025") throw new HttpError(404, "Bill not found");
    throw err;
  }
}

/** Due-soon alerts start this many days before the due date. */
export const PAYMENT_ALERT_DAYS = 2;

/** Bills not fully paid whose due date is within PAYMENT_ALERT_DAYS of today (IST) or already past; discarded bills never alert. */
export function dueSoonWhere(now = new Date()): Prisma.PurchaseBillWhereInput {
  const today = utcDate(new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10));
  const limit = new Date(today.getTime() + PAYMENT_ALERT_DAYS * 86_400_000);
  return { status: { not: "DISCARDED" }, paymentStatus: { in: ["UNPAID", "PARTIAL"] }, dueDate: { lte: limit } };
}

/** Records the bill's payment; allowed in any status (a filed bill is usually paid later). */
export async function setBillPayment(id: number, p: PaymentInput) {
  const bill = await prisma.purchaseBill.findUnique({ where: { id }, select: { total: true, returnedTotal: true } });
  if (!bill) throw new HttpError(404, "Bill not found");
  // Goods sent back (purchase returns) are no longer owed, so they come off the bill before comparing.
  if (p.amountPaid !== null && bill.total !== null && p.amountPaid >= bill.total - bill.returnedTotal) {
    throw new HttpError(400, "The amount paid covers the whole bill. Mark it paid instead.");
  }
  await prisma.purchaseBill.update({
    where: { id },
    data: { paymentStatus: p.status, amountPaid: p.amountPaid, dueDate: p.dueDate ? utcDate(p.dueDate) : null },
  });
}

// ---------------------------------------------------------------- Thumbnails

export async function billThumb(id: number) {
  const bill = await prisma.purchaseBill.findUnique({ where: { id }, select: { thumb: true } });
  if (!bill?.thumb) throw new HttpError(404, "No thumbnail");
  return readBillFile(bill.thumb).catch(() => {
    throw new HttpError(404, "No thumbnail");
  });
}

/**
 * Makes thumbnails for bills uploaded before they existed. Runs at start-up, a batch at a time, one bill after another
 * so a small server is never flooded. Bills whose first page cannot be pictured (a PDF without pdftoppm) stay without.
 */
export async function backfillThumbnails({ batch = 200, ids }: { batch?: number; ids?: number[] } = {}) {
  const bills = await prisma.purchaseBill.findMany({
    where: { thumb: null, pageCount: { gt: 0 }, ...(ids && { id: { in: ids } }) },
    select: { id: true, files: true },
    orderBy: { id: "desc" },
    take: batch,
  });
  let made = 0;
  for (const b of bills) {
    const key = await storeBillThumbnail(filesOf(b.files)[0]).catch(() => null);
    if (!key) continue;
    // The bill can be deleted while its thumbnail is made; then the new file goes too.
    const { count } = await prisma.purchaseBill.updateMany({ where: { id: b.id }, data: { thumb: key } });
    if (count === 0) {
      await removeBillFiles([{ key }]);
      continue;
    }
    made++;
  }
  return { checked: bills.length, made };
}

// ---------------------------------------------------------------- CSV and ZIP

export const CSV_MAX_ROWS = 10_000;
const READ_LABEL = { PENDING: "Reading", RUNNING: "Reading", DONE: "Done", FAILED: "Failed" } as const;
const rupees = (p: number | null) => (p === null ? "" : (p / 100).toFixed(2));
const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");
const istStamp = (d: Date | null) =>
  d ? new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 16).replace("T", " ") : "";

/** One CSV cell. Text that a spreadsheet would run as a formula is prefixed with an apostrophe. */
export function csvCell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return "";
  let s = String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function billsCsv(f: BillFilters) {
  const rows = await prisma.purchaseBill.findMany({ where: billWhere(f), select: listSelect, orderBy: billOrder(f), take: CSV_MAX_ROWS });
  const header = [
    "Bill ID", "Bill number", "Bill date", "Supplier", "GSTIN", "Received into", "Status", "Reading", "Total (Rs)",
    "Items", "Pages", "Uploaded (IST)", "Uploaded by", "Verified (IST)", "Verified by", "Folders", "Duplicate of", "Notes",
  ];
  const lines = rows.map((b) =>
    [
      b.id, b.billNumber, ymd(b.billDate), b.supplier?.name, b.supplier?.gstin, b.location?.name, b.status,
      READ_LABEL[b.extractStatus], rupees(b.total), b._count.items, b.pageCount, istStamp(b.createdAt), b.uploadedBy.name,
      istStamp(b.verifiedAt), b.verifiedBy?.name, b.folders.map((x) => x.folder.name).join("; "), b.duplicateOfId, b.notes,
    ]
      .map(csvCell)
      .join(","),
  );
  // BOM so Excel opens the rupee amounts and Malayalam names as UTF-8.
  return { csv: `﻿${[header.map(csvCell).join(","), ...lines].join("\r\n")}\r\n`, rows: rows.length };
}

/** Bulk download cap: stored pages total. Bills are compressed, so 200 MB is hundreds of bills. */
export const ZIP_MAX_BYTES = 200 * 1024 * 1024;
const safeName = (s: string) => s.replace(/[^\p{L}\p{N} ._-]+/gu, "_").replace(/\s+/g, " ").trim().slice(0, 60);

/** Streams the selected bills' stored files as one ZIP, a folder per bill. Checked against the cap before any byte is sent. */
export async function streamBillsZip(billIds: number[], res: Response) {
  const bills = await prisma.purchaseBill.findMany({
    where: { id: { in: [...new Set(billIds)] } },
    select: { id: true, billNumber: true, billDate: true, createdAt: true, files: true, supplier: { select: { name: true } } },
    orderBy: { id: "asc" },
  });
  const entries = bills.flatMap((b) => {
    const dir = safeName([`Bill ${b.id}`, b.supplier?.name, b.billNumber, ymd(b.billDate)].filter(Boolean).join(" ")) || `Bill ${b.id}`;
    return filesOf(b.files).map((f, i) => ({ file: f, name: `${dir}/page-${i + 1}.${f.mime === "application/pdf" ? "pdf" : "webp"}`, date: b.createdAt }));
  });
  if (!entries.length) throw new HttpError(404, "The selected bills have no files to download");
  const bytes = entries.reduce((n, e) => n + e.file.bytes, 0);
  if (bytes > ZIP_MAX_BYTES) throw new HttpError(413, "Too many files for one download. Select fewer bills");

  res.set({
    "Content-Type": "application/zip",
    "Content-Disposition": `attachment; filename="purchase-bills-${ymd(new Date())}.zip"`,
    "Cache-Control": "private, no-store",
  });
  const zip = new ZipWriter();
  // Waits for the socket to drain, or gives up when the client goes away.
  const write = (chunk: Buffer) =>
    res.write(chunk)
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
          const done = () => {
            res.off("drain", done);
            res.off("close", done);
            resolve();
          };
          res.once("drain", done);
          res.once("close", done);
        });
  for (const e of entries) {
    if (res.destroyed) return;
    // A file missing from disk is skipped rather than breaking the whole archive mid-stream.
    const data = await readBillFile(e.file.key).catch(() => null);
    if (!data) continue;
    for (const chunk of zip.add(e.name, data, e.date)) await write(chunk);
  }
  res.end(zip.finish());
}
