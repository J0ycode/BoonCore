export type TillAction =
  | 'help'
  | 'search'
  | 'qty'
  | 'price'
  | 'discount'
  | 'customer'
  | 'hold'
  | 'recall'
  | 'pay'
  | 'reprint'
  | 'newBill'
  | 'escape'
  | 'lineUp'
  | 'lineDown'
  | 'qtyUp'
  | 'qtyDown'
  | 'removeLine'
  | 'cash'

/**
 * Where focus is: 'typing' in any text field, 'scanEmpty' in the empty scan box (nothing typed yet), or 'none'.
 * Function keys and Escape work everywhere. Line keys (arrows, + − Delete) only when nothing is being typed, so
 * they never eat a character the cashier or the barcode scanner meant for a field.
 */
export type FocusContext = 'typing' | 'scanEmpty' | 'none'

const FUNCTION_KEYS: Record<string, TillAction> = {
  F1: 'help',
  F2: 'search',
  F4: 'qty',
  F5: 'price',
  F6: 'discount',
  F7: 'customer',
  F8: 'hold',
  F9: 'recall',
  F10: 'pay',
  F11: 'reprint',
  F12: 'newBill',
  Escape: 'escape',
}

const LINE_KEYS: Record<string, TillAction> = {
  ArrowUp: 'lineUp',
  ArrowDown: 'lineDown',
  '+': 'qtyUp',
  '-': 'qtyDown',
  Delete: 'removeLine',
}

export type KeyLike = { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean }

export function shortcutFor(e: KeyLike, focus: FocusContext): TillAction | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null
  // Plain F3 stays with the browser (find next); Shift+F3 opens the cash drawer.
  if (e.key === 'F3') return e.shiftKey ? 'cash' : null
  const fn = FUNCTION_KEYS[e.key]
  if (fn) return fn
  if (focus === 'typing') return null
  return LINE_KEYS[e.key] ?? null
}

/** The bottom hint bar and the F1 help, in display order. */
export const SHORTCUT_HELP: { key: string; label: string; action: TillAction }[] = [
  { key: 'F1', label: 'Help', action: 'help' },
  { key: 'F2', label: 'Search', action: 'search' },
  { key: 'Shift+F3', label: 'Cash', action: 'cash' },
  { key: 'F4', label: 'Qty', action: 'qty' },
  { key: 'F5', label: 'Price', action: 'price' },
  { key: 'F6', label: 'Discount', action: 'discount' },
  { key: 'F7', label: 'Customer', action: 'customer' },
  { key: 'F8', label: 'Hold', action: 'hold' },
  { key: 'F9', label: 'Recall', action: 'recall' },
  { key: 'F10', label: 'Pay', action: 'pay' },
  { key: 'F11', label: 'Reprint', action: 'reprint' },
  { key: 'F12', label: 'New bill', action: 'newBill' },
]
