import { barRuns, encodeBarcode, isEanGuardModule, moduleWidthMm } from '../lib/barcodes.ts'
import { formatPaise } from '../lib/format.ts'
import { A4, charsPerLine, labelTitle, PT_TO_MM, slotPosition, labelsPerSheet, wrapText, type LabelItem, type LabelLayout, type LabelLine, type PlacedLabel } from '../lib/labels.ts'

const FONT = 'Arial, Helvetica, sans-serif'

/** Bars and human-readable digits. x positions snap to printer dots on the whole sheet, so every bar is whole dots wide. */
function Barcode({ code, layout, sheetX, y, height, digitsMm }: { code: string; layout: LabelLayout; sheetX: number; y: number; height: number; digitsMm: number }) {
  const { symbology, modules, quietLeft, quietRight } = encodeBarcode(code)
  const inner = layout.labelWidth - 2 * layout.padding
  const mw = moduleWidthMm(modules.length + quietLeft + quietRight, inner, layout.dpi)
  if (mw === null) {
    return <text x={layout.labelWidth / 2} y={y + height / 2} fontSize={digitsMm} textAnchor="middle" fontFamily={FONT}>Barcode too long for this label</text>
  }
  const dot = 25.4 / layout.dpi
  const centred = (layout.labelWidth - modules.length * mw) / 2
  const x0 = Math.round((sheetX + centred) / dot) * dot - sheetX
  // Inkjet ink spreads into the spaces, so bars are drawn narrower; never below half a module.
  const shrink = Math.min(layout.inkSpread ?? 0, mw / 2)
  const guardExtra = symbology === 'EAN13' && layout.showDigits ? digitsMm * 0.5 : 0
  const textY = y + height + digitsMm * 0.95
  return (
    <g>
      <g shapeRendering="crispEdges" fill="#000">
        {barRuns(modules).map(([start, width]) => (
          <rect key={start} x={x0 + start * mw + shrink / 2} y={y} width={width * mw - shrink} height={height + (symbology === 'EAN13' && isEanGuardModule(start) ? guardExtra : 0)} />
        ))}
      </g>
      {layout.showDigits && (
        <g fontSize={digitsMm} fontFamily={FONT} fill="#000">
          {symbology === 'EAN13' ? (
            <>
              <text x={x0 - mw} y={textY} textAnchor="end">{code[0]}</text>
              <text x={x0 + 24 * mw} y={textY} textAnchor="middle" letterSpacing={mw * 2.2}>{code.slice(1, 7)}</text>
              <text x={x0 + 71 * mw} y={textY} textAnchor="middle" letterSpacing={mw * 2.2}>{code.slice(7)}</text>
            </>
          ) : (
            <text x={layout.labelWidth / 2} y={textY} textAnchor="middle">{code}</text>
          )}
        </g>
      )}
    </g>
  )
}

/** Squeezes text that would run past the label edge into the available width. */
const fitWidth = (text: string, widthMm: number, fontPt: number) =>
  text.length > charsPerLine(widthMm, fontPt) ? { textLength: widthMm, lengthAdjust: 'spacingAndGlyphs' as const } : {}

/** One label: BOON BABY, SKU, barcode with digits, name and size (2 lines max) and MRP, top to bottom in `lineOrder`. */
export function Label({ item, layout, sheetX }: { item: LabelItem; layout: LabelLayout; sheetX: number }) {
  const { padding: p, labelWidth: w, labelHeight: h } = layout
  const brandMm = layout.brandFontPt * PT_TO_MM
  const skuMm = layout.skuFontPt * PT_TO_MM
  const digitsMm = layout.digitsFontPt * PT_TO_MM
  const nameMm = layout.nameFontPt * PT_TO_MM
  const mrpMm = layout.mrpFontPt * PT_TO_MM
  const nameLines = layout.showName ? wrapText(labelTitle(item), charsPerLine(w - 2 * p, layout.nameFontPt), 2) : []
  const mrpText = `MRP ${formatPaise(item.mrp)}${layout.showTaxNote ? ' (incl. of all taxes)' : ''}`

  const shown: Record<LabelLine, boolean> = {
    brand: layout.showBrand,
    sku: layout.showSku && Boolean(item.sku),
    barcode: layout.showBarcode,
    name: nameLines.length > 0,
    mrp: layout.showMrp,
  }
  const lines = layout.lineOrder.filter((l) => shown[l])
  // Text lines take what their font needs; the barcode gets the rest, up to the bar height set.
  const textHeight: Record<Exclude<LabelLine, 'barcode'>, number> = {
    brand: brandMm * 1.1,
    sku: skuMm * 1.15,
    name: nameLines.length * nameMm * 1.15,
    mrp: mrpMm * 1.15,
  }
  const gap = brandMm * 0.1
  const digitsSpace = layout.showDigits ? digitsMm * 1.15 : 0
  const others = lines.reduce((sum, l) => sum + (l === 'barcode' ? 0 : textHeight[l]), 0)
  const barHeight = shown.barcode ? Math.max(2, Math.min(layout.barHeight, h - 2 * p - others - digitsSpace - gap)) : 0

  let y = p
  const parts = lines.map((line) => {
    const top = y
    if (line === 'barcode') {
      y += gap + barHeight + digitsSpace
      const barY = top + gap
      return item.barcode ? (
        <Barcode key={line} code={item.barcode} layout={layout} sheetX={sheetX} y={barY} height={barHeight} digitsMm={digitsMm} />
      ) : (
        <text key={line} x={w / 2} y={barY + barHeight / 2} fontSize={digitsMm} textAnchor="middle">No barcode</text>
      )
    }
    y += textHeight[line]
    if (line === 'brand') {
      return <text key={line} x={w / 2} y={top + brandMm * 0.8} fontSize={brandMm} fontWeight={700} letterSpacing={brandMm * 0.12} textAnchor="middle">BOON BABY</text>
    }
    if (line === 'sku') {
      return <text key={line} x={w / 2} y={top + skuMm * 0.85} fontSize={skuMm} fontWeight={600} textAnchor="middle" {...fitWidth(item.sku, w - 2 * p, layout.skuFontPt)}>{item.sku}</text>
    }
    if (line === 'name') {
      return (
        <g key={line}>
          {nameLines.map((text, i) => (
            <text key={i} x={w / 2} y={top + nameMm * 0.85 + i * nameMm * 1.15} fontSize={nameMm} textAnchor="middle">{text}</text>
          ))}
        </g>
      )
    }
    return <text key={line} x={w / 2} y={top + mrpMm * 0.85} fontSize={mrpMm} fontWeight={700} textAnchor="middle">{mrpText}</text>
  })

  return (
    <g fill="#000" fontFamily={FONT}>
      {parts}
    </g>
  )
}

/**
 * One A4 sheet as SVG in millimetres. `outlines` draws every slot's edge (the alignment test sheet, and a faint guide
 * in the on-screen preview with `guides`).
 */
export function LabelSheet({ layout, placed, outlines = false, guides = false, title }: { layout: LabelLayout; placed: PlacedLabel<LabelItem>[]; outlines?: boolean; guides?: boolean; title: string }) {
  const slots = Array.from({ length: labelsPerSheet(layout) }, (_, slot) => ({ slot, ...slotPosition(layout, slot) }))
  return (
    <svg role="img" aria-label={title} viewBox={`0 0 ${A4.width} ${A4.height}`} width={`${A4.width}mm`} height={`${A4.height}mm`} className="label-sheet block bg-white">
      {(outlines || guides) &&
        slots.map((s) => (
          <g key={s.slot}>
            <rect x={s.x} y={s.y} width={layout.labelWidth} height={layout.labelHeight} fill="none" stroke={outlines ? '#000' : '#cbd5e1'} strokeWidth={outlines ? 0.15 : 0.2} strokeDasharray={outlines ? undefined : '1 1'} />
            {outlines && (
              <text x={s.x + layout.labelWidth / 2} y={s.y + layout.labelHeight / 2 + 1} fontSize={3} textAnchor="middle" fontFamily={FONT}>{s.slot + 1}</text>
            )}
          </g>
        ))}
      {placed.map((p) => (
        <g key={p.slot} transform={`translate(${p.x} ${p.y})`}>
          <Label item={p.item} layout={layout} sheetX={p.x} />
        </g>
      ))}
    </svg>
  )
}
