import { z } from "zod";

const paise = z.number().int().min(0).max(1_000_000_000);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((s) => s || null)
    .nullish();

export const idParam = z.object({ id: z.coerce.number().int().positive() });
export const fileParam = z.object({ id: z.coerce.number().int().positive(), index: z.coerce.number().int().min(0).max(20) });

/** A multi-value query param: `?a=1,2` or `?a=1&a=2`. Empty means not filtered. */
const listOf = <T extends z.ZodType>(item: T, max: number) =>
  z.preprocess((v) => {
    if (v === undefined || v === null || v === "") return undefined;
    const parts = (Array.isArray(v) ? v : [v]).flatMap((s) => String(s).split(",")).map((s) => s.trim()).filter(Boolean);
    return parts.length ? parts : undefined;
  }, z.array(item).max(max).optional());
const ids = listOf(z.coerce.number().int().positive(), 50);
const flag = z.enum(["1", "0", "true", "false"]).transform((v) => v === "1" || v === "true").optional();

export const BILL_SORTS = ["billDate", "createdAt", "total", "supplier", "billNumber"] as const;

/** Every archive filter; all combine with AND, values inside one multi-value filter combine with OR. */
export const billsQuery = z
  .object({
    q: z.string().trim().max(100).optional(),
    status: listOf(z.enum(["DRAFT", "VERIFIED", "DISCARDED"]), 3),
    /** Reading status: reading = queued or running. */
    read: listOf(z.enum(["reading", "done", "failed"]), 3),
    supplier: ids,
    location: ids,
    uploadedBy: ids,
    verifiedBy: ids,
    folder: ids,
    billFrom: z.iso.date().optional(),
    billTo: z.iso.date().optional(),
    upFrom: z.iso.date().optional(),
    upTo: z.iso.date().optional(),
    /** Paise. */
    minTotal: z.coerce.number().int().min(0).max(1_000_000_000).optional(),
    maxTotal: z.coerce.number().int().min(0).max(1_000_000_000).optional(),
    source: z.enum(["file", "manual"]).optional(),
    /** Bills with a line matching this product name, SKU or variant label. */
    product: z.string().trim().max(100).optional(),
    variant: z.coerce.number().int().positive().optional(),
    duplicate: flag,
    /** Year / month folders: bill date, falling back to the upload date (IST) when the bill has none. */
    year: z.coerce.number().int().min(2000).max(2100).optional(),
    month: z.coerce.number().int().min(1).max(12).optional(),
    sort: z.enum(BILL_SORTS).default("createdAt"),
    dir: z.enum(["asc", "desc"]).default("desc"),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    // Older names, still accepted.
    supplierId: z.coerce.number().int().positive().optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
  })
  .refine((f) => !f.month || f.year, { message: "Pick a year with the month", path: ["month"] })
  .transform(({ supplierId, from, to, ...f }) => ({
    ...f,
    supplier: f.supplier ?? (supplierId ? [supplierId] : undefined),
    billFrom: f.billFrom ?? from,
    billTo: f.billTo ?? to,
  }));

export type BillFilters = z.infer<typeof billsQuery>;

const folderName = z
  .string()
  .trim()
  .min(1, "Name the folder")
  .max(60)
  .transform((s) => s.replace(/\s+/g, " "));
export const folderBody = z.object({ name: folderName });
export const folderDeleteQuery = z.object({ removeBills: flag });
const billIds = z.array(z.number().int().positive()).min(1).max(500);
export const folderBillsBody = z.object({ billIds, remove: z.boolean().default(false) });
/** Bulk ZIP download: the selected bills' files. */
export const zipBody = z.object({ billIds: billIds.max(200) });
export const notesBody = z.object({ notes: optionalText(2000) });

export const gstinField = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, "Enter a valid 15-character GSTIN")
  .nullish()
  .or(z.literal("").transform(() => null));

export const supplierBody = z.object({
  name: z.string().trim().min(2).max(160),
  gstin: gstinField,
  phone: optionalText(20),
  email: z.string().trim().max(120).email().nullish().or(z.literal("").transform(() => null)),
  address: optionalText(300),
  notes: optionalText(1000),
});

export const suppliersQuery = z.object({ q: z.string().trim().max(100).optional() });

export const billItemInput = z.object({
  /** Stable line number from the draft; new rows take any unused number. */
  line: z.number().int().min(1).max(10_000),
  description: z.string().trim().min(1).max(300),
  hsn: optionalText(12),
  qty: z.number().int().min(1).max(100_000),
  unit: optionalText(12),
  unitCost: paise.nullish(),
  mrp: paise.nullish(),
  sellingPrice: paise.nullish(),
  discountPct: z.number().min(0).max(100).nullish(),
  taxPct: z.number().min(0).max(100).nullish(),
  amount: paise.nullish(),
  variantId: z.number().int().positive().nullish(),
  updateMrp: z.boolean().default(false),
  updatePrice: z.boolean().default(false),
  /** Remaining review highlights; the client drops a cell's entry once the owner edits it. */
  cellConfidence: z.record(z.string().max(20), z.number().min(0).max(100)).nullish(),
});

export const billBody = z
  .object({
    supplierId: z.number().int().positive().nullish(),
    /** Creates the dealer inline when the bill is from someone new. */
    newSupplier: supplierBody.optional(),
    billNumber: optionalText(40),
    billDate: z.iso.date().nullish(),
    locationId: z.number().int().positive().nullish(),
    subtotal: paise.nullish(),
    tax: paise.nullish(),
    total: paise.nullish(),
    items: z.array(billItemInput).max(300),
  })
  .refine((b) => !(b.supplierId && b.newSupplier), { message: "Pick a supplier or add a new one, not both", path: ["supplierId"] })
  .refine((b) => new Set(b.items.map((i) => i.line)).size === b.items.length, { message: "Line numbers must be unique", path: ["items"] });

export const discardBody = z.object({ reason: z.string().trim().min(3).max(300) });

export type BillInput = z.infer<typeof billBody>;
