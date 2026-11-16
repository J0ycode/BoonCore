import { Label } from './LabelSheet.tsx'
import type { LabelItem, LabelLayout } from '../lib/labels.ts'

/** One label at true proportions (scaled up for the screen), drawn by the same component the print sheet uses. */
export function LabelPreview({ item, layout, title, scale = 3 }: { item: LabelItem; layout: LabelLayout; title: string; scale?: number }) {
  return (
    <svg
      role="img"
      aria-label={title}
      viewBox={`0 0 ${layout.labelWidth} ${layout.labelHeight}`}
      width={`${layout.labelWidth * scale}mm`}
      height={`${layout.labelHeight * scale}mm`}
      className="block max-w-full rounded-sm border border-line bg-white"
    >
      <Label item={item} layout={layout} sheetX={0} />
    </svg>
  )
}
