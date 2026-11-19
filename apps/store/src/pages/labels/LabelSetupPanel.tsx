import { Badge, Banner, Button, Card, Checkbox } from '@boon/ui'
import { layoutProblem, type LabelLayout, type LabelLine } from '../../lib/labels.ts'

type NumberKey = { [K in keyof LabelLayout]: LabelLayout[K] extends number ? K : never }[keyof LabelLayout]
type FlagKey = { [K in keyof LabelLayout]: LabelLayout[K] extends boolean ? K : never }[keyof LabelLayout]

const SHEET_FIELDS: { key: NumberKey; label: string; unit: string; step: number }[] = [
  { key: 'columns', label: 'Columns', unit: '', step: 1 },
  { key: 'rows', label: 'Rows', unit: '', step: 1 },
  { key: 'labelWidth', label: 'Label width', unit: 'mm', step: 0.05 },
  { key: 'labelHeight', label: 'Label height', unit: 'mm', step: 0.05 },
  { key: 'marginTop', label: 'Top margin', unit: 'mm', step: 0.05 },
  { key: 'marginLeft', label: 'Side margin', unit: 'mm', step: 0.05 },
  { key: 'columnGap', label: 'Column gap', unit: 'mm', step: 0.05 },
  { key: 'rowGap', label: 'Row gap', unit: 'mm', step: 0.05 },
  { key: 'padding', label: 'Inner padding', unit: 'mm', step: 0.1 },
  { key: 'barHeight', label: 'Bar height', unit: 'mm', step: 0.5 },
  { key: 'dpi', label: 'Printer resolution', unit: 'dpi', step: 1 },
  { key: 'inkSpread', label: 'Ink spread (inkjet)', unit: 'mm', step: 0.01 },
]

const FONT_FIELDS: { key: NumberKey; label: string }[] = [
  { key: 'brandFontPt', label: 'BOON BABY' },
  { key: 'digitsFontPt', label: 'Barcode digits' },
  { key: 'nameFontPt', label: 'Name and size' },
  { key: 'mrpFontPt', label: 'MRP' },
  { key: 'skuFontPt', label: 'SKU' },
]

/** The lines a label can carry; each gets a position number in the layout's `lineOrder`. */
const LINES: Record<LabelLine, { flag: FlagKey; label: string }> = {
  brand: { flag: 'showBrand', label: 'BOON BABY' },
  sku: { flag: 'showSku', label: 'SKU' },
  barcode: { flag: 'showBarcode', label: 'Barcode' },
  name: { flag: 'showName', label: 'Name and size' },
  mrp: { flag: 'showMrp', label: 'MRP' },
}
const EXTRAS: { key: FlagKey; label: string }[] = [
  { key: 'showDigits', label: 'Barcode digits under the bars' },
  { key: 'showTaxNote', label: '"incl. of all taxes" after MRP' },
]

const inputClass = 'mt-1 w-full rounded-md border border-line-strong bg-surface px-2 py-1 text-sm tabular-nums'

/**
 * Every label sheet measurement. OWNER/DEVELOPER can change and save them; everyone else sees them read-only.
 * The preview follows the draft as it is typed.
 */
export function LabelSetupPanel({
  draft,
  onChange,
  canEdit,
  isDefault,
  dirty,
  saving,
  saveError,
  onSave,
  onReset,
  resetting,
  onResetDefault,
  onAlignmentTest,
}: {
  draft: LabelLayout
  onChange: (next: LabelLayout) => void
  canEdit: boolean
  isDefault: boolean
  dirty: boolean
  saving: boolean
  saveError: string | null
  onSave: () => void
  onReset: () => void
  resetting: boolean
  onResetDefault: () => void
  onAlignmentTest: () => void
}) {
  const problem = layoutProblem(draft)
  // Picking a position swaps the line with the one that held it.
  const moveLine = (line: LabelLine, to: number) => {
    const order = [...draft.lineOrder]
    const from = order.indexOf(line)
    order[from] = order[to]
    order[to] = line
    onChange({ ...draft, lineOrder: order })
  }
  const setNumber = (key: NumberKey, text: string) => onChange({ ...draft, [key]: text === '' ? 0 : Number(text) })
  return (
    <Card
      title="Label setup"
      subtitle={isDefault ? undefined : 'Saved measurements'}
      actions={isDefault && <Badge tone="attention">Default sizes</Badge>}
    >
      {isDefault && (
        <p className="mb-3 rounded-md bg-mist px-3 py-2 text-xs">Default sizes — update when measurements are confirmed.</p>
      )}
      <fieldset disabled={!canEdit} className="space-y-4">
        <legend className="sr-only">Sheet measurements</legend>
        <div className="grid grid-cols-2 gap-3">
          {SHEET_FIELDS.map((f) => (
            <label key={f.key} className="block text-xs font-medium">
              {f.label}
              {f.unit && <span className="font-normal text-ink/60"> ({f.unit})</span>}
              <input type="number" inputMode="decimal" min={0} step={f.step} className={inputClass} value={draft[f.key]} onChange={(e) => setNumber(f.key, e.target.value)} />
            </label>
          ))}
        </div>
        <fieldset>
          <legend className="text-xs font-semibold">Font sizes (pt)</legend>
          <div className="mt-1 grid grid-cols-2 gap-3">
            {FONT_FIELDS.map((f) => (
              <label key={f.key} className="block text-xs font-medium">
                {f.label}
                <input type="number" inputMode="decimal" min={3} max={24} step={0.5} className={inputClass} value={draft[f.key]} onChange={(e) => setNumber(f.key, e.target.value)} />
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="text-xs font-semibold">Lines on the label</legend>
          <div className="mt-1 space-y-1">
            {draft.lineOrder.map((line, i) => (
              <div key={line} className="flex items-center gap-2">
                <select
                  aria-label={`Position of ${LINES[line].label}`}
                  className="rounded-md border border-line-strong bg-surface px-1 py-1 text-sm tabular-nums"
                  value={i}
                  onChange={(e) => moveLine(line, Number(e.target.value))}
                >
                  {draft.lineOrder.map((_, n) => <option key={n} value={n}>{n + 1}</option>)}
                </select>
                <Checkbox label={LINES[line].label} checked={draft[LINES[line].flag]} onChange={(e) => onChange({ ...draft, [LINES[line].flag]: e.target.checked })} />
              </div>
            ))}
            {EXTRAS.map((l) => (
              <Checkbox key={l.key} label={l.label} checked={draft[l.key]} onChange={(e) => onChange({ ...draft, [l.key]: e.target.checked })} />
            ))}
          </div>
        </fieldset>
      </fieldset>
      <p className="mt-3 text-xs text-ink/60">
        {draft.columns * draft.rows} labels per A4 sheet. Bars are snapped to whole printer dots at {draft.dpi} dpi{draft.inkSpread > 0 ? ` and drawn ${draft.inkSpread} mm thinner for ink spread` : ''}.
      </p>
      {problem && <div className="mt-3"><Banner tone="warning" title="Does not fit">{problem}</Banner></div>}
      {saveError && <div className="mt-3"><Banner title="Could not save the setup">{saveError}</Banner></div>}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button onClick={onAlignmentTest} disabled={Boolean(problem)}>Print alignment test sheet</Button>
        {canEdit && (
          <>
            <Button variant="primary" onClick={onSave} disabled={!dirty || Boolean(problem)} loading={saving} loadingLabel="Saving…">Save setup</Button>
            <Button variant="plain" onClick={onReset} disabled={!dirty}>Undo changes</Button>
            <Button variant="plain" onClick={onResetDefault} disabled={isDefault && !dirty} loading={resetting} loadingLabel="Resetting…">Reset to default</Button>
          </>
        )}
      </div>
      {!canEdit && <p className="mt-2 text-xs text-ink/60">Only the owner can change the label setup.</p>}
    </Card>
  )
}
