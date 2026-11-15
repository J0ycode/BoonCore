import type { BillDiscount, BillLine } from './bill.ts'

/** Everything needed to restore a bill on this device. */
export type BillDraft = {
  lines: BillLine[]
  discount: BillDiscount
  phone: string
  customerName: string
}

export type HeldBill = { id: string; heldAt: string; customerLabel: string; total: number; draft: BillDraft }

type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** localStorage, or null when the browser blocks it (private mode, disabled storage). */
export function deviceStorage(): KeyValueStore | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

const isDraft = (v: unknown): v is BillDraft => {
  if (!v || typeof v !== 'object') return false
  const d = v as Partial<BillDraft>
  return Array.isArray(d.lines) && typeof d.phone === 'string' && typeof d.customerName === 'string'
}

/**
 * The active bill and held bills for one shop, kept on this device so a reload or crash never loses a bill.
 * Every read and write is guarded: a full or blocked storage only means the bill is not saved, never a crash.
 */
export function createBillStore(storage: KeyValueStore | null, shopId: number) {
  const activeKey = `boon-pos-bill-${shopId}`
  const heldKey = `boon-pos-held-${shopId}`
  const lastKey = `boon-pos-last-${shopId}`
  const read = (key: string): unknown => {
    try {
      const raw = storage?.getItem(key)
      return raw ? JSON.parse(raw) : null
    } catch {
      return null
    }
  }
  const write = (key: string, value: unknown) => {
    try {
      if (value === null) storage?.removeItem(key)
      else storage?.setItem(key, JSON.stringify(value))
      return true
    } catch {
      return false
    }
  }
  return {
    loadActive(): BillDraft | null {
      const v = read(activeKey)
      return isDraft(v) ? v : null
    },
    /** null or an empty bill clears it. */
    saveActive(draft: BillDraft | null) {
      return write(activeKey, draft && draft.lines.length > 0 ? draft : null)
    },
    loadHeld(): HeldBill[] {
      const v = read(heldKey)
      return Array.isArray(v) ? v.filter((h): h is HeldBill => !!h && typeof h.id === 'string' && isDraft(h.draft)) : []
    },
    saveHeld(list: HeldBill[]) {
      return write(heldKey, list.length > 0 ? list : null)
    },
    /** Bill number of the last sale completed on this device, for reprint. */
    loadLastOrderNo(): string | null {
      const v = read(lastKey)
      return typeof v === 'string' ? v : null
    },
    saveLastOrderNo(orderNo: string) {
      return write(lastKey, orderNo)
    },
  }
}
