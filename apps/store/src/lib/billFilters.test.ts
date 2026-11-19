import { describe, expect, it } from 'vitest'
import {
  activeFilterCount,
  apiQuery,
  breadcrumbs,
  clearFilters,
  emptyFilters,
  filterChips,
  filtersToParams,
  parseFilters,
  parseView,
  withFilters,
  type BillFilters,
} from './billFilters.ts'

const everything: BillFilters = {
  q: 'GBT/1045',
  status: ['DRAFT', 'DISCARDED'],
  read: ['failed'],
  supplier: [3, 7],
  location: [1],
  uploadedBy: [4],
  verifiedBy: [5],
  folder: [9],
  billFrom: '2026-04-01',
  billTo: '2026-04-30',
  upFrom: '2026-05-01',
  upTo: '2026-05-31',
  min: 1000,
  max: 2500.5,
  source: 'file',
  product: 'swaddle',
  duplicate: true,
  year: 2026,
  month: 4,
  sort: 'total',
  dir: 'asc',
  page: 3,
}

describe('bill filters <-> URL', () => {
  it('round-trips every filter through the query string', () => {
    const query = filtersToParams(everything).toString()
    expect(parseFilters(new URLSearchParams(query))).toEqual(everything)
  })

  it('leaves defaults out of the URL', () => {
    expect(filtersToParams(emptyFilters()).toString()).toBe('')
    expect(parseFilters(new URLSearchParams(''))).toEqual(emptyFilters())
  })

  it('accepts repeated keys and comma lists, dropping junk', () => {
    const f = parseFilters(new URLSearchParams('supplier=3,abc&supplier=7&supplier=3&status=DRAFT,NOPE&read=failed,x&billFrom=2026-13-45&min=-5&max=abc&year=1999&month=4&sort=price&dir=up&page=0&duplicate=maybe&source=fax'))
    expect(f).toEqual({ ...emptyFilters(), supplier: [3, 7], status: ['DRAFT'], read: ['failed'] })
  })

  it('ignores a month without a year', () => {
    expect(parseFilters(new URLSearchParams('month=4')).month).toBeUndefined()
  })

  it('reads and writes the browse view and layout', () => {
    expect(parseView(new URLSearchParams('browse=supplier&layout=grid'))).toEqual({ browse: 'supplier', layout: 'grid' })
    expect(parseView(new URLSearchParams('browse=nope'))).toEqual({ browse: 'all', layout: 'list' })
    expect(filtersToParams(emptyFilters(), { browse: 'date', layout: 'grid' }).toString()).toBe('browse=date&layout=grid')
  })

  it('builds the API query with amounts in paise', () => {
    const q = new URLSearchParams(apiQuery({ ...emptyFilters(), min: 1000, max: 2500.5, supplier: [3, 7] }, 25).slice(1))
    expect(Object.fromEntries(q)).toEqual({ supplier: '3,7', minTotal: '100000', maxTotal: '250050', pageSize: '25' })
    expect(apiQuery(emptyFilters())).toBe('')
  })

  it('goes back to page 1 on any change, and clears all but the sort', () => {
    expect(withFilters(everything, { status: [] }).page).toBe(1)
    expect(withFilters(everything, { year: undefined }).month).toBeUndefined()
    expect(clearFilters(everything)).toEqual({ ...emptyFilters(), sort: 'total', dir: 'asc' })
  })

  it('counts applied filters for the phone badge, ranges once and search not at all', () => {
    expect(activeFilterCount(emptyFilters())).toBe(0)
    expect(activeFilterCount({ ...emptyFilters(), q: 'x' })).toBe(0)
    expect(activeFilterCount(everything)).toBe(14)
  })
})

describe('filter chips', () => {
  const names = {
    suppliers: new Map([
      [3, 'Lotus Baby Wear'],
      [7, 'Kochi Toys'],
    ]),
    locations: new Map([[1, 'Store room']]),
    people: new Map([
      [4, 'Anu'],
      [5, 'Joy'],
    ]),
    folders: new Map([[9, 'GST filing 2026-27']]),
  }

  it('labels every applied value', () => {
    expect(filterChips(everything, names).map((c) => c.label)).toEqual([
      'Search: GBT/1045',
      'Folder: GST filing 2026-27',
      'Supplier: Lotus Baby Wear',
      'Supplier: Kochi Toys',
      'Location: Store room',
      'Uploaded by: Anu',
      'Verified by: Joy',
      'Status: Saved',
      'Status: Discarded',
      'Reading: Not read',
      'Month: April 2026',
      'Bill date: 1 Apr 2026 – 30 Apr 2026',
      'Uploaded: 1 May 2026 – 31 May 2026',
      'Total: ₹1,000 – ₹2,500.50',
      'Has a photo or PDF',
      'Product: swaddle',
      'Flagged as duplicate',
    ])
  })

  it('labels open-ended ranges and unknown ids', () => {
    const f = { ...emptyFilters(), supplier: [42], billFrom: '2026-04-01', max: 500, year: 2025, duplicate: false, source: 'manual' as const }
    expect(filterChips(f).map((c) => c.label)).toEqual(['Supplier: #42', 'Year: 2025', 'Bill date: from 1 Apr 2026', 'Total: up to ₹500', 'Typed in by hand', 'Not flagged as duplicate'])
  })

  it('removes just one value when a chip is dismissed', () => {
    const chip = filterChips(everything, names).find((c) => c.key === 'supplier:3')!
    expect(chip.next.supplier).toEqual([7])
    expect(chip.next.page).toBe(1)
    expect(chip.next.status).toEqual(everything.status)
  })
})

describe('breadcrumbs', () => {
  it('follows the browse view and the selected folder', () => {
    const names = { suppliers: new Map([[3, 'Lotus']]) }
    expect(breadcrumbs({ browse: 'all', layout: 'list' }, emptyFilters()).map((c) => c.label)).toEqual(['All bills'])
    const supplier = breadcrumbs({ browse: 'supplier', layout: 'list' }, { ...emptyFilters(), supplier: [3] }, names)
    expect(supplier.map((c) => c.label)).toEqual(['All bills', 'By supplier', 'Lotus'])
    expect(supplier[1].next?.filters.supplier).toEqual([])
    expect(supplier[2].next).toBeNull()
    const month = breadcrumbs({ browse: 'date', layout: 'grid' }, { ...emptyFilters(), year: 2026, month: 4 })
    expect(month.map((c) => c.label)).toEqual(['All bills', 'By month', '2026', 'April'])
    expect(month[2].next?.filters).toMatchObject({ year: 2026 })
    expect(month[2].next?.filters.month).toBeUndefined()
  })
})
