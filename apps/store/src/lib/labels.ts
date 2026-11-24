import { request } from './api.ts'

/** Mirrors the API label layout (apps/api/src/modules/labels/schema.ts). Lengths in mm, fonts in pt. */
/** Mirrors LABEL_LINES in the API: the lines a label can carry, drawn top to bottom in `lineOrder`. */
export type LabelLine = 'brand' | 'sku' | 'barcode' | 'name' | 'mrp'

export type LabelLayout = {
  columns: number
  rows: number
  labelWidth: number
  labelHeight: number
  marginTop: number
  marginLeft: number
  columnGap: number
  rowGap: number
  padding: number
  dpi: number
  barHeight: number
  inkSpread: number
  brandFontPt: number
  digitsFontPt: number
  nameFontPt: number
  mrpFontPt: number
  skuFontPt: number
  showBrand: boolean
  showSku: boolean
  showBarcode: boolean
  showDigits: boolean
  showName: boolean
  showMrp: boolean
  showTaxNote: boolean
  lineOrder: LabelLine[]
}

export type LabelItem = {
  variantId: number
  productId: number
  productName: string
  label: string
  sku: string
  mrp: number
  barcode: string | null
  stock: number
}

export const A4 = { width: 210, height: 297 } as const
export const PT_TO_MM = 25.4 / 72

export const labelLayoutQueryKey = ['admin', 'labels', 'layout'] as const
export const fetchLabelLayout = () => request<{ layout: LabelLayout; isDefault: boolean }>('GET', '/labels/layout')
export const saveLabelLayout = (layout: LabelLayout) => request<{ layout: LabelLayout; isDefault: boolean }>('PUT', '/labels/layout', layout)
export const resetLabelLayout = () => request<{ layout: LabelLayout; isDefault: boolean }>('DELETE', '/labels/layout')

const locationParam = (locationId?: number) => (locationId ? `&locationId=${locationId}` : '')
export const searchLabelItems = (q: string, locationId?: number) =>
  request<{ items: LabelItem[]; exactVariantId: number | null }>('GET', `/labels/search?q=${encodeURIComponent(q)}${locationParam(locationId)}`)
/** Every size of the `count` (1-200) most recently added products, newest first. */
export const recentLabelItems = (count: number, locationId?: number) =>
  request<{ items: LabelItem[]; exactVariantId: number | null }>('GET', `/labels/search?recent=${count}${locationParam(locationId)}`)
export const MAX_RECENT_PRODUCTS = 200
export const fetchLabelItems = (variantIds: number[], locationId?: number) =>
  request<{ items: LabelItem[] }>('GET', `/labels/items?variantIds=${variantIds.join(',')}${locationParam(locationId)}`)
/** Sizes and new pieces from a stock import (store "Import stock"). */
export const fetchImportLabelLines = (importId: number) => request<{ items: (LabelItem & { quantity: number })[] }>('GET', `/labels/stock-imports/${importId}`)
export const fetchBillLabelLines = (billId: number) => request<{ items: (LabelItem & { quantity: number })[] }>('GET', `/labels/purchase-bills/${billId}`)
export const regenerateBarcode = (variantId: number) => request<{ variantId: number; barcode: string }>('POST', `/labels/variants/${variantId}/barcode`)

export const labelsPerSheet = (l: LabelLayout) => l.columns * l.rows

/** Top-left corner (mm from the sheet's top-left) of slot `slot`, counted left to right, then top to bottom. */
export function slotPosition(l: LabelLayout, slot: number): { x: number; y: number } {
  const col = slot % l.columns
  const row = Math.floor(slot / l.columns) % l.rows
  return { x: l.marginLeft + col * (l.labelWidth + l.columnGap), y: l.marginTop + row * (l.labelHeight + l.rowGap) }
}

/** Why a layout does not fit A4, or null when it does. The API checks the same rule. */
export function layoutProblem(l: LabelLayout): string | null {
  if (l.marginLeft + l.columns * l.labelWidth + (l.columns - 1) * l.columnGap > A4.width + 0.01) return 'The columns do not fit across an A4 sheet (210 mm).'
  if (l.marginTop + l.rows * l.labelHeight + (l.rows - 1) * l.rowGap > A4.height + 0.01) return 'The rows do not fit down an A4 sheet (297 mm).'
  return null
}

export type PlacedLabel<T> = { slot: number; x: number; y: number; item: T }

/**
 * Lays `items` (one entry per printed label) onto sheets, skipping the first `skip` slots of the first sheet
 * (already used labels on a partly used sheet). Later sheets start at slot 0.
 */
export function paginate<T>(l: LabelLayout, items: T[], skip: number): PlacedLabel<T>[][] {
  const perSheet = labelsPerSheet(l)
  const start = Math.min(Math.max(0, Math.floor(skip)), perSheet - 1)
  const pages: PlacedLabel<T>[][] = []
  items.forEach((item, i) => {
    const n = start + i
    const page = Math.floor(n / perSheet)
    const slot = n % perSheet
    ;(pages[page] ??= []).push({ slot, ...slotPosition(l, slot), item })
  })
  return pages
}

/** One entry per label: each size repeated by its quantity, in the order picked. */
export const expandQuantities = <T extends { quantity: number }>(lines: T[]) => lines.flatMap((line) => Array.from({ length: Math.max(0, line.quantity) }, () => line))

/**
 * Wraps `text` into at most `maxLines` lines of about `maxChars` characters, ending in "…" when it is cut.
 * SVG text does not wrap, and a character-count estimate is stable across the preview and the print window.
 */
export function wrapText(text: string, maxChars: number, maxLines: number): string[] {
  const limit = Math.max(2, Math.floor(maxChars))
  const lines: string[] = []
  let line = ''
  let cut = false
  for (const raw of text.trim().split(/\s+/).filter(Boolean)) {
    const word = raw.length > limit ? `${raw.slice(0, limit - 1)}…` : raw
    const next = line ? `${line} ${word}` : word
    if (next.length <= limit) {
      line = next
      continue
    }
    if (line) lines.push(line)
    line = word
    if (lines.length === maxLines) {
      cut = true
      break
    }
  }
  if (!cut && line) {
    if (lines.length < maxLines) lines.push(line)
    else cut = true
  }
  if (cut) {
    const last = lines[maxLines - 1]
    lines[maxLines - 1] = `${last.length >= limit ? last.slice(0, limit - 1) : last}…`
  }
  return lines
}

/** Rough characters per line for a font size in a width: average glyph width is taken as 0.55 em. */
export const charsPerLine = (widthMm: number, fontPt: number) => widthMm / (fontPt * PT_TO_MM * 0.55)

/** "Muslin Wrap" + "0-3 M" -> "Muslin Wrap - 0-3 M". */
export const labelTitle = (item: Pick<LabelItem, 'productName' | 'label'>) => (item.label ? `${item.productName} - ${item.label}` : item.productName)

/** What the print window reads: written to localStorage just before it opens (same origin, so not sent anywhere). */
export const PRINT_JOB_KEY = 'boon.labels.printJob'
export type PrintJob = { layout: LabelLayout; skip: number; mode: 'labels' | 'alignment'; items: LabelItem[] }

/** A label list saved to print later (kept 48 hours by the API). Layout is null when the saved label setup was in use. */
export type SavedLabelSettings = { skip: number; locationId: number | null; layout: LabelLayout | null }
export type SavedLabelBatch = { id: number; name: string; createdById: number | null; createdByName: string; createdAt: string; expiresAt: string }
export const savedLabelsQueryKey = ['admin', 'labels', 'saved'] as const
export const fetchSavedLabels = () => request<{ batches: (SavedLabelBatch & { sizes: number })[] }>('GET', '/labels/saved')
export const saveLabelList = (body: { name: string; items: { variantId: number; quantity: number }[]; settings: SavedLabelSettings }) =>
  request<{ batch: SavedLabelBatch }>('POST', '/labels/saved', body)
/** The saved sizes as they are now; `skipped` counts sizes deleted since saving. */
export const fetchSavedLabelList = (id: number) =>
  request<{ batch: SavedLabelBatch & { settings: SavedLabelSettings }; items: (LabelItem & { quantity: number })[]; skipped: number }>('GET', `/labels/saved/${id}`)
export const deleteSavedLabelList = (id: number) => request<void>('DELETE', `/labels/saved/${id}`)

/** "47 h 5 min left" until `expiresAt`. */
export function timeLeft(expiresAt: string, now: number): string {
  const minutes = Math.max(0, Math.floor((new Date(expiresAt).getTime() - now) / 60_000))
  const h = Math.floor(minutes / 60)
  return `${h ? `${h} h ` : ''}${minutes % 60} min left`
}
