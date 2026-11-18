import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useState, type ChangeEvent } from 'react'
import { Badge, Banner, Button, ButtonLink, Card, CardSection, ErrorState, Field, LoadingState, Page, ResponsiveTable, Select, StatCard, StatGrid, type BadgeTone, type Column } from '@boon/ui'
import { fetchMe, meQueryKey } from '../../lib/api.ts'
import { formatDateTime, formatPaise } from '../../lib/format.ts'
import { fetchLocations, locationsQueryKey } from '../../lib/inventory.ts'
import { categoriesQueryKey, fetchCategories, productsQueryKey } from '../../lib/products.ts'
import {
  commitImport,
  fetchImports,
  groupPreview,
  KIND_LABEL,
  MAX_FILE_BYTES,
  MAX_ROWS,
  previewImport,
  readSheet,
  resultCsvUrl,
  stockImportsQueryKey,
  templateCsv,
  type ImportMode,
  type ImportRow,
  type PreviewRow,
  type RowKind,
  type StockImport,
} from '../../lib/stockImport.ts'
import { errorMessage } from '../inventory/shared.tsx'

const KIND_TONE: Record<RowKind, BadgeTone> = { NEW_PRODUCT: 'success', NEW_SIZE: 'info', MATCH: 'neutral', ERROR: 'critical' }
const SHOP_CODE = 'BOON'
const n = (v: number) => v.toLocaleString('en-IN')

type Sheet = { fileName: string; rows: ImportRow[]; ignored: string[] }

function downloadTemplate(withCost: boolean) {
  const url = URL.createObjectURL(new Blob([templateCsv(withCost)], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = 'boon-stock-import-template.csv'
  a.click()
  URL.revokeObjectURL(url)
}

/** What happens to a row's stock, in words. */
function stockChange(r: PreviewRow, mode: ImportMode) {
  if (r.kind === 'ERROR') return '—'
  if (r.kind !== 'MATCH') return `${n(r.newQty)} (opening stock)`
  if (mode === 'ADD') return `${n(r.currentQty)} + ${n(r.qty ?? 0)} = ${n(r.newQty)}`
  return r.delta === 0 ? `${n(r.newQty)} (no change)` : `${n(r.currentQty)} → ${n(r.newQty)}`
}

function Notes({ r }: { r: PreviewRow }) {
  if (!r.errors.length && !r.warnings.length && !r.newSupplier) return null
  return (
    <ul className="space-y-0.5 text-xs">
      {r.errors.map((e) => <li key={`e-${e}`} className="text-critical">{e}</li>)}
      {r.warnings.map((w) => <li key={`w-${w}`} className="text-ink/70">{w}</li>)}
      {r.newSupplier && <li className="text-ink/70">New supplier: {r.supplier}</li>}
    </ul>
  )
}

/** Purchase price cell: what the size will have after the import (owner/developer only). */
function costText(r: PreviewRow) {
  if (r.kind === 'ERROR') return '—'
  if (r.setCost && r.costPrice != null) return r.currentCostPrice != null ? `${formatPaise(r.currentCostPrice)} → ${formatPaise(r.costPrice)}` : formatPaise(r.costPrice)
  return r.currentCostPrice != null ? `${formatPaise(r.currentCostPrice)} (kept)` : '—'
}

const previewColumns = (mode: ImportMode, withCost: boolean): Column<PreviewRow>[] => [
  { id: 'row', header: 'Row', numeric: true, cell: (r) => r.row },
  { id: 'kind', header: 'Result', cell: (r) => <Badge tone={KIND_TONE[r.kind]}>{KIND_LABEL[r.kind]}</Badge> },
  {
    id: 'item',
    header: 'Product · size',
    cell: (r) => (
      <div className="min-w-0">
        <p className="font-medium">{r.productName ?? (r.name || '(no name)')} · {r.label}</p>
        <p className="text-xs text-ink/60">
          {[
            r.matchedBy && `matched by ${r.matchedBy}`,
            r.category && `category ${r.category}${r.newCategory ? ' (new)' : ''}`,
            r.supplier && `supplier ${r.supplier}`,
            r.stockedSince && r.setDate && `in stock since ${r.stockedSince}`,
          ].filter(Boolean).join(' · ')}
        </p>
      </div>
    ),
  },
  { id: 'mrp', header: 'MRP / price', numeric: true, cell: (r) => (r.mrp === null ? '—' : `${formatPaise(r.mrp)} / ${formatPaise(r.price ?? r.mrp)}`) },
  ...(withCost ? [{ id: 'cost', header: 'Purchase price', numeric: true, cell: costText } satisfies Column<PreviewRow>] : []),
  { id: 'stock', header: 'Stock at shop', numeric: true, cell: (r) => stockChange(r, mode) },
  { id: 'notes', header: 'Notes', cell: (r) => <Notes r={r} /> },
]

const historyColumns: Column<StockImport>[] = [
  { id: 'when', header: 'When', cell: (i) => formatDateTime(i.createdAt) },
  { id: 'file', header: 'File', cell: (i) => <span className="break-all">{i.fileName}</span> },
  { id: 'where', header: 'Location', cell: (i) => i.location.name },
  { id: 'by', header: 'By', cell: (i) => i.user?.name ?? '—' },
  { id: 'counts', header: 'Products / sizes / updated', numeric: true, cell: (i) => `${n(i.newProducts)} / ${n(i.newSizes)} / ${n(i.matched)}` },
  { id: 'pieces', header: 'Pieces', numeric: true, cell: (i) => n(i.pieces) },
  { id: 'skipped', header: 'Skipped', numeric: true, cell: (i) => n(i.skipped) },
]

function ImportHistory() {
  const [page, setPage] = useState(1)
  const imports = useQuery({ queryKey: [...stockImportsQueryKey, page], queryFn: () => fetchImports(page) })
  const data = imports.data
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1
  return (
    <Card flush>
      <div className="border-b border-line p-4">
        <h2 className="text-base font-semibold">Imports</h2>
      </div>
      <ResponsiveTable
        label="Stock imports"
        rows={data?.items}
        rowKey={(i) => i.id}
        columns={historyColumns}
        card={{
          primary: (i) => i.fileName,
          secondary: (i) => `${formatDateTime(i.createdAt)} · ${i.location.name} · ${i.user?.name ?? '—'}`,
          trailing: (i) => `${n(i.pieces)} pcs`,
        }}
        rowActions={(i) => (
          <span className="flex flex-wrap gap-2">
            <a className="text-sm font-medium text-primary underline-offset-2 hover:underline focus-visible:underline" href={resultCsvUrl(i.id)} download>
              Download result CSV
            </a>
            {i.status === 'DONE' && (
              <ButtonLink to={`/labels?import=${i.id}`} size="sm" variant="secondary">Print labels</ButtonLink>
            )}
            {i.status === 'RUNNING' && <Badge tone="warning">Not finished</Badge>}
          </span>
        )}
        loading={imports.isPending}
        error={imports.isError}
        onRetry={() => imports.refetch()}
        empty={<p className="p-6 text-center text-sm text-ink/60">No imports yet.</p>}
        stale={imports.isPlaceholderData}
      />
      {pages > 1 && (
        <div className="flex items-center justify-between border-t border-line p-3 text-sm">
          <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Newer</Button>
          <span>Page {page} of {pages}</span>
          <Button variant="secondary" size="sm" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Older</Button>
        </div>
      )}
    </Card>
  )
}

/** Store "Import stock": a CSV or Excel sheet of the shop's stock becomes products, sizes and opening stock. */
export function ImportStockPage() {
  const queryClient = useQueryClient()
  const fileId = useId()
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe })
  // Purchase prices are owner/developer only; the API ignores and hides them for everyone else too.
  const withCost = me.data?.role === 'OWNER' || me.data?.role === 'DEVELOPER'
  const [updateCost, setUpdateCost] = useState(false)
  const categories = useQuery({ queryKey: categoriesQueryKey, queryFn: fetchCategories, staleTime: 60_000 })
  // Main (top-level) category for new products whose rows name none. The import never creates a main category.
  const [defaultParentId, setDefaultParentId] = useState<number | null>(null)
  const locations = useQuery({ queryKey: locationsQueryKey, queryFn: fetchLocations })
  const physical = (locations.data ?? []).filter((l) => l.active && l.type !== 'ONLINE')
  const [chosenLocation, setChosenLocation] = useState<number | null>(null)
  const locationId = chosenLocation ?? physical.find((l) => l.code === SHOP_CODE)?.id ?? physical[0]?.id ?? null
  const [mode, setMode] = useState<ImportMode>('SET')
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const [readError, setReadError] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const [show, setShow] = useState<'all' | 'problems'>('all')
  // One id per previewed sheet + shop + mode: a double click or a retry after a dropped connection imports once.
  const [importId, setImportId] = useState(() => crypto.randomUUID())

  const preview = useQuery({
    queryKey: [...stockImportsQueryKey, 'preview', importId],
    queryFn: () => previewImport({ locationId: locationId!, mode, updateCost, defaultParentId, rows: sheet!.rows }),
    enabled: Boolean(sheet && locationId),
    staleTime: Infinity,
    retry: false,
  })
  const commit = useMutation({
    mutationFn: () => commitImport({ importId, fileName: sheet!.fileName, locationId: locationId!, mode, updateCost, defaultParentId, rows: sheet!.rows }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: stockImportsQueryKey })
      void queryClient.invalidateQueries({ queryKey: productsQueryKey })
    },
  })

  const restart = (next: { sheet?: Sheet | null; locationId?: number; mode?: ImportMode; updateCost?: boolean; defaultParentId?: number | null }) => {
    if (next.sheet !== undefined) setSheet(next.sheet)
    if (next.defaultParentId !== undefined) setDefaultParentId(next.defaultParentId)
    if (next.updateCost !== undefined) setUpdateCost(next.updateCost)
    if (next.locationId !== undefined) setChosenLocation(next.locationId)
    if (next.mode !== undefined) setMode(next.mode)
    setImportId(crypto.randomUUID())
    commit.reset()
  }

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setReading(true)
    setReadError(null)
    const result = await readSheet(file, withCost)
    setReading(false)
    if (result.error) {
      setReadError(result.error)
      restart({ sheet: null })
      return
    }
    restart({ sheet: { fileName: file.name, rows: result.rows, ignored: result.ignored } })
  }

  if (locations.isPending || me.isPending) return <LoadingState label="Loading…" />
  if (locations.isError) return <ErrorState message="Locations could not be loaded." onRetry={() => locations.refetch()} />
  if (me.isError) return <ErrorState onRetry={() => me.refetch()} />

  const summary = preview.data?.summary
  const rows = preview.data?.rows ?? []
  const shown = show === 'problems' ? rows.filter((r) => r.errors.length || r.warnings.length) : rows
  const groups = groupPreview(rows)
  const done = commit.data
  const valid = summary ? summary.rows - summary.errorRows : 0
  const where = physical.find((l) => l.id === locationId)?.name ?? 'the shop'

  return (
    <Page
      title="Import stock"
      subtitle="Load the shop's stock from a CSV or Excel sheet as opening stock. Nothing is saved until you press Import."
      backTo="/products"
      backLabel="Products"
      primaryAction={<Button variant="secondary" icon="download" onClick={() => downloadTemplate(withCost)}>Download template</Button>}
    >
      <Card>
        <CardSection>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <Field label="Location" help="Stock is counted at this shop or store room.">
              <Select value={locationId ?? ''} onChange={(e) => restart({ locationId: Number(e.target.value) })} disabled={commit.isPending}>
                {physical.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </Select>
            </Field>
            <Field label="Main category for rows without one" help="Their category is made under it (or “Others”). Main categories are never created.">
              <Select
                value={defaultParentId ?? ''}
                onChange={(e) => restart({ defaultParentId: e.target.value ? Number(e.target.value) : null })}
                disabled={commit.isPending || !categories.data}
              >
                <option value="">{categories.isError ? 'Could not load categories' : 'None: such rows are skipped'}</option>
                {categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
            <fieldset className="grid gap-1 text-sm">
              <legend className="mb-1 font-medium">Sizes that already exist</legend>
              <label className="flex min-h-11 items-center gap-2 sm:min-h-9">
                <input type="radio" name="mode" checked={mode === 'SET'} onChange={() => restart({ mode: 'SET' })} disabled={commit.isPending} />
                Set stock to the sheet count
              </label>
              <label className="flex min-h-11 items-center gap-2 sm:min-h-9">
                <input type="radio" name="mode" checked={mode === 'ADD'} onChange={() => restart({ mode: 'ADD' })} disabled={commit.isPending} />
                Add the sheet qty to current stock
              </label>
              {withCost && (
                <label className="flex min-h-11 items-center gap-2 sm:min-h-9">
                  <input type="checkbox" checked={updateCost} onChange={(e) => restart({ updateCost: e.target.checked })} disabled={commit.isPending} />
                  Update purchase price (otherwise only empty ones are filled)
                </label>
              )}
            </fieldset>
            <div className="grid gap-1 text-sm">
              <label htmlFor={fileId} className="font-medium">Sheet (.csv or .xlsx)</label>
              <input
                id={fileId}
                type="file"
                accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={(e) => void onFile(e)}
                disabled={commit.isPending || reading}
                className="text-sm file:mr-3 file:min-h-11 file:rounded-md file:border file:border-line-strong file:bg-surface file:px-3 file:font-medium focus-visible:outline-2 sm:file:min-h-9"
              />
              <p className="text-xs text-ink/60">
                Up to {n(MAX_ROWS)} rows and {MAX_FILE_BYTES / 1024 / 1024} MB. Name, qty and MRP (or selling price) are required. A title row
                above the column names is fine.
              </p>
            </div>
          </div>
        </CardSection>
      </Card>

      <div aria-live="polite" className="space-y-stack">
        {reading && <LoadingState label="Reading the sheet…" />}
        {readError && <Banner tone="critical" title="The sheet could not be used">{readError}</Banner>}
        {sheet && sheet.ignored.length > 0 && <Banner tone="info">Columns not used: {sheet.ignored.join(', ')}.</Banner>}
        {preview.isFetching && <LoadingState label="Checking the rows…" />}
        {preview.isError && <ErrorState message={errorMessage(preview.error, 'The sheet could not be checked.')} onRetry={() => preview.refetch()} />}
      </div>

      {done && (
        <Banner tone="success" title={done.replayed ? 'This sheet was already imported' : 'Import finished'}>
          <p>{done.summary}. {done.import.skipped > 0 && `${n(done.import.skipped)} rows were skipped.`}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <ButtonLink to={`/labels?import=${done.import.id}`} variant="primary" size="sm">Print labels for these items</ButtonLink>
            <a className="inline-flex min-h-9 items-center text-sm font-medium underline" href={resultCsvUrl(done.import.id)} download>Download result CSV</a>
            <Button variant="secondary" size="sm" onClick={() => restart({ sheet: null })}>Import another sheet</Button>
          </div>
        </Banner>
      )}

      {summary && sheet && !done && (
        <>
          <StatGrid>
            <StatCard label="New products" value={n(summary.newProducts)} hint={`${n(groups.length)} products in the sheet`} />
            <StatCard label="New sizes" value={n(summary.newSizes)} />
            <StatCard label="Existing sizes" value={n(summary.matched)} hint={mode === 'SET' ? 'stock set to the count' : 'qty added'} />
            <StatCard label="Pieces" value={n(summary.pieces)} hint={`${n(summary.errorRows)} rows skipped`} />
          </StatGrid>
          {(summary.newCategories.length > 0 || summary.newSuppliers.length > 0) && (
            <Banner tone="info">
              {summary.newCategories.length > 0 && <p>New categories: {summary.newCategories.join(', ')}.</p>}
              {summary.newSuppliers.length > 0 && <p>New suppliers: {summary.newSuppliers.join(', ')}.</p>}
            </Banner>
          )}
          {summary.errorRows > 0 && (
            <Banner tone="warning">
              {n(summary.errorRows)} rows have errors and will be skipped. Fix them in the sheet and choose the file again, or import the {n(valid)} good rows now.
            </Banner>
          )}
          <Card flush>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4">
              <h2 className="text-base font-semibold">{sheet.fileName}: {n(summary.rows)} rows</h2>
              <label className="flex items-center gap-2 text-sm">
                <span>Show</span>
                <Select value={show} onChange={(e) => setShow(e.target.value as 'all' | 'problems')}>
                  <option value="all">All rows</option>
                  <option value="problems">Errors and warnings ({n(rows.filter((r) => r.errors.length || r.warnings.length).length)})</option>
                </Select>
              </label>
            </div>
            <ResponsiveTable
              label="Rows to import"
              rows={shown}
              rowKey={(r) => r.row}
              columns={previewColumns(mode, withCost)}
              card={{
                primary: (r) => `${r.row}. ${r.productName ?? (r.name || '(no name)')} · ${r.label}`,
                secondary: (r) => (
                  <>
                    <span>
                      {stockChange(r, mode)}
                      {r.mrp !== null && ` · MRP ${formatPaise(r.mrp)}`}
                      {withCost && r.kind !== 'ERROR' && ` · cost ${costText(r)}`}
                    </span>
                    {r.category && <span className="block">{r.category}{r.newCategory ? ' (new)' : ''}</span>}
                    <Notes r={r} />
                  </>
                ),
                trailing: (r) => <Badge tone={KIND_TONE[r.kind]}>{KIND_LABEL[r.kind]}</Badge>,
              }}
              empty={<p className="p-6 text-center text-sm text-ink/60">No rows with errors or warnings.</p>}
              maxHeight="70vh"
            />
          </Card>
          {commit.isError && <Banner tone="critical">{errorMessage(commit.error, 'The import failed. Press Import again: rows already saved are not added twice.')}</Banner>}
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" disabled={valid === 0} loading={commit.isPending} loadingLabel="Importing…" onClick={() => commit.mutate()}>
              Import {n(valid)} rows into {where}
            </Button>
            <Button variant="secondary" disabled={commit.isPending} onClick={() => restart({ sheet: null })}>Cancel</Button>
          </div>
        </>
      )}

      <ImportHistory />
    </Page>
  )
}
