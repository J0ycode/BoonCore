import { describe, expect, it } from 'vitest'
import {
  dateStyles,
  excelSerialDate,
  groupPreview,
  isDateFormat,
  mapHeaders,
  MAX_ROWS,
  parseCsv,
  readXlsx,
  tableToRows,
  templateCsv,
  type PreviewRow,
} from './stockImport.ts'

/** A tiny ZIP writer for test workbooks: deflated entries when `deflate`, else stored. */
async function zip(files: Record<string, string>, deflate: boolean): Promise<ArrayBuffer> {
  const enc = new TextEncoder()
  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  for (const [name, text] of Object.entries(files)) {
    const raw = enc.encode(text)
    const data = deflate
      ? new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer())
      : raw
    const nameBytes = enc.encode(name)
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true)
    local.setUint16(8, deflate ? 8 : 0, true)
    local.setUint32(18, data.length, true)
    local.setUint32(22, raw.length, true)
    local.setUint16(26, nameBytes.length, true)
    const head = new DataView(new ArrayBuffer(46))
    head.setUint32(0, 0x02014b50, true)
    head.setUint16(10, deflate ? 8 : 0, true)
    head.setUint32(20, data.length, true)
    head.setUint32(24, raw.length, true)
    head.setUint16(28, nameBytes.length, true)
    head.setUint32(42, offset, true)
    parts.push(new Uint8Array(local.buffer), nameBytes, data)
    central.push(new Uint8Array(head.buffer), nameBytes)
    offset += 30 + nameBytes.length + data.length
  }
  const size = central.reduce((n, p) => n + p.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, Object.keys(files).length, true)
  end.setUint16(10, Object.keys(files).length, true)
  end.setUint32(12, size, true)
  end.setUint32(16, offset, true)
  const all = [...parts, ...central, new Uint8Array(end.buffer)]
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0))
  let p = 0
  for (const part of all) {
    out.set(part, p)
    p += part.length
  }
  return out.buffer
}

const workbook = {
  'xl/workbook.xml': '<workbook><sheets><sheet name="Stock" sheetId="1" r:id="rId1"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>',
  'xl/sharedStrings.xml': '<sst><si><t>Item Name</t></si><si><t>M.R.P</t></si><si><t>Qty</t></si><si><r><t>Romper </t></r><r><t>&amp; Cap</t></r></si></sst>',
  'xl/worksheets/sheet1.xml':
    '<worksheet><sheetData>' +
    '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="inlineStr"><is><t>Bar code</t></is></c></row>' +
    '<row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2"><v>499.99999999999994</v></c><c r="C2"><v>6</v></c><c r="D2"><v>8.90123456789E+12</v></c></row>' +
    '<row r="4"><c r="A4" t="inlineStr"><is><t>Bib</t></is></c><c r="C4"><v>2</v></c></row>' +
    '</sheetData></worksheet>',
}

describe('header aliases', () => {
  it('maps common header names without case, spaces or dots', () => {
    const { columns, missing, ignored } = mapHeaders(['Product Name', ' M.R.P ', 'Selling price', 'QUANTITY', 'Dealer', 'Supplied by', 'Colour', 'Remarks', 'Whatever'])
    expect(columns).toEqual(['name', 'mrp', 'price', 'qty', 'supplier', null, 'colour', 'notes', null])
    expect(missing).toEqual([])
    expect(ignored).toEqual(['Supplied by', 'Whatever'])
  })

  it.each([
    ['Item', 'name'],
    ['Qty', 'qty'],
    ['Stock', 'qty'],
    ['Rate', 'price'],
    ['MRP', 'mrp'],
    ['Vendor', 'supplier'],
    ['Distributor', 'supplier'],
    ['Party', 'supplier'],
    ['Pur Price', 'cost'],
    ['Purchase rate', 'cost'],
    ['PP', 'cost'],
    ['Cost price', 'cost'],
    ['Added on', 'date'],
    ['Stocked on', 'date'],
    ['Date added', 'date'],
    ['Parent category', 'parent'],
    ['Department', 'parent'],
    ['Group', 'parent'],
  ])('reads "%s" as %s', (header, key) => {
    expect(mapHeaders([header]).columns[0]).toBe(key)
  })

  it('ignores the purchase price column for roles that may not see it', () => {
    expect(mapHeaders(['Item', 'Pur Price'], false)).toMatchObject({ columns: ['name', null], ignored: ['Pur Price'] })
    expect(templateCsv(false).split('\r\n')[0]).not.toMatch(/cost/)
    expect(templateCsv(true).split('\r\n')[0]).toMatch(/,cost,/)
  })

  it('lists the required columns that are missing', () => {
    const { error, missing } = tableToRows([['Item', 'Size'], ['Romper', 'S']])
    expect(missing).toEqual(['mrp', 'qty'])
    expect(error).toMatch(/Missing columns: mrp, qty/)
  })
})

describe('CSV', () => {
  it('reads quotes, commas inside quotes, CRLF, a BOM and blank lines', () => {
    const table = parseCsv('﻿name,mrp,qty,notes\r\n"Romper, white",499,3,"say ""hi"""\r\n\r\nBib,99,1,\n')
    const { rows, error } = tableToRows(table)
    expect(error).toBeNull()
    expect(rows).toEqual([
      { row: 2, name: 'Romper, white', mrp: '499', qty: '3', notes: 'say "hi"' },
      { row: 4, name: 'Bib', mrp: '99', qty: '1' },
    ])
  })

  it('detects semicolon sheets', () => {
    expect(parseCsv('name;mrp;qty\nCap;199;2')).toEqual([['name', 'mrp', 'qty'], ['Cap', '199', '2']])
  })

  it('parses the template it offers', () => {
    const { rows, error } = tableToRows(parseCsv(templateCsv(true)))
    expect(error).toBeNull()
    expect(rows).toHaveLength(3)
    expect(rows[0]).toMatchObject({
      name: 'Cotton Romper',
      parent: 'Baby Clothing',
      category: 'Rompers',
      size: '0-3 M',
      supplier: 'Little Steps Traders',
      qty: '6',
      cost: '250',
      date: '08/01/2021',
    })
  })

  it('refuses more than 5,000 rows', () => {
    const table = [['name', 'mrp', 'qty'], ...Array.from({ length: MAX_ROWS + 1 }, () => ['Cap', '1', '1'])]
    expect(tableToRows(table).error).toMatch(/most one import takes is 5,000/)
  })
})

describe('xlsx', () => {
  it.each([false, true])('reads the first worksheet (deflated: %s)', async (deflate) => {
    const table = await readXlsx(await zip(workbook, deflate))
    const { rows, error } = tableToRows(table)
    expect(error).toBeNull()
    expect(rows).toEqual([
      { row: 2, name: 'Romper & Cap', mrp: '499.99999999999994', qty: '6', barcode: '8901234567890' },
      { row: 4, name: 'Bib', qty: '2' },
    ])
  })

  it('turns date-formatted number cells into dates and leaves other numbers alone', async () => {
    const book = {
      ...workbook,
      'xl/styles.xml':
        '<styleSheet><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy;@"/></numFmts>' +
        '<cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="14"/></cellXfs></styleSheet>',
      'xl/worksheets/sheet1.xml':
        '<worksheet><sheetData>' +
        '<row r="1"><c r="A1" t="inlineStr"><is><t>Item</t></is></c><c r="B1" t="inlineStr"><is><t>MRP</t></is></c><c r="C1" t="inlineStr"><is><t>Qty</t></is></c><c r="D1" t="inlineStr"><is><t>Added on</t></is></c></row>' +
        '<row r="2"><c r="A2" t="inlineStr"><is><t>Bib</t></is></c><c r="B2" s="0"><v>99</v></c><c r="C2"><v>3</v></c><c r="D2" s="1"><v>44204</v></c></row>' +
        '<row r="3"><c r="A3" t="inlineStr"><is><t>Cap</t></is></c><c r="B3"><v>150</v></c><c r="C3"><v>1</v></c><c r="D3" s="2"><v>45292.5</v></c></row>' +
        '</sheetData></worksheet>',
    }
    const { rows } = tableToRows(await readXlsx(await zip(book, true)))
    expect(rows).toEqual([
      { row: 2, name: 'Bib', mrp: '99', qty: '3', date: '2021-01-08' },
      { row: 3, name: 'Cap', mrp: '150', qty: '1', date: '2024-01-01' },
    ])
  })

  it('knows which number formats are dates', () => {
    expect(isDateFormat('dd/mm/yyyy')).toBe(true)
    expect(isDateFormat('[$-409]d-mmm-yy;@')).toBe(true)
    expect(isDateFormat('#,##0.00')).toBe(false)
    expect(isDateFormat('"Rs" 0.00')).toBe(false)
    expect(dateStyles('<cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="4"/></cellXfs>')).toEqual([false, true, false])
    expect(excelSerialDate(44204)).toBe('2021-01-08')
    expect(excelSerialDate(10)).toBeNull()
  })

  it('says when the file is not a workbook', async () => {
    await expect(readXlsx(new TextEncoder().encode('not a zip at all, just some text here').buffer as ArrayBuffer)).rejects.toThrow(/not a valid .xlsx/)
  })
})

describe('grouping', () => {
  const row = (r: Partial<PreviewRow>): PreviewRow =>
    ({ row: 2, group: 'g', name: 'x', productId: null, productName: null, kind: 'NEW_PRODUCT', errors: [], warnings: [], ...r }) as PreviewRow

  it('groups rows by product in sheet order and takes the matched product name', () => {
    const groups = groupPreview([
      row({ row: 2, group: 'romper|', name: 'romper', kind: 'NEW_SIZE' }),
      row({ row: 3, group: 'bib|', name: 'Bib' }),
      row({ row: 4, group: 'romper|', name: 'ROMPER', kind: 'MATCH', productId: 7, productName: 'Romper' }),
    ])
    expect(groups.map((g) => [g.name, g.productId, g.rows.map((r) => r.row)])).toEqual([
      ['Romper', 7, [2, 4]],
      ['Bib', null, [3]],
    ])
  })
})
