import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState, type DragEvent, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { Banner, Button, Card, DocumentCapture, Page } from '@boon/ui'
import {
  ACCEPTED_BILL_TYPES,
  MAX_BILL_FILES,
  MAX_BILL_MB,
  purchasesQueryKey,
  uploadBill,
  createManualBill,
  dueBillsQueryKey,
  dueLabel,
  daysUntil,
  fetchDueBills,
  uploadProblems,
} from '../../lib/purchases.ts'
import { formatDate, formatPaise } from '../../lib/format.ts'
import { errorMessage } from '../inventory/shared.tsx'
import { BillArchive } from './BillArchive.tsx'

export { BillStatusBadge } from './BillArchive.tsx'

/** Camera capture, drag-drop and file picker. Uploads, then opens the bill to fill in its details. */
function UploadPanel() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const pickRef = useRef<HTMLInputElement>(null)
  const cameraRef = useRef<HTMLInputElement>(null)
  const [files, setFiles] = useState<File[]>([])
  const [dragging, setDragging] = useState(false)
  const [capturing, setCapturing] = useState(false)
  const problems = files.length ? uploadProblems(files) : []
  const opened = ({ bill }: { bill: { id: number } }) => {
    void queryClient.invalidateQueries({ queryKey: purchasesQueryKey })
    navigate(`/purchase-bills/${bill.id}`)
  }
  const upload = useMutation({ mutationFn: () => uploadBill(files), onSuccess: opened })
  const uploadCaptured = useMutation({ mutationFn: uploadBill, onSuccess: opened })
  const manual = useMutation({ mutationFn: createManualBill, onSuccess: opened })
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
  /** When the in-app camera cannot start, the phone's own camera app or a file still gets the bill in. */
  const fallbackPick = (ref: typeof pickRef) => {
    setCapturing(false)
    ref.current?.click()
  }

  return (
    <Card title="Upload a bill" subtitle={`Capture it with the camera, or add photos (JPG, PNG, WebP, HEIC) or a PDF: up to ${MAX_BILL_FILES} pages, ${MAX_BILL_MB} MB each. Pages of one bill go together.`}>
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
          <div className="flex flex-wrap justify-center gap-2">
            <Button variant="primary" onClick={() => setCapturing(true)}>Capture bill</Button>
            <Button onClick={() => pickRef.current?.click()}>Choose files</Button>
          </div>
          <p className="text-sm text-ink/70">or drop the bill here</p>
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
            Upload bill
          </Button>
          <span className="text-sm text-ink/60">or</span>
          <Button onClick={() => manual.mutate()} loading={manual.isPending} loadingLabel="Starting…" disabled={upload.isPending}>
            Enter bill manually
          </Button>
        </div>
      </form>
      {capturing && (
        <DocumentCapture
          title="Capture bill"
          submitLabel="Upload bill"
          maxPages={MAX_BILL_FILES}
          busy={uploadCaptured.isPending}
          error={uploadCaptured.isError ? errorMessage(uploadCaptured.error, 'The bill could not be uploaded. Try again.') : null}
          onSubmit={(pages) => uploadCaptured.mutate(pages)}
          onClose={() => {
            uploadCaptured.reset()
            setCapturing(false)
          }}
          fallback={
            <>
              <Button className="sm:hidden" onClick={() => fallbackPick(cameraRef)}>Use the camera app</Button>
              <Button onClick={() => fallbackPick(pickRef)}>Choose files</Button>
            </>
          }
        />
      )}
    </Card>
  )
}

/** Alert for bills not fully paid that are due within 2 days or overdue. */
function DueBillsAlert() {
  const due = useQuery({ queryKey: dueBillsQueryKey, queryFn: fetchDueBills })
  const bills = due.data ?? []
  if (!bills.length) return null
  const overdue = bills.some((b) => b.dueDate && daysUntil(b.dueDate) < 0)
  return (
    <Banner tone={overdue ? 'critical' : 'warning'} title={`${bills.length} bill${bills.length === 1 ? '' : 's'} to pay soon`}>
      <ul className="mt-1 grid gap-1">
        {bills.map((b) => (
          <li key={b.id}>
            <Link to={`/purchase-bills/${b.id}`} className="font-medium underline">
              {b.supplier?.name ?? `Bill #${b.id}`}{b.billNumber ? ` · ${b.billNumber}` : ''}
            </Link>
            {' — '}
            {b.dueDate && `${dueLabel(b.dueDate)} (${formatDate(b.dueDate)})`}
            {b.total !== null && ` · ${formatPaise(b.total - (b.amountPaid ?? 0) - b.returnedTotal)} to pay`}
          </li>
        ))}
      </ul>
    </Banner>
  )
}

export function PurchaseBillsPage() {
  return (
    <Page
      title="Purchase bills"
      subtitle="Capture or upload a dealer's bill to keep a copy. Add its stock from Products, where the bill can be linked. Every bill is kept in the archive below."
      actions={[
        { label: 'Suppliers', icon: 'users', to: '/purchase-bills/suppliers' },
        { label: 'Returns', icon: 'receipt', to: '/purchase-bills/returns' },
      ]}
    >
      <div className="grid gap-6">
        <DueBillsAlert />
        <UploadPanel />
        <BillArchive />
      </div>
    </Page>
  )
}
