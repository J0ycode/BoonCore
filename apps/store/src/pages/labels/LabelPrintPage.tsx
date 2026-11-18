import { useEffect, useState } from 'react'
import { LabelSheet } from '../../components/LabelSheet.tsx'
import { paginate, PRINT_JOB_KEY, type PrintJob } from '../../lib/labels.ts'

const PRINT_CSS = `
@page { size: A4; margin: 0; }
html, body { margin: 0; padding: 0; background: #fff; }
.label-print-sheet { width: 210mm; height: 297mm; overflow: hidden; break-after: page; }
.label-print-sheet:last-child { break-after: auto; }
@media screen { body { background: #e5e7eb; color: #111318; } .label-print-sheet { margin: 8mm auto; box-shadow: 0 1px 4px rgb(0 0 0 / 0.2); } }
@media print { .label-print-toolbar { display: none; } }
`

function readJob(): PrintJob | null {
  try {
    const raw = localStorage.getItem(PRINT_JOB_KEY)
    return raw ? (JSON.parse(raw) as PrintJob) : null
  } catch {
    return null
  }
}

/** Print-only window opened by "Print labels": A4 sheets at true size with no app chrome, then the print dialog. */
export function LabelPrintPage() {
  const [job] = useState(readJob)

  useEffect(() => {
    if (!job) return
    let cancelled = false
    void document.fonts.ready.then(() => {
      if (!cancelled) window.print()
    })
    return () => {
      cancelled = true
    }
  }, [job])

  if (!job) {
    return (
      <main className="p-8 text-sm">
        <h1 className="text-lg font-semibold">Nothing to print</h1>
        <p className="mt-2">Open this window from Print labels in the store system.</p>
      </main>
    )
  }

  const alignment = job.mode === 'alignment'
  const pages = alignment ? [[]] : paginate(job.layout, job.items, job.skip)
  return (
    <main>
      <style>{PRINT_CSS}</style>
      <div className="label-print-toolbar flex items-center justify-center gap-3 p-3 text-sm">
        <span>
          {alignment ? 'Alignment test sheet' : `${job.items.length} labels on ${pages.length} sheet${pages.length === 1 ? '' : 's'}`}. Print at 100% scale (no "fit to page").
        </span>
        <button type="button" className="rounded-md border border-black/30 bg-white px-3 py-1 focus-visible:outline-2" onClick={() => window.print()}>
          Print
        </button>
      </div>
      {pages.map((placed, i) => (
        <div key={i} className="label-print-sheet">
          <LabelSheet layout={job.layout} placed={placed} outlines={alignment} title={`Label sheet ${i + 1} of ${pages.length}`} />
        </div>
      ))}
    </main>
  )
}
