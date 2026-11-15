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

export const billsQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(["DRAFT", "VERIFIED", "DISCARDED"]).optional(),
  supplierId: z.coerce.number().int().positive().optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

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
