import { request } from './api.ts'

/**
 * "Import stock": the sheet is read here in the browser (CSV, or the first worksheet of an .xlsx) and sent to the API
 * as rows of text. The API checks, matches and imports them. The .xlsx reader below needs no library: an .xlsx is a
 * ZIP of XML files, and the browser's DecompressionStream inflates them.
 */

export const MAX_ROWS = 5000
export const MAX_FILE_BYTES = 5 * 1024 * 1024

export type ImportKey = 'name' | 'parent' | 'category' | 'size' | 'colour' | 'mrp' | 'price' | 'cost' | 'qty' | 'date' | 'barcode' | 'sku' | 'notes' | 'supplier'
export type ImportRow = { row: number } & Partial<Record<ImportKey, string>>
export type ImportMode = 'SET' | 'ADD'

/** Accepted header names per column, compared without case, spaces or punctuation ("M.R.P" = "mrp"). */
export const HEADER_ALIASES: Record<ImportKey, string[]> = {
  name: ['name', 'product name', 'product', 'item', 'item name', 'description', 'particulars'],
  parent: ['parent category', 'parent', 'department', 'group', 'main category', 'section'],
  category: ['category', 'sub category', 'subcategory', 'type'],
  size: ['size', 'sizes', 'age', 'variant'],
  colour: ['colour', 'color', 'shade'],
  mrp: ['mrp', 'm.r.p', 'mrp rs', 'mrp inr', 'max retail price'],
  price: ['price', 'selling price', 'sale price', 'rate', 'sp', 'sprice', 's price', 'offer price'],
  cost: ['cost', 'cost price', 'pur price', 'purchase price', 'purchase rate', 'pp', 'pur rate'],
  qty: ['qty', 'quantity', 'stock', 'pcs', 'pieces', 'count', 'closing stock', 'opening stock'],
  date: ['date', 'added on', 'stocked on', 'date added', 'stock date', 'in stock since'],
  barcode: ['barcode', 'bar code', 'ean', 'ean13', 'upc'],
  sku: ['sku', 'code', 'item code', 'product code', 'style', 'article'],
  notes: ['notes', 'note', 'remarks', 'remark', 'comment'],
  supplier: ['supplier', 'dealer', 'vendor', 'distributor', 'party', 'supplied by', 'supplier name', 'dealer name'],
}
/** Name and qty, plus MRP or a selling price (a sheet with only a selling price uses it as the MRP too). */
export const REQUIRED: ImportKey[] = ['name', 'mrp', 'qty']

export const normaliseHeader = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '')

const aliasToKey = new Map<string, ImportKey>()
for (const [key, aliases] of Object.entries(HEADER_ALIASES) as [ImportKey, string[]][]) {
  for (const a of aliases) aliasToKey.set(normaliseHeader(a), key)
}

/**
 * Which column each header is. A repeated column keeps its first match; unknown headers are listed and ignored.
 * `withCost` false (anyone but owner/developer): the purchase price column is ignored too.
 */
export function mapHeaders(headers: string[], withCost = true): { columns: (ImportKey | null)[]; missing: ImportKey[]; ignored: string[] } {
  const used = new Set<ImportKey>()
  const ignored: string[] = []
  const columns = headers.map((h) => {
    const key = aliasToKey.get(normaliseHeader(h))
    if (!key || used.has(key) || (key === 'cost' && !withCost)) {
      if (h.trim()) ignored.push(h.trim())
      return null
    }
    used.add(key)
    return key
  })
  return { columns, missing: REQUIRED.filter((k) => !used.has(k) && !(k === 'mrp' && used.has('price'))), ignored }
}

/** RFC 4180 CSV (quoted fields, "" escapes, CRLF or LF). Semicolon or tab sheets are detected from the first line. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '')
  const firstLine = src.slice(0, src.search(/\r?\n|$/))
  const delimiter = [',', ';', '\t'].reduce((best, d) => (firstLine.split(d).length > firstLine.split(best).length ? d : best), ',')
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        field += '"'
        i++
      } else if (ch === '"') quoted = false
      else field += ch
    } else if (ch === '"' && field === '') quoted = true
    else if (ch === delimiter) {
      row.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += ch
  }
  if (field !== '' || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

/** Turns a table (header first) into import rows. Blank lines are skipped; `row` is the sheet line number. */
export function tableToRows(table: string[][], withCost = true): { rows: ImportRow[]; missing: ImportKey[]; ignored: string[]; error: string | null } {
  // Ledger exports often start with a title ("Stock Ledger as on ...") and blank lines: the header is the first of the
  // top rows that has every required column, else the first non-blank row.
  const firstText = table.findIndex((r) => r.some((c) => c.trim()))
  if (firstText < 0) return { rows: [], missing: REQUIRED, ignored: [], error: 'The sheet is empty.' }
  const complete = table.slice(0, 30).findIndex((r) => r.some((c) => c.trim()) && mapHeaders(r, withCost).missing.length === 0)
  const headerAt = complete >= 0 ? complete : firstText
  const { columns, missing, ignored } = mapHeaders(table[headerAt], withCost)
  const rows: ImportRow[] = []
  for (let i = headerAt + 1; i < table.length; i++) {
    const cells = table[i]
    if (!cells.some((c) => c.trim())) continue
    const row: ImportRow = { row: i + 1 }
    columns.forEach((key, c) => {
      const value = (cells[c] ?? '').trim()
      if (key && value) row[key] = value
    })
    rows.push(row)
  }
  const error = missing.length
    ? `Missing column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. Download the template to see the column names.`
    : rows.length === 0
      ? 'The sheet has a header but no rows.'
      : rows.length > MAX_ROWS
        ? `The sheet has ${rows.length.toLocaleString('en-IN')} rows; the most one import takes is ${MAX_ROWS.toLocaleString('en-IN')}. Split it into smaller files.`
        : null
  return { rows, missing, ignored, error }
}

// ---------- .xlsx ----------

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/** Reads the named files out of a ZIP (stored or deflated entries; no ZIP64, which a 5 MB sheet never needs). */
export async function unzip(buf: ArrayBuffer, wanted: (name: string) => boolean): Promise<Map<string, string>> {
  const view = new DataView(buf)
  const bytes = new Uint8Array(buf)
  let eocd = -1
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('This is not a valid .xlsx file.')
  const count = view.getUint16(eocd + 10, true)
  let p = view.getUint32(eocd + 16, true)
  const out = new Map<string, string>()
  const decoder = new TextDecoder()
  for (let n = 0; n < count; n++) {
    if (view.getUint32(p, true) !== 0x02014b50) throw new Error('This .xlsx file is damaged.')
    const method = view.getUint16(p + 10, true)
    const size = view.getUint32(p + 20, true)
    const nameLen = view.getUint16(p + 28, true)
    const extraLen = view.getUint16(p + 30, true)
    const commentLen = view.getUint16(p + 32, true)
    const local = view.getUint32(p + 42, true)
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen))
    p += 46 + nameLen + extraLen + commentLen
    if (!wanted(name)) continue
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
    const raw = bytes.subarray(start, start + size)
    if (method !== 0 && method !== 8) throw new Error('This .xlsx file uses a compression the app cannot read. Save it again from Excel, or as CSV.')
    out.set(name, decoder.decode(method === 8 ? await inflateRaw(raw) : raw))
  }
  return out
}

const decodeXml = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
    return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[e.toLowerCase()]
  })

/** Text of every <t> in a fragment (rich text runs are joined; phonetic hints are skipped). */
const textOf = (xml: string) =>
  [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => decodeXml(m[1])).join('')

const columnIndex = (ref: string) => {
  let n = 0
  for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

/** A number cell as text. Long codes Excel stored as 8.9E+12 come back as their digits. */
function numberText(v: string): string {
  if (/e\+?\d+$/i.test(v)) {
    const n = Number(v)
    if (Number.isInteger(n) && Math.abs(n) < 1e16) return BigInt(n).toString()
  }
  return v
}

/** Excel day number (1900 date system) as YYYY-MM-DD; Excel's phantom 29 Feb 1900 means day 0 is 1899-12-30 from day 61. */
export function excelSerialDate(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 61 || serial > 2_958_465) return null
  return new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000).toISOString().slice(0, 10)
}

/** Built-in number formats that show a date or time (ECMA-376 18.8.30, plus the East Asian date ids). */
const DATE_FORMAT_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58])

/** A custom format code shows a date when it has d/m/y/h/s outside quotes and [colour] blocks and no digit placeholders. */
export function isDateFormat(code: string): boolean {
  const bare = code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')
  return /[dmyhs]/i.test(bare) && !/[0#?]/.test(bare)
}

/** For each cell style index (the s="n" attribute), whether it shows a date. */
export function dateStyles(stylesXml: string): boolean[] {
  const custom = new Map<number, string>()
  for (const m of stylesXml.matchAll(/<numFmt\b[^>]*\bnumFmtId="(\d+)"[^>]*\bformatCode="([^"]*)"/g)) custom.set(Number(m[1]), decodeXml(m[2]))
  const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stylesXml)?.[1] ?? ''
  return [...xfs.matchAll(/<xf\b([^>]*)/g)].map((m) => {
    const id = Number(/\bnumFmtId="(\d+)"/.exec(m[1])?.[1] ?? 0)
    return DATE_FORMAT_IDS.has(id) || (custom.has(id) && isDateFormat(custom.get(id)!))
  })
}

/** The first worksheet of an .xlsx as a table of text. Cells formatted as dates come back as YYYY-MM-DD. */
export async function readXlsx(buf: ArrayBuffer): Promise<string[][]> {
  const meta = await unzip(buf, (n) => n === 'xl/workbook.xml' || n === 'xl/_rels/workbook.xml.rels' || n === 'xl/sharedStrings.xml' || n === 'xl/styles.xml')
  const workbook = meta.get('xl/workbook.xml')
  if (!workbook) throw new Error('This is not an Excel workbook.')
  const firstSheet = /<sheet\b[^>]*\br:id="([^"]+)"/.exec(workbook)?.[1]
  const rels = meta.get('xl/_rels/workbook.xml.rels') ?? ''
  const target = [...rels.matchAll(/<Relationship\b[^>]*>/g)]
    .map((m) => m[0])
    .find((r) => r.includes(`Id="${firstSheet}"`))
    ?.match(/Target="([^"]+)"/)?.[1]
  const sheetPath = target ? (target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`) : 'xl/worksheets/sheet1.xml'
  const sheetXml = (await unzip(buf, (n) => n === sheetPath)).get(sheetPath)
  if (!sheetXml) throw new Error('The workbook has no worksheet.')

  const isDate = dateStyles(meta.get('xl/styles.xml') ?? '')
  const shared = [...(meta.get('xl/sharedStrings.xml') ?? '').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]))
  const table: string[][] = []
  for (const rowMatch of sheetXml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const r = Number(/\br="(\d+)"/.exec(rowMatch[1])?.[1] ?? table.length + 1)
    const cells: string[] = []
    for (const c of rowMatch[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1]
      const body = c[2] ?? ''
      const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1]
      const col = ref ? columnIndex(ref) : cells.length
      const type = /\bt="(\w+)"/.exec(attrs)?.[1] ?? 'n'
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1]
      let text = ''
      if (type === 's') text = shared[Number(v)] ?? ''
      else if (type === 'inlineStr') text = textOf(body)
      else if (type === 'b') text = v === '1' ? 'TRUE' : 'FALSE'
      else if (type === 'e') text = ''
      else if (v !== undefined && type === 'n' && isDate[Number(/\bs="(\d+)"/.exec(attrs)?.[1] ?? -1)]) text = excelSerialDate(Number(v)) ?? v
      else if (v !== undefined) text = type === 'n' ? numberText(decodeXml(v)) : decodeXml(v)
      cells[col] = text
    }
    table[r - 1] = Array.from(cells, (x) => x ?? '')
  }
  return Array.from(table, (x) => x ?? [])
}

/** Reads a chosen file into import rows, or says plainly why it cannot. `withCost`: owner/developer. */
export async function readSheet(file: File, withCost: boolean): Promise<ReturnType<typeof tableToRows>> {
  const fail = (error: string) => ({ rows: [], missing: [], ignored: [], error })
  if (file.size > MAX_FILE_BYTES) return fail(`The file is ${(file.size / 1024 / 1024).toFixed(1)} MB; the limit is 5 MB. Split it or save it as CSV.`)
  const lower = file.name.toLowerCase()
  try {
    if (lower.endsWith('.csv') || lower.endsWith('.txt')) return tableToRows(parseCsv(await file.text()), withCost)
    if (lower.endsWith('.xlsx')) return tableToRows(await readXlsx(await file.arrayBuffer()), withCost)
  } catch (err) {
    return fail(err instanceof Error ? err.message : 'The file could not be read.')
  }
  if (lower.endsWith('.xls')) return fail('Old .xls files are not supported. In Excel choose File › Save As › Excel Workbook (.xlsx) or CSV.')
  return fail('Choose a .csv or .xlsx file.')
}

/** The template the page offers for download; the cost column only for owner/developer. */
export function templateCsv(withCost: boolean): string {
  const lines = [
    ['name', 'parent category', 'category', 'size', 'colour', 'mrp', 'price', 'cost', 'qty', 'date', 'sku', 'barcode', 'supplier', 'notes'],
    ['Cotton Romper', 'Baby Clothing', 'Rompers', '0-3 M', 'White', '499', '449', '250', '6', '08/01/2021', 'BB/R-01', '', 'Little Steps Traders', ''],
    ['Cotton Romper', 'Baby Clothing', 'Rompers', '3-6 M', 'White', '499', '449', '250', '4', '08/01/2021', 'BB/R-02', '', 'Little Steps Traders', ''],
    ['Feeding Bottle 250 ml', 'Daily Essentials', 'Feeding', '', '', '350', '', '', '12', '', 'BB/F-10', '8901234567890', '', 'Top shelf'],
  ]
  const costAt = lines[0].indexOf('cost')
  return lines.map((l) => (withCost ? l : l.filter((_, i) => i !== costAt)).join(',')).join('\r\n') + '\r\n'
}

// ---------- API ----------

export type RowKind = 'NEW_PRODUCT' | 'NEW_SIZE' | 'MATCH' | 'ERROR'
export type PreviewRow = {
  row: number
  group: string
  name: string
  category: string
  label: string
  mrp: number | null
  price: number | null
  qty: number | null
  barcode: string | null
  sku: string | null
  supplier: string | null
  /** Owner/developer only; absent for other roles. */
  costPrice?: number | null
  currentCostPrice?: number | null
  setCost: boolean
  stockedSince: string | null
  setDate: boolean
  kind: RowKind
  matchedBy: 'barcode' | 'sku' | 'name' | null
  productId: number | null
  productName: string | null
  variantId: number | null
  currentSku: string | null
  currentBarcode: string | null
  currentQty: number
  newQty: number
  delta: number
  newCategory: boolean
  newSupplier: boolean
  errors: string[]
  warnings: string[]
}
export type PreviewSummary = {
  rows: number
  newProducts: number
  newSizes: number
  matched: number
  pieces: number
  errorRows: number
  warningRows: number
  newCategories: string[]
  newSuppliers: string[]
}
export type Preview = { location: { id: number; name: string; code: string }; mode: ImportMode; summary: PreviewSummary; rows: PreviewRow[] }

export type StockImport = {
  id: number
  fileName: string
  mode: ImportMode
  status: 'RUNNING' | 'DONE'
  rowCount: number
  newProducts: number
  newSizes: number
  matched: number
  pieces: number
  skipped: number
  createdAt: string
  finishedAt: string | null
  location: { id: number; name: string; code: string }
  user: { name: string } | null
}

export const stockImportsQueryKey = ['admin', 'stock-imports'] as const

export type ImportOptions = { locationId: number; mode: ImportMode; updateCost: boolean; defaultParentId: number | null }

export const previewImport = (input: ImportOptions & { rows: ImportRow[] }) =>
  request<Preview>('POST', '/stock-imports/preview', input)

export const commitImport = (input: ImportOptions & { importId: string; fileName: string; rows: ImportRow[] }) =>
  request<{ import: StockImport; replayed: boolean; summary: string }>('POST', '/stock-imports', input)

export const fetchImports = (page: number) =>
  request<{ items: StockImport[]; total: number; page: number; pageSize: number }>('GET', `/stock-imports?page=${page}&pageSize=20`)

export const resultCsvUrl = (id: number) => `/api/admin/stock-imports/${id}/result.csv`

/** Preview rows grouped into the products they make, in sheet order. */
export function groupPreview(rows: PreviewRow[]): { key: string; name: string; productId: number | null; rows: PreviewRow[] }[] {
  const groups = new Map<string, { key: string; name: string; productId: number | null; rows: PreviewRow[] }>()
  for (const r of rows) {
    const g = groups.get(r.group) ?? { key: r.group, name: r.productName ?? r.name, productId: r.productId, rows: [] }
    if (g.productId === null && r.productId !== null) {
      g.productId = r.productId
      g.name = r.productName ?? g.name
    }
    g.rows.push(r)
    groups.set(r.group, g)
  }
  return [...groups.values()]
}

export const KIND_LABEL: Record<RowKind, string> = { NEW_PRODUCT: 'New product', NEW_SIZE: 'New size', MATCH: 'Existing size', ERROR: 'Skipped' }
