import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import {
  Badge,
  Banner,
  Button,
  Card,
  Checkbox,
  DeleteButton,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Icon,
  Input,
  LoadingState,
  OverflowMenu,
  Pagination,
  ResponsiveTable,
  Select,
  Sheet,
  StickyActionBar,
  Toolbar,
  breakpoints,
  buttonClass,
  useDebounced,
  useIsBelow,
  type BadgeTone,
  type Column,
} from '@boon/ui'
import {
  activeFilterCount,
  apiQuery,
  BILL_SORTS,
  BILL_STATUSES,
  breadcrumbs,
  BROWSE_LABEL,
  BROWSE_VIEWS,
  clearFilters,
  filterChips,
  filtersToParams,
  monthName,
  parseFilters,
  parseView,
  READ_LABEL,
  READ_STATES,
  SORT_LABEL,
  withFilters,
  type ArchiveView,
  type BillFilters,
  type BrowseView,
  type FilterNames,
} from '../../lib/billFilters.ts'
import { formatDateTime, formatPaise } from '../../lib/format.ts'
import {
  archiveQueryKey,
  billsCsvUrl,
  billThumbUrl,
  createFolder,
  deleteFolder,
  downloadBillsZip,
  fetchArchive,
  fetchBillPage,
  fileBills,
  isReading,
  MAX_ZIP_BILLS,
  purchasesQueryKey,
  renameFolder,
  STATUS_LABEL,
  type ArchiveSummary,
  type BillFolder,
  type BillListItem,
  type BillStatus,
} from '../../lib/purchases.ts'
import { BillDeleteDialog, useCanDelete } from '../../components/StoreDeleteDialogs.tsx'
import { errorMessage } from '../inventory/shared.tsx'
import { PaymentBadge } from './BillPayment.tsx'

const PAGE_SIZE = 24
const statusTone: Record<BillStatus, BadgeTone> = { DRAFT: 'info', VERIFIED: 'success', DISCARDED: 'neutral' }

export function BillStatusBadge({ bill }: { bill: Pick<BillListItem, 'status' | 'extractStatus'> }) {
  if (bill.status === 'DRAFT' && isReading(bill.extractStatus)) return <Badge tone="info">Reading bill…</Badge>
  if (bill.status === 'DRAFT' && bill.extractStatus === 'FAILED') return <Badge tone="warning">Draft · not read</Badge>
  return <Badge tone={statusTone[bill.status]}>{STATUS_LABEL[bill.status]}</Badge>
}
const formatDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—')
const namesOf = (a: ArchiveSummary | undefined): FilterNames => ({
  suppliers: new Map(a?.suppliers.map((s) => [s.id, s.name])),
  locations: new Map(a?.locations.map((l) => [l.id, l.name])),
  people: new Map([...(a?.uploaders ?? []), ...(a?.verifiers ?? [])].map((p) => [p.id, p.name])),
  folders: new Map(a?.folders.map((f) => [f.id, f.name])),
})

/** Filters and view live in the URL; every change is a history entry except typing (replaced, not pushed). */
function useArchiveUrl() {
  const [params, setParams] = useSearchParams()
  const filters = parseFilters(params)
  const view = parseView(params)
  const go = (next: BillFilters, nextView: Partial<ArchiveView> = {}, replace = false) => setParams(filtersToParams(next, { ...view, ...nextView }), { replace })
  return { filters, view, go }
}

// ---------------------------------------------------------------- Folder tree (desktop) and drill-down (phones)

type Go = ReturnType<typeof useArchiveUrl>['go']

function Count({ n }: { n: number }) {
  return <span className="ml-auto pl-2 text-xs text-ink/60 tabular-nums">{n}</span>
}

function TreeItem({ active, onClick, children, count }: { active: boolean; onClick: () => void; children: ReactNode; count: number }) {
  return (
    <button
      type="button"
      aria-current={active ? 'true' : undefined}
      onClick={onClick}
      className={`flex min-h-9 w-full items-center rounded-md px-2 text-left text-sm hover:bg-mist ${active ? 'bg-mist font-semibold text-ink' : 'text-ink/80'}`}
    >
      <span className="min-w-0 truncate">{children}</span>
      <Count n={count} />
    </button>
  )
}

/** Each automatic folder sets just its own filter, so the other filters keep working inside it. */
function folderTargets(f: BillFilters) {
  return {
    supplier: (id: number) => withFilters(f, { supplier: [id] }),
    year: (year: number) => withFilters(f, { year, month: undefined }),
    month: (year: number, month: number) => withFilters(f, { year, month }),
    status: (s: BillFilters['status'][number]) => withFilters(f, { status: [s] }),
    location: (id: number) => withFilters(f, { location: [id] }),
    folder: (id: number) => withFilters(f, { folder: [id] }),
  }
}

function FolderMenu({ folder, onRename, onDelete }: { folder: BillFolder; onRename: () => void; onDelete: () => void }) {
  return (
    <OverflowMenu
      label={`Folder options: ${folder.name}`}
      actions={[
        { label: 'Rename', onSelect: onRename },
        { label: 'Delete', onSelect: onDelete, critical: true },
      ]}
    />
  )
}

function ArchiveTree({ archive, filters: f, view, go, onNewFolder, onRename, onDelete }: {
  archive: ArchiveSummary
  filters: BillFilters
  view: ArchiveView
  go: Go
  onNewFolder: () => void
  onRename: (folder: BillFolder) => void
  onDelete: (folder: BillFolder) => void
}) {
  const t = folderTargets(f)
  const one = <T,>(list: T[], v: T) => list.length === 1 && list[0] === v
  const section = (browse: BrowseView, title: string, children: ReactNode) => (
    <details open={view.browse === browse || undefined} className="group">
      <summary className="flex min-h-9 cursor-pointer items-center gap-1 rounded-md px-2 text-sm font-medium hover:bg-mist">
        <Icon name="chevronRight" className="size-4 transition-transform group-open:rotate-90" />
        {title}
      </summary>
      <div className="ml-3 grid max-h-72 gap-0.5 overflow-y-auto border-l border-line pl-2">{children}</div>
    </details>
  )
  return (
    <nav aria-label="Bill folders" className="grid gap-1">
      <TreeItem active={view.browse === 'all' && activeFilterCount(f) === 0} count={archive.total} onClick={() => go(clearFilters(f), { browse: 'all' })}>
        All bills
      </TreeItem>
      {section(
        'folders',
        BROWSE_LABEL.folders,
        <>
          {archive.folders.map((folder) => (
            <div key={folder.id} className="flex items-center">
              <div className="min-w-0 flex-1">
                <TreeItem active={view.browse === 'folders' && one(f.folder, folder.id)} count={folder.count} onClick={() => go(t.folder(folder.id), { browse: 'folders' })}>
                  {folder.name}
                </TreeItem>
              </div>
              <FolderMenu folder={folder} onRename={() => onRename(folder)} onDelete={() => onDelete(folder)} />
            </div>
          ))}
          <Button size="sm" variant="plain" icon="plus" className="justify-start" onClick={onNewFolder}>New folder</Button>
        </>,
      )}
      {section(
        'supplier',
        BROWSE_LABEL.supplier,
        archive.suppliers.length ? (
          archive.suppliers.map((s) => (
            <TreeItem key={s.id} active={view.browse === 'supplier' && one(f.supplier, s.id)} count={s.count} onClick={() => go(t.supplier(s.id), { browse: 'supplier' })}>
              {s.name}
            </TreeItem>
          ))
        ) : (
          <p className="px-2 py-1 text-sm text-ink/60">No suppliers yet</p>
        ),
      )}
      {section(
        'date',
        BROWSE_LABEL.date,
        archive.years.map((y) => (
          <div key={y.year} className="grid gap-0.5">
            <TreeItem active={view.browse === 'date' && f.year === y.year && !f.month} count={y.count} onClick={() => go(t.year(y.year), { browse: 'date' })}>
              {y.year}
            </TreeItem>
            <div className="ml-3 grid gap-0.5">
              {y.months.map((m) => (
                <TreeItem key={m.month} active={view.browse === 'date' && f.year === y.year && f.month === m.month} count={m.count} onClick={() => go(t.month(y.year, m.month), { browse: 'date' })}>
                  {monthName(m.month)}
                </TreeItem>
              ))}
            </div>
          </div>
        )),
      )}
      {section(
        'status',
        BROWSE_LABEL.status,
        archive.status.map((s) => (
          <TreeItem key={s.status} active={view.browse === 'status' && one(f.status, s.status)} count={s.count} onClick={() => go(t.status(s.status), { browse: 'status' })}>
            {STATUS_LABEL[s.status]}
          </TreeItem>
        )),
      )}
      {section(
        'location',
        BROWSE_LABEL.location,
        archive.locations.map((l) => (
          <TreeItem key={l.id} active={view.browse === 'location' && one(f.location, l.id)} count={l.count} onClick={() => go(t.location(l.id), { browse: 'location' })}>
            {l.name}
          </TreeItem>
        )),
      )}
    </nav>
  )
}

/** Phones: the folders of the chosen view as a list; picking one shows its bills. Null when a folder is open. */
function DrillList({ archive, filters: f, view, go, onNewFolder }: { archive: ArchiveSummary; filters: BillFilters; view: ArchiveView; go: Go; onNewFolder: () => void }) {
  const t = folderTargets(f)
  const rows: { key: string; label: string; count: number; onClick: () => void }[] = (() => {
    switch (view.browse) {
      case 'supplier':
        return f.supplier.length ? [] : archive.suppliers.map((s) => ({ key: `s${s.id}`, label: s.name, count: s.count, onClick: () => go(t.supplier(s.id)) }))
      case 'location':
        return f.location.length ? [] : archive.locations.map((l) => ({ key: `l${l.id}`, label: l.name, count: l.count, onClick: () => go(t.location(l.id)) }))
      case 'status':
        return f.status.length ? [] : archive.status.map((s) => ({ key: s.status, label: STATUS_LABEL[s.status], count: s.count, onClick: () => go(t.status(s.status)) }))
      case 'folders':
        return f.folder.length ? [] : archive.folders.map((x) => ({ key: `f${x.id}`, label: x.name, count: x.count, onClick: () => go(t.folder(x.id)) }))
      case 'date': {
        if (!f.year) return archive.years.map((y) => ({ key: `y${y.year}`, label: String(y.year), count: y.count, onClick: () => go(t.year(y.year)) }))
        if (f.month) return []
        const year = archive.years.find((y) => y.year === f.year)
        return year ? year.months.map((m) => ({ key: `m${m.month}`, label: monthName(m.month), count: m.count, onClick: () => go(t.month(year.year, m.month)) })) : []
      }
      default:
        return []
    }
  })()
  const showYearBills = view.browse === 'date' && f.year && !f.month
  if (!rows.length && !(view.browse === 'folders' && !f.folder.length)) return null
  return (
    <div className="grid gap-2">
      <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
        {rows.map((r) => (
          <li key={r.key}>
            <button type="button" onClick={r.onClick} className="flex min-h-12 w-full items-center gap-2 px-4 text-left text-sm hover:bg-mist">
              <span className="min-w-0 flex-1 truncate font-medium">{r.label}</span>
              <span className="text-ink/60 tabular-nums">{r.count}</span>
              <Icon name="chevronRight" className="size-4 text-ink/45" />
            </button>
          </li>
        ))}
        {!rows.length && <li className="px-4 py-3 text-sm text-ink/60">No folders yet.</li>}
      </ul>
      {view.browse === 'folders' && <Button icon="plus" onClick={onNewFolder}>New folder</Button>}
      {showYearBills && <p className="text-sm text-ink/60">Bills from all of {f.year} are listed below.</p>}
    </div>
  )
}

// ---------------------------------------------------------------- Filters

/** A text field that applies on Enter or when it loses focus (not on every keystroke). */
function CommitInput({ value, onCommit, ...rest }: { value: string; onCommit: (v: string) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'defaultValue' | 'onBlur'>) {
  return (
    <Input
      key={value}
      defaultValue={value}
      onBlur={(e) => e.target.value.trim() !== value && onCommit(e.target.value.trim())}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          const v = e.currentTarget.value.trim()
          if (v !== value) onCommit(v)
        }
      }}
      {...rest}
    />
  )
}

function CheckGroup<T extends string | number>({ legend, options, value, onChange }: {
  legend: string
  options: { value: T; label: string; count?: number }[]
  value: T[]
  onChange: (next: T[]) => void
}) {
  return (
    <fieldset className="grid gap-1.5">
      <legend className="mb-1 text-sm font-medium">{legend}</legend>
      {options.length ? (
        <div className="grid max-h-44 gap-1.5 overflow-y-auto pr-1">
          {options.map((o) => (
            <Checkbox
              key={String(o.value)}
              label={o.count === undefined ? o.label : `${o.label} (${o.count})`}
              checked={value.includes(o.value)}
              onChange={(e) => onChange(e.target.checked ? [...value, o.value] : value.filter((v) => v !== o.value))}
            />
          ))}
        </div>
      ) : (
        <p className="text-sm text-ink/60">None yet</p>
      )}
    </fieldset>
  )
}

function DateRange({ legend, from, to, onChange }: { legend: string; from?: string; to?: string; onChange: (from?: string, to?: string) => void }) {
  return (
    <fieldset className="grid gap-1.5">
      <legend className="mb-1 text-sm font-medium">{legend}</legend>
      <div className="grid grid-cols-2 gap-2">
        <Field label="From">
          <Input type="date" value={from ?? ''} max={to} onChange={(e) => onChange(e.target.value || undefined, to)} />
        </Field>
        <Field label="To">
          <Input type="date" value={to ?? ''} min={from} onChange={(e) => onChange(from, e.target.value || undefined)} />
        </Field>
      </div>
    </fieldset>
  )
}

function SortControls({ filters: f, go }: { filters: BillFilters; go: Go }) {
  return (
    <div className="flex items-end gap-2">
      <Field label="Sort by">
        <Select value={f.sort} onChange={(e) => go({ ...f, page: 1, sort: e.target.value as BillFilters['sort'] })}>
          {BILL_SORTS.map((s) => <option key={s} value={s}>{SORT_LABEL[s]}</option>)}
        </Select>
      </Field>
      <Field label="Order">
        <Select value={f.dir} onChange={(e) => go({ ...f, page: 1, dir: e.target.value === 'asc' ? 'asc' : 'desc' })}>
          <option value="desc">{f.sort === 'total' ? 'Highest first' : f.sort === 'supplier' || f.sort === 'billNumber' ? 'Z to A' : 'Newest first'}</option>
          <option value="asc">{f.sort === 'total' ? 'Lowest first' : f.sort === 'supplier' || f.sort === 'billNumber' ? 'A to Z' : 'Oldest first'}</option>
        </Select>
      </Field>
    </div>
  )
}

function FilterFields({ filters: f, archive, go }: { filters: BillFilters; archive: ArchiveSummary | undefined; go: Go }) {
  const set = (changes: Partial<BillFilters>) => go(withFilters(f, changes))
  const amount = (v: string) => {
    if (!v) return undefined
    const n = Number(v)
    return Number.isFinite(n) && n >= 0 ? n : undefined
  }
  return (
    <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
      <SortControls filters={f} go={go} />
      <CheckGroup legend="Status" options={BILL_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }))} value={f.status} onChange={(status) => set({ status })} />
      <CheckGroup legend="Reading" options={READ_STATES.map((r) => ({ value: r, label: READ_LABEL[r] }))} value={f.read} onChange={(read) => set({ read })} />
      <CheckGroup legend="Supplier" options={(archive?.suppliers ?? []).map((s) => ({ value: s.id, label: s.name, count: s.count }))} value={f.supplier} onChange={(supplier) => set({ supplier })} />
      <DateRange legend="Bill date" from={f.billFrom} to={f.billTo} onChange={(billFrom, billTo) => set({ billFrom, billTo })} />
      <DateRange legend="Upload date" from={f.upFrom} to={f.upTo} onChange={(upFrom, upTo) => set({ upFrom, upTo })} />
      <fieldset className="grid gap-1.5">
        <legend className="mb-1 text-sm font-medium">Total (₹)</legend>
        <div className="grid grid-cols-2 gap-2">
          <Field label="At least">
            <CommitInput type="number" inputMode="decimal" min={0} step="0.01" value={f.min === undefined ? '' : String(f.min)} onCommit={(v) => set({ min: amount(v) })} />
          </Field>
          <Field label="Up to">
            <CommitInput type="number" inputMode="decimal" min={0} step="0.01" value={f.max === undefined ? '' : String(f.max)} onCommit={(v) => set({ max: amount(v) })} />
          </Field>
        </div>
      </fieldset>
      <CheckGroup legend="Received into" options={(archive?.locations ?? []).map((l) => ({ value: l.id, label: l.name, count: l.count }))} value={f.location} onChange={(location) => set({ location })} />
      <CheckGroup legend="Uploaded by" options={(archive?.uploaders ?? []).map((p) => ({ value: p.id, label: p.name, count: p.count }))} value={f.uploadedBy} onChange={(uploadedBy) => set({ uploadedBy })} />
      <CheckGroup legend="Verified by" options={(archive?.verifiers ?? []).map((p) => ({ value: p.id, label: p.name, count: p.count }))} value={f.verifiedBy} onChange={(verifiedBy) => set({ verifiedBy })} />
      <CheckGroup legend="Folder" options={(archive?.folders ?? []).map((x) => ({ value: x.id, label: x.name, count: x.count }))} value={f.folder} onChange={(folder) => set({ folder })} />
      <div className="grid content-start gap-3">
        <Field label="Contains product" help="Product name, SKU, size or the bill's item text">
          <CommitInput type="search" value={f.product ?? ''} onCommit={(v) => set({ product: v || undefined })} />
        </Field>
        <Field label="Source">
          <Select value={f.source ?? ''} onChange={(e) => set({ source: e.target.value === 'file' || e.target.value === 'manual' ? e.target.value : undefined })}>
            <option value="">Any</option>
            <option value="file">Has a photo or PDF</option>
            <option value="manual">Typed in by hand</option>
          </Select>
        </Field>
        <Field label="Duplicate warning">
          <Select value={f.duplicate === undefined ? '' : f.duplicate ? '1' : '0'} onChange={(e) => set({ duplicate: e.target.value === '' ? undefined : e.target.value === '1' })}>
            <option value="">Any</option>
            <option value="1">Flagged as duplicate</option>
            <option value="0">Not flagged</option>
          </Select>
        </Field>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- Folder dialogs

type FolderDialogState = { kind: 'new' } | { kind: 'rename'; folder: BillFolder } | { kind: 'delete'; folder: BillFolder } | null

function FolderDialogs({ state, onClose }: { state: FolderDialogState; onClose: () => void }) {
  const queryClient = useQueryClient()
  const nameId = useId()
  const save = useMutation({
    mutationFn: (name: string) => (state?.kind === 'rename' ? renameFolder(state.folder.id, name) : createFolder(name)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: purchasesQueryKey })
      onClose()
    },
  })
  const remove = useMutation({
    mutationFn: (folder: BillFolder) => deleteFolder(folder.id, folder.count > 0),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: purchasesQueryKey })
      onClose()
    },
  })
  const close = () => {
    save.reset()
    remove.reset()
    onClose()
  }
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const name = String(new FormData(e.currentTarget).get('name') ?? '').trim()
    if (name) save.mutate(name)
  }
  if (state?.kind === 'delete') {
    const { folder } = state
    return (
      <Dialog open title={`Delete “${folder.name}”?`} onClose={close}>
        <div className="grid gap-3 text-sm">
          {folder.count > 0 ? (
            <p>This folder has {folder.count} bill{folder.count === 1 ? '' : 's'}. They will be taken out of the folder first. The bills themselves are kept.</p>
          ) : (
            <p>The folder is empty.</p>
          )}
          {remove.isError && <Banner tone="critical">{errorMessage(remove.error, 'The folder could not be deleted. Try again.')}</Banner>}
          <div className="flex justify-end gap-2">
            <Button onClick={close}>Cancel</Button>
            <Button variant="critical" loading={remove.isPending} loadingLabel="Deleting…" onClick={() => remove.mutate(folder)}>
              {folder.count > 0 ? 'Remove bills and delete' : 'Delete folder'}
            </Button>
          </div>
        </div>
      </Dialog>
    )
  }
  return (
    <Dialog open={state !== null} title={state?.kind === 'rename' ? 'Rename folder' : 'New folder'} onClose={close}>
      {state && (
        <form onSubmit={onSubmit} className="grid gap-3">
          <Field label="Folder name" help='For example "GST filing 2026-27" or "Returns to dealer"'>
            <Input id={nameId} name="name" required maxLength={60} autoFocus defaultValue={state.kind === 'rename' ? state.folder.name : ''} />
          </Field>
          {save.isError && <Banner tone="critical">{errorMessage(save.error, 'The folder could not be saved. Try again.')}</Banner>}
          <div className="flex justify-end gap-2">
            <Button onClick={close}>Cancel</Button>
            <Button type="submit" variant="primary" loading={save.isPending} loadingLabel="Saving…">{state.kind === 'rename' ? 'Rename' : 'Create folder'}</Button>
          </div>
        </form>
      )}
    </Dialog>
  )
}

// ---------------------------------------------------------------- Bills

function Thumb({ bill, className }: { bill: BillListItem; className: string }) {
  if (bill.hasThumb) return <img src={billThumbUrl(bill.id)} alt="" loading="lazy" decoding="async" className={`${className} bg-mist object-cover object-top`} />
  return (
    <span aria-hidden="true" className={`${className} flex items-center justify-center bg-mist text-ink/40`}>
      <Icon name="receipt" className="size-6" />
    </span>
  )
}

/** Makes a bill's name link cover its whole row or card, so a tap anywhere on it opens the bill. */
const stretch = 'after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-focus'

const billTitle = (b: BillListItem) => b.supplier?.name ?? `Bill #${b.id}`

function SelectBox({ bill, selected, onToggle }: { bill: BillListItem; selected: boolean; onToggle: (id: number) => void }) {
  return (
    <input
      type="checkbox"
      checked={selected}
      onChange={() => onToggle(bill.id)}
      aria-label={`Select ${billTitle(bill)}${bill.billNumber ? ` bill ${bill.billNumber}` : ''}`}
      className="relative z-[1] size-5 accent-night"
    />
  )
}

function BillGrid({ bills, selected, onToggle }: { bills: BillListItem[]; selected: Set<number>; onToggle: (id: number) => void }) {
  return (
    <ul aria-label="Bills" className="grid grid-cols-2 gap-3 p-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
      {bills.map((b) => (
        <li key={b.id} className={`relative grid overflow-hidden rounded-lg border bg-surface ${selected.has(b.id) ? 'border-night ring-2 ring-night/30' : 'border-line'}`}>
          <Thumb bill={b} className="aspect-[3/4] w-full" />
          <div className="grid gap-1 p-2 text-sm">
            <Link to={`/purchase-bills/${b.id}`} className="truncate font-medium text-ink after:absolute after:inset-0 hover:underline">
              {billTitle(b)}
            </Link>
            <span className="truncate text-ink/70">{b.billNumber ?? 'No bill number'} · {formatDate(b.billDate ?? b.createdAt)}</span>
            <span className="flex items-center justify-between gap-1">
              <span className="tabular-nums">{b.total === null ? '—' : formatPaise(b.total)}</span>
              <span className="flex gap-1"><PaymentBadge bill={b} /><BillStatusBadge bill={b} /></span>
            </span>
          </div>
          <span className="absolute top-2 left-2 z-10 rounded bg-white/90 p-1">
            <SelectBox bill={b} selected={selected.has(b.id)} onToggle={onToggle} />
          </span>
        </li>
      ))}
    </ul>
  )
}

function BulkBar({ selected, archive, filters: f, onDone }: { selected: number[]; archive: ArchiveSummary | undefined; filters: BillFilters; onDone: () => void }) {
  const queryClient = useQueryClient()
  const [folderId, setFolderId] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const inFolder = f.folder.length === 1 ? archive?.folders.find((x) => x.id === f.folder[0]) : undefined
  const file = useMutation({
    mutationFn: ({ id, remove }: { id: number; remove: boolean }) => fileBills(id, selected, remove),
    onSuccess: ({ changed }, { remove }) => {
      setMessage(`${changed} bill${changed === 1 ? '' : 's'} ${remove ? 'taken out of' : 'added to'} the folder.`)
      void queryClient.invalidateQueries({ queryKey: purchasesQueryKey })
      onDone()
    },
  })
  const zip = useMutation({ mutationFn: () => downloadBillsZip(selected) })
  const error = file.error ?? zip.error
  return (
    <StickyActionBar note={<span aria-live="polite">{message ?? `${selected.length} selected`}</span>}>
      {archive && archive.folders.length > 0 && (
        <>
          <label className="sr-only" htmlFor="bulk-folder">Folder</label>
          <Select id="bulk-folder" value={folderId} onChange={(e) => setFolderId(e.target.value)} className="w-auto">
            <option value="">Choose folder…</option>
            {archive.folders.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </Select>
          <Button size="sm" disabled={!folderId || !selected.length} loading={file.isPending && !file.variables?.remove} onClick={() => file.mutate({ id: Number(folderId), remove: false })}>
            Add to folder
          </Button>
          {(inFolder || folderId) && (
            <Button
              size="sm"
              disabled={!selected.length}
              loading={file.isPending && file.variables?.remove}
              onClick={() => file.mutate({ id: inFolder && !folderId ? inFolder.id : Number(folderId), remove: true })}
            >
              Remove from {inFolder && !folderId ? `“${inFolder.name}”` : 'folder'}
            </Button>
          )}
        </>
      )}
      <Button size="sm" icon="download" disabled={!selected.length || selected.length > MAX_ZIP_BILLS} loading={zip.isPending} loadingLabel="Preparing…" onClick={() => zip.mutate()}>
        Download ZIP
      </Button>
      <Button size="sm" variant="plain" onClick={onDone}>Clear selection</Button>
      {selected.length > MAX_ZIP_BILLS && <span className="text-sm text-critical">Select up to {MAX_ZIP_BILLS} bills for one ZIP.</span>}
      {error && <span role="alert" className="text-sm text-critical">{errorMessage(error, 'That did not work. Try again.')}</span>}
    </StickyActionBar>
  )
}

/** The bill archive: folder tree, filters in the URL, chips, list or grid, bulk folder/ZIP actions and CSV export. */
export function BillArchive() {
  const { filters: f, view, go } = useArchiveUrl()
  const wide = !useIsBelow(breakpoints.desktop)
  const [selected, setSelected] = useState<Set<number>>(() => new Set())
  const [folderDialog, setFolderDialog] = useState<FolderDialogState>(null)
  const [moreOpen, setMoreOpen] = useState(false)
  const [search, setSearch] = useState(f.q ?? '')
  const canDelete = useCanDelete()
  const [deleting, setDeleting] = useState<{ id: number; title: string } | null>(null)
  const [deletedNotice, setDeletedNotice] = useState<string | null>(null)
  const queryClientForDelete = useQueryClient()
  const settled = useDebounced(search.trim(), 400)

  // Typing in the search box updates the URL (replacing, not stacking history) once the typing pauses.
  useEffect(() => {
    if (settled !== (f.q ?? '')) go(withFilters(f, { q: settled || undefined }), {}, true)
    // Only the settled text should trigger this; `f`/`go` change on every URL update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled])

  const archive = useQuery({ queryKey: archiveQueryKey, queryFn: fetchArchive })
  const query = apiQuery(f, PAGE_SIZE)
  const bills = useQuery({
    queryKey: [...purchasesQueryKey, 'list', query],
    queryFn: () => fetchBillPage(query),
    placeholderData: keepPreviousData,
    // Keeps "Reading bill…" rows current without a manual refresh.
    refetchInterval: (q) => (q.state.data?.items.some((b) => b.status === 'DRAFT' && isReading(b.extractStatus)) ? 3000 : false),
  })

  const names = namesOf(archive.data)
  const chips = filterChips(f, names)
  const count = activeFilterCount(f)
  const crumbs = breadcrumbs(view, f, names)
  const items = bills.data?.items ?? []
  const toggle = (id: number) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const allOnPage = items.length > 0 && items.every((b) => selected.has(b.id))
  const togglePage = () =>
    setSelected((prev) => {
      const next = new Set(prev)
      for (const b of items) {
        if (allOnPage) next.delete(b.id)
        else next.add(b.id)
      }
      return next
    })
  const clearAll = () => {
    setSearch('')
    go(clearFilters(f))
  }
  const drill = !wide && archive.data ? <DrillList archive={archive.data} filters={f} view={view} go={go} onNewFolder={() => setFolderDialog({ kind: 'new' })} /> : null

  const columns: Column<BillListItem>[] = [
    {
      id: 'select',
      header: <input type="checkbox" checked={allOnPage} onChange={togglePage} aria-label="Select all bills on this page" className="size-5 accent-night" />,
      cell: (b) => <SelectBox bill={b} selected={selected.has(b.id)} onToggle={toggle} />,
      className: 'w-10',
    },
    {
      id: 'bill',
      header: 'Supplier',
      cell: (b) => (
        <span className="flex items-center gap-3">
          <Thumb bill={b} className="h-12 w-9 shrink-0 rounded" />
          <span className="grid min-w-0">
            <Link to={`/purchase-bills/${b.id}`} className={`truncate font-medium text-ink hover:underline ${stretch}`}>{billTitle(b)}</Link>
            {b.folders.length > 0 && <span className="truncate text-xs text-ink/60">{b.folders.map((x) => x.name).join(', ')}</span>}
          </span>
        </span>
      ),
    },
    { id: 'number', header: 'Bill no.', cell: (b) => b.billNumber ?? '—' },
    { id: 'date', header: 'Bill date', cell: (b) => <span className="whitespace-nowrap">{formatDate(b.billDate)}</span> },
    { id: 'total', header: 'Total', numeric: true, cell: (b) => (b.total === null ? '—' : formatPaise(b.total)) },
    {
      id: 'status',
      header: 'Status',
      cell: (b) => (
        <span className="flex flex-wrap gap-1">
          <BillStatusBadge bill={b} />
          <PaymentBadge bill={b} />
          {b.duplicateOfId && <span className="text-xs text-critical">Duplicate?</span>}
        </span>
      ),
    },
    { id: 'location', header: 'Received into', cell: (b) => b.location?.name ?? '—' },
    { id: 'uploaded', header: 'Uploaded', cell: (b) => <span className="whitespace-nowrap text-ink/70">{formatDateTime(b.createdAt)}</span> },
  ]

  const listBody = drill ? null : (
    <>
      {bills.isPending ? (
        <LoadingState label="Loading bills…" />
      ) : bills.isError ? (
        <ErrorState onRetry={() => bills.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState heading={count || f.q ? 'No bills match these filters' : 'No purchase bills here yet'} icon="receipt" action={count || f.q ? <Button onClick={clearAll}>Clear all filters</Button> : undefined}>
          {count || f.q ? 'Try a different search or remove a filter.' : 'Upload or capture a dealer bill above.'}
        </EmptyState>
      ) : view.layout === 'grid' ? (
        <BillGrid bills={items} selected={selected} onToggle={toggle} />
      ) : (
        // Each row and card is positioned so its stretched bill link stays inside it; checkboxes and Delete sit above the link.
        <div className="[&_li]:relative [&_li]:hover:bg-mist [&_li>div:last-child]:relative [&_li>div:last-child]:z-[1] [&_tbody_tr]:relative [&_tbody_tr]:cursor-pointer [&_tbody_tr]:hover:bg-mist">
        <ResponsiveTable
          label="Purchase bills"
          rows={items}
          rowKey={(b) => b.id}
          columns={columns}
          stale={bills.isPlaceholderData}
          rowActions={
            canDelete
              ? (b) => (b.status === 'VERIFIED' ? null : <DeleteButton name={billTitle(b)} onClick={() => setDeleting({ id: b.id, title: billTitle(b) })} />)
              : undefined
          }
          rowActionsLabel="Delete"
          card={{
            primary: (b) => (
              <span className="flex items-center gap-3">
                <SelectBox bill={b} selected={selected.has(b.id)} onToggle={toggle} />
                <Thumb bill={b} className="h-12 w-9 shrink-0 rounded" />
                <Link to={`/purchase-bills/${b.id}`} className={`min-w-0 truncate font-medium text-ink hover:underline ${stretch}`}>{billTitle(b)}</Link>
              </span>
            ),
            secondary: (b) => `${b.billNumber ?? 'No bill number'} · ${formatDate(b.billDate ?? b.createdAt)}`,
            trailing: (b) => (
              <span className="grid justify-items-end gap-1">
                <span className="tabular-nums">{b.total === null ? '—' : formatPaise(b.total)}</span>
                <span className="flex gap-1"><PaymentBadge bill={b} /><BillStatusBadge bill={b} /></span>
              </span>
            ),
          }}
        />
        </div>
      )}
      {deletedNotice && <Banner tone="success">{deletedNotice}</Banner>}
      <BillDeleteDialog
        bill={deleting}
        onClose={() => setDeleting(null)}
        onDeleted={() => {
          setDeletedNotice(`${deleting?.title ?? 'Bill'} deleted.`)
          setSelected((s) => {
            const next = new Set(s)
            if (deleting) next.delete(deleting.id)
            return next
          })
          setDeleting(null)
          void queryClientForDelete.invalidateQueries({ queryKey: purchasesQueryKey })
          void queryClientForDelete.invalidateQueries({ queryKey: archiveQueryKey })
        }}
      />
      {bills.data && bills.data.total > 0 && <Pagination page={f.page} total={bills.data.total} pageSize={bills.data.pageSize} noun="bills" onPage={(page) => go({ ...f, page })} />}
    </>
  )

  return (
    <div className={wide ? 'grid grid-cols-[16rem_minmax(0,1fr)] items-start gap-6' : 'grid gap-4'}>
      {wide && (
        <Card title="Bills archive">
          {archive.isPending ? (
            <LoadingState label="Loading folders…" />
          ) : archive.isError ? (
            <ErrorState onRetry={() => archive.refetch()} />
          ) : (
            <ArchiveTree
              archive={archive.data}
              filters={f}
              view={view}
              go={go}
              onNewFolder={() => setFolderDialog({ kind: 'new' })}
              onRename={(folder) => setFolderDialog({ kind: 'rename', folder })}
              onDelete={(folder) => setFolderDialog({ kind: 'delete', folder })}
            />
          )}
        </Card>
      )}

      <Card flush>
        <div className="grid gap-3 border-b border-line p-4">
          <nav aria-label="Breadcrumb">
            <ol className="flex flex-wrap items-center gap-1 text-sm">
              {crumbs.map((c, i) => (
                <li key={`${i}-${c.label}`} className="flex items-center gap-1">
                  {i > 0 && <Icon name="chevronRight" className="size-3.5 text-ink/40" />}
                  {c.next ? (
                    <button type="button" className="rounded text-indigo hover:underline" onClick={() => go(c.next!.filters, c.next!.view)}>{c.label}</button>
                  ) : (
                    <span aria-current="page" className="font-semibold">{c.label}</span>
                  )}
                </li>
              ))}
            </ol>
          </nav>
          {!wide && (
            <Field label="Browse">
              <Select value={view.browse} onChange={(e) => go(clearFilters(f), { browse: e.target.value as BrowseView })}>
                {BROWSE_VIEWS.map((b) => <option key={b} value={b}>{BROWSE_LABEL[b]}</option>)}
              </Select>
            </Field>
          )}
          {!wide && view.browse === 'folders' && f.folder.length === 1 && archive.data?.folders.some((x) => x.id === f.folder[0]) && (
            <div className="flex gap-2">
              {(() => {
                const folder = archive.data.folders.find((x) => x.id === f.folder[0])!
                return (
                  <>
                    <Button size="sm" onClick={() => setFolderDialog({ kind: 'rename', folder })}>Rename folder</Button>
                    <Button size="sm" variant="critical" onClick={() => setFolderDialog({ kind: 'delete', folder })}>Delete folder</Button>
                  </>
                )
              })()}
            </div>
          )}
          <Toolbar
            search={search}
            onSearch={setSearch}
            searchLabel="Search bills"
            searchPlaceholder="Bill no., supplier, GSTIN, item, note"
            filters={wide ? (
              <>
                <SortControls filters={f} go={go} />
                <Button icon="filter" onClick={() => setMoreOpen(true)}>
                  Filters{count ? ` (${count})` : ''}
                </Button>
              </>
            ) : (
              <FilterFields filters={f} archive={archive.data} go={go} />
            )}
            activeFilters={count}
            onClearFilters={clearAll}
            actions={
              <>
                <div role="group" aria-label="Layout" className="inline-flex rounded-lg border border-line-strong">
                  {(['list', 'grid'] as const).map((layout) => (
                    <button
                      key={layout}
                      type="button"
                      aria-pressed={view.layout === layout}
                      onClick={() => go(f, { layout })}
                      className={`min-h-9 px-3 text-sm first:rounded-l-lg last:rounded-r-lg ${view.layout === layout ? 'bg-night text-on-night' : 'bg-surface hover:bg-mist'}`}
                    >
                      {layout === 'list' ? 'List' : 'Grid'}
                    </button>
                  ))}
                </div>
                <a href={billsCsvUrl(apiQuery({ ...f, page: 1 }))} download className={buttonClass('secondary', '', 'sm')}>
                  <Icon name="download" className="size-4" />
                  CSV
                </a>
              </>
            }
          />
          {chips.length > 0 && (
            <ul aria-label="Applied filters" className="flex flex-wrap items-center gap-2">
              {chips.map((c) => (
                <li key={c.key}>
                  <button
                    type="button"
                    onClick={() => {
                      if (c.key === 'q') setSearch('')
                      go(c.next)
                    }}
                    aria-label={`Remove filter: ${c.label}`}
                    className="inline-flex min-h-8 items-center gap-1 rounded-full border border-line-strong bg-mist px-3 text-sm hover:bg-surface"
                  >
                    {c.label}
                    <Icon name="close" className="size-3.5" />
                  </button>
                </li>
              ))}
              <li>
                <Button size="sm" variant="plain" onClick={clearAll}>Clear all</Button>
              </li>
            </ul>
          )}
          {bills.data && !drill && (
            <div className="flex flex-wrap items-center gap-3 text-sm text-ink/70">
              <span aria-live="polite">{bills.data.total} bill{bills.data.total === 1 ? '' : 's'}</span>
              {view.layout === 'grid' && items.length > 0 && <Checkbox label="Select all on this page" checked={allOnPage} onChange={togglePage} />}
            </div>
          )}
        </div>
        {drill && <div className="p-4">{drill}</div>}
        {listBody}
      </Card>

      {selected.size > 0 && <BulkBar selected={[...selected]} archive={archive.data} filters={f} onDone={() => setSelected(new Set())} />}

      <Sheet
        open={moreOpen}
        title="Filters"
        size="lg"
        onClose={() => setMoreOpen(false)}
        footer={
          <>
            <Button variant="plain" disabled={count === 0} onClick={clearAll}>Clear all</Button>
            <Button variant="primary" onClick={() => setMoreOpen(false)}>Done</Button>
          </>
        }
      >
        <FilterFields filters={f} archive={archive.data} go={go} />
      </Sheet>

      <FolderDialogs state={folderDialog} onClose={() => setFolderDialog(null)} />
    </div>
  )
}
