import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState, type DragEvent, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { Badge, Banner, Button, ButtonLink, Card, EmptyState, ErrorState, LoadingState, Page, Pagination, type BadgeTone } from '@boon/ui'
import { formatDateTime, formatPaise } from '../../lib/format.ts'
import {
  ACCEPTED_BILL_TYPES,
  fetchBills,
  isReading,
  MAX_BILL_FILES,
  MAX_BILL_MB,
  purchasesQueryKey,
  STATUS_LABEL,
  uploadBill,
  createManualBill,
  uploadProblems,
  type BillListItem,
  type BillStatus,
} from '../../lib/purchases.ts'
import { errorMessage, fieldClass, nextParams } from '../inventory/shared.tsx'

const PAGE_SIZE = 25
const STATUSES: BillStatus[] = ['DRAFT', 'VERIFIED', 'DISCARDED']
const statusTone: Record<BillStatus, BadgeTone> = { DRAFT: 'attention', VERIFIED: 'success', DISCARDED: 'neutral' }
const formatDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—')

export function BillStatusBadge({ bill }: { bill: Pick<BillListItem, 'status' | 'extractStatus'> }) {
  if (bill.status === 'DRAFT' && isReading(bill.extractStatus)) return <Badge tone="info">Reading bill…</Badge>
  if (bill.status === 'DRAFT' && bill.extractStatus === 'FAILED') return <Badge tone="warning">Draft · not read</Badge>
  return <Badge tone={statusTone[bill.status]}>{STATUS_LABEL[bill.status]}</Badge>
}

/** Drag-drop, file picker and phone camera. Uploads, then opens the draft (which shows "Reading bill…"). */
function UploadPanel() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const pickRef = useRef<HTMLInputElement>(null)
  const cameraRef = useRef<HTMLInputElement>(null)
  const [files, setFiles] = useState<File[]>([])
  const [dragging, setDragging] = useState(false)
  const problems = files.length ? uploadProblems(files) : []
  const upload = useMutation({
    mutationFn: () => uploadBill(files),
    onSuccess: ({ bill }) => {
      void queryClient.invalidateQueries({ queryKey: purchasesQueryKey })
      navigate(`/purchase-bills/${bill.id}`)
    },
  })
  const manual = useMutation({
    mutationFn: createManualBill,
    onSuccess: ({ bill }) => {
      void queryClient.invalidateQueries({ queryKey: purchasesQueryKey })
      navigate(`/purchase-bills/${bill.id}`)
    },
  })
  const add = (list: FileList | null) => {
    if (list?.length) setFiles((prev) => [...prev, ...Array.from(list)])
  }
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragging(false)
    add(e.dataTransfer.files)
  }
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (!problems.length && files.length) upload.mutate()
  }

  return (
    <Card title="Upload a bill" subtitle={`Photos (JPG, PNG, WebP, HEIC) or PDF, up to ${MAX_BILL_FILES} pages, ${MAX_BILL_MB} MB each. Pages of one bill go together.`}>
      <form onSubmit={onSubmit} className="grid gap-3">
        <div
          onDragOver={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={`flex flex-col items-center gap-3 rounded-lg border-2 border-dashed px-4 py-8 text-center transition-colors ${dragging ? 'border-indigo bg-indigo-50' : 'border-line-strong bg-mist/40'}`}
        >
          <p className="text-sm text-ink/70">Drop the bill here, or</p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button onClick={() => pickRef.current?.click()}>Choose files</Button>
            <Button onClick={() => cameraRef.current?.click()} className="sm:hidden">Take photo</Button>
          </div>
          <input ref={pickRef} type="file" multiple accept={ACCEPTED_BILL_TYPES} className="sr-only" tabIndex={-1} aria-label="Choose bill files" onChange={(e) => add(e.target.files)} />
          <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-label="Take a photo of the bill" onChange={(e) => add(e.target.files)} />
        </div>
        {files.length > 0 && (
          <ul className="grid gap-1 text-sm" aria-label="Chosen pages">
            {files.map((f, i) => (
              <li key={`${f.name}-${f.size}-${f.lastModified}`} className="flex items-center justify-between gap-2 rounded border border-line px-3 py-1.5">
                <span className="truncate">Page {i + 1}: {f.name}</span>
                <span className="flex items-center gap-2 text-ink/60">
                  {(f.size / 1024 / 1024).toFixed(1)} MB
                  <Button variant="plain" size="sm" onClick={() => setFiles((prev) => prev.filter((_, k) => k !== i))}>Remove</Button>
                </span>
              </li>
            ))}
          </ul>
        )}
        {problems.length > 0 && (
          <Banner tone="warning">
            <ul className="list-disc pl-4">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
          </Banner>
        )}
        {upload.isError && <Banner tone="critical">{errorMessage(upload.error, 'The bill could not be uploaded. Try again.')}</Banner>}
        {manual.isError && <Banner tone="critical">{errorMessage(manual.error, 'Could not start a new bill. Try again.')}</Banner>}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" variant="primary" disabled={!files.length || problems.length > 0} loading={upload.isPending} loadingLabel="Uploading…">
            Upload and read bill
          </Button>
          <span className="text-sm text-ink/60">or</span>
          <Button onClick={() => manual.mutate()} loading={manual.isPending} loadingLabel="Starting…" disabled={upload.isPending}>
            Enter bill manually
          </Button>
        </div>
      </form>
    </Card>
  )
}

export function PurchaseBillsPage() {
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const status = STATUSES.find((s) => s === params.get('status'))
  const page = Math.max(1, Number(params.get('page')) || 1)
  const filters = { q: q || undefined, status, page, pageSize: PAGE_SIZE }
  const bills = useQuery({
    queryKey: [...purchasesQueryKey, 'list', filters],
    queryFn: () => fetchBills(filters),
    placeholderData: keepPreviousData,
    // Keeps "Reading bill…" rows current without a manual refresh.
    refetchInterval: (query) => (query.state.data?.items.some((b) => b.status === 'DRAFT' && isReading(b.extractStatus)) ? 3000 : false),
  })
  const update = (changes: Record<string, string | undefined>) => setParams(nextParams(params, changes))
  const onSearch = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    update({ q: String(new FormData(e.currentTarget).get('q') ?? '').trim() || undefined })
  }
  const data = bills.data
  const filtered = Boolean(q || status)

  return (
    <Page
      title="Purchase bills"
      subtitle="Upload a dealer's bill, check what was read, then add the stock."
      secondaryActions={<ButtonLink to="/purchase-bills/suppliers">Suppliers</ButtonLink>}
    >
      <div className="grid gap-6">
        <UploadPanel />
        <Card flush>
          <div className="flex flex-wrap items-end gap-3 border-b border-line p-4">
            <form role="search" onSubmit={onSearch} className="flex min-w-64 flex-1 gap-2">
              <label htmlFor="bill-search" className="sr-only">Search bills</label>
              <input id="bill-search" name="q" type="search" key={q} defaultValue={q} placeholder="Bill number or supplier" className={`${fieldClass} flex-1`} />
              <Button type="submit">Search</Button>
            </form>
            <label className="text-sm">
              <span className="sr-only">Status</span>
              <select className={fieldClass} value={status ?? ''} onChange={(e) => update({ status: e.target.value || undefined })}>
                <option value="">Any status</option>
                {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
              </select>
            </label>
          </div>
          {bills.isPending ? (
            <LoadingState label="Loading bills…" />
          ) : bills.isError ? (
            <ErrorState onRetry={() => bills.refetch()} />
          ) : data && data.items.length === 0 ? (
            <EmptyState heading={filtered ? 'No bills match these filters' : 'No purchase bills yet'} icon="receipt">
              {filtered ? 'Try a different search or clear the filters.' : 'Upload your first dealer bill above.'}
            </EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">Purchase bills</caption>
                <thead className="border-b border-line bg-mist/70 text-xs font-semibold text-ink/70">
                  <tr>
                    <th scope="col" className="px-4 py-2">Supplier</th>
                    <th scope="col" className="px-4 py-2">Bill no.</th>
                    <th scope="col" className="px-4 py-2">Date</th>
                    <th scope="col" className="px-4 py-2 text-right">Total</th>
                    <th scope="col" className="px-4 py-2 text-right">Lines</th>
                    <th scope="col" className="px-4 py-2">Status</th>
                    <th scope="col" className="px-4 py-2">Uploaded</th>
                  </tr>
                </thead>
                <tbody>
                  {data?.items.map((b) => (
                    <tr key={b.id} className="border-b border-ink/5 last:border-0 hover:bg-mist/60">
                      <td className="px-4 py-2">
                        <Link to={`/purchase-bills/${b.id}`} className="font-medium text-ink hover:underline">
                          {b.supplier?.name ?? `Bill #${b.id}`}
                        </Link>
                      </td>
                      <td className="px-4 py-2 text-ink/80">{b.billNumber ?? '—'}</td>
                      <td className="whitespace-nowrap px-4 py-2 text-ink/80">{formatDate(b.billDate)}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{b.total === null ? '—' : formatPaise(b.total)}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{b.itemCount}</td>
                      <td className="px-4 py-2"><BillStatusBadge bill={b} /></td>
                      <td className="whitespace-nowrap px-4 py-2 text-ink/70">{formatDateTime(b.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {data && <Pagination page={page} total={data.total} pageSize={data.pageSize} noun="bills" onPage={(p) => update({ page: String(p) })} />}
        </Card>
      </div>
    </Page>
  )
}
