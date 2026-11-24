import { z } from "zod";

/** Setting key holding the label sheet layout as JSON. */
export const LABEL_LAYOUT_KEY = "labelLayout";

const A4 = { width: 210, height: 297 };
const mm = (max: number) => z.number().min(0).max(max);
const pt = z.number().min(3).max(24);

/** The lines a label can carry, drawn top to bottom in the layout's `lineOrder`. */
export const LABEL_LINES = ["brand", "sku", "barcode", "name", "mrp"] as const;

/**
 * Every label sheet dimension, in millimetres (fonts in points). Defaults are a 65-up A4 sheet (5 x 13, 38.1 x 21.2 mm)
 * until the owner confirms the real measurements; they can be changed on the store "Label setup" panel.
 */
export const labelLayout = z
  .object({
    columns: z.number().int().min(1).max(20),
    rows: z.number().int().min(1).max(40),
    labelWidth: mm(A4.width).min(10),
    labelHeight: mm(A4.height).min(8),
    marginTop: mm(100),
    marginLeft: mm(100),
    columnGap: mm(50),
    rowGap: mm(50),
    padding: mm(10),
    dpi: z.number().int().min(100).max(1200),
    barHeight: mm(50).min(3),
    /** Inkjet ink spreads: each bar is drawn this much narrower (mm) so it prints at its true width. 0 for laser/thermal. */
    inkSpread: mm(0.2),
    brandFontPt: pt,
    digitsFontPt: pt,
    nameFontPt: pt,
    mrpFontPt: pt,
    skuFontPt: pt,
    showBrand: z.boolean(),
    showSku: z.boolean(),
    showBarcode: z.boolean(),
    showDigits: z.boolean(),
    showName: z.boolean(),
    showMrp: z.boolean(),
    showTaxNote: z.boolean(),
    lineOrder: z
      .array(z.enum(LABEL_LINES))
      .length(LABEL_LINES.length)
      .refine((o) => new Set(o).size === LABEL_LINES.length, { message: "Each line needs its own position" }),
  })
  .strict()
  .refine((l) => l.marginLeft + l.columns * l.labelWidth + (l.columns - 1) * l.columnGap <= A4.width + 0.01, {
    message: "The columns do not fit across an A4 sheet (210 mm)",
    path: ["columns"],
  })
  .refine((l) => l.marginTop + l.rows * l.labelHeight + (l.rows - 1) * l.rowGap <= A4.height + 0.01, {
    message: "The rows do not fit down an A4 sheet (297 mm)",
    path: ["rows"],
  });

export type LabelLayout = z.infer<typeof labelLayout>;

export const DEFAULT_LABEL_LAYOUT: LabelLayout = {
  columns: 5,
  rows: 13,
  labelWidth: 38.1,
  labelHeight: 21.2,
  marginTop: 10.7,
  marginLeft: 4.65,
  columnGap: 2.5,
  rowGap: 0,
  padding: 1,
  dpi: 600,
  barHeight: 10,
  inkSpread: 0.04,
  brandFontPt: 6,
  digitsFontPt: 5.5,
  nameFontPt: 5,
  mrpFontPt: 6.5,
  skuFontPt: 5.5,
  showBrand: false,
  showSku: false,
  showBarcode: true,
  showDigits: true,
  showName: true,
  showMrp: true,
  showTaxNote: false,
  lineOrder: ["brand", "sku", "barcode", "name", "mrp"],
};

const ids = z
  .string()
  .regex(/^\d+(,\d+)*$/)
  .transform((s) => [...new Set(s.split(",").map(Number))])
  .refine((a) => a.length <= 500, "Too many sizes");

export const itemsQuery = z.object({
  variantIds: ids,
  locationId: z.coerce.number().int().positive().optional(),
});

export const MAX_RECENT_PRODUCTS = 200;

/** Either a text search (`q`) or the `recent` most recently added products, never both. */
export const searchQuery = z
  .object({
    q: z.string().trim().min(1).max(64).optional(),
    recent: z.coerce.number().int().min(1).max(MAX_RECENT_PRODUCTS).optional(),
  })
  .refine((v) => (v.q === undefined) !== (v.recent === undefined), "Give a search or a number of recent products, not both");

/** Saved label lists are kept this long, then expire. */
export const SAVED_LABEL_TTL_MS = 48 * 60 * 60 * 1000;
export const MAX_SAVED_LABEL_SIZES = 500;

/** A label list saved to print later: the sizes and counts plus the screen's print settings. */
export const savedLabelBatch = z
  .object({
    name: z.string().trim().min(1, "Give the list a name").max(80),
    items: z
      .array(z.object({ variantId: z.number().int().positive(), quantity: z.number().int().min(0).max(999) }).strict())
      .min(1, "Add at least one size")
      .max(MAX_SAVED_LABEL_SIZES, "Too many sizes")
      .refine((a) => new Set(a.map((i) => i.variantId)).size === a.length, "Each size can be listed once"),
    settings: z
      .object({
        skip: z.number().int().min(0).max(800),
        locationId: z.number().int().positive().nullable(),
        /** An unsaved label setup in use when the list was saved; null means print with the saved setup. */
        layout: labelLayout.nullable(),
      })
      .strict(),
  })
  .strict();

export type SavedLabelBatchInput = z.infer<typeof savedLabelBatch>;
