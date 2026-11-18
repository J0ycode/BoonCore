import { z } from "zod";

/** Sheet limits, also checked in the store app before upload. */
export const MAX_IMPORT_ROWS = 5000;
export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024;
/** Rows per database transaction. Whole products stay in one batch, so a batch can run a little over this. */
export const IMPORT_BATCH_ROWS = 200;

const cell = (max: number) => z.string().max(max).optional();

/** One sheet row as the store app read it: raw text per column, parsed and checked by the service. */
export const importRow = z.object({
  /** Line number in the sheet (header = 1), shown back in errors and the result CSV. */
  row: z.number().int().min(1).max(1_000_000),
  name: cell(300),
  category: cell(200),
  parent: cell(120),
  size: cell(120),
  colour: cell(60),
  mrp: cell(40),
  price: cell(40),
  qty: cell(40),
  barcode: cell(120),
  sku: cell(120),
  notes: cell(500),
  supplier: cell(200),
  /** Purchase price; read only for owner/developer. */
  cost: cell(40),
  /** "In stock since": dd/mm/yyyy, yyyy-mm-dd or an Excel day number. */
  date: cell(40),
});
export type ImportRow = z.infer<typeof importRow>;

export const importMode = z.enum(["SET", "ADD"]);
export type ImportMode = z.infer<typeof importMode>;

const rows = z
  .array(importRow)
  .min(1, "The sheet has no rows")
  .max(MAX_IMPORT_ROWS, `At most ${MAX_IMPORT_ROWS.toLocaleString("en-IN")} rows per import. Split the sheet into smaller files.`);

export const previewBody = z.object({
  locationId: z.number().int().positive(),
  mode: importMode.default("SET"),
  /** Overwrite saved purchase prices (owner/developer); otherwise only empty ones are filled. */
  updateCost: z.boolean().default(false),
  /** Existing top-level category for new products whose rows give no parent; never a new top-level one. */
  defaultParentId: z.number().int().positive().nullish(),
  rows,
});

export const commitBody = previewBody.extend({
  /** Client-made id for this import (a UUID); the same id never imports twice. */
  importId: z.string().trim().min(8).max(64).regex(/^[A-Za-z0-9-]+$/),
  fileName: z.string().trim().min(1).max(200),
});

export const historyQuery = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});
