import { parseRupees } from './format.ts'
import type { CashEntry, CashType } from './pos.ts'

/** Same lists and labels the API validates against (apps/api/src/modules/pos/cash.ts). */
export const CASH_CATEGORIES: Record<CashType, { value: string; label: string }[]> = {
  EXPENSE: [
    { value: 'TEA_SNACKS', label: 'Tea & snacks' },
    { value: 'CLEANING', label: 'Cleaning' },
    { value: 'TRANSPORT', label: 'Transport' },
    { value: 'SUPPLIES', label: 'Supplies' },
    { value: 'REPAIRS', label: 'Repairs' },
    { value: 'SALARY_ADVANCE', label: 'Salary advance' },
    { value: 'CHITTY', label: 'Chitty' },
    { value: 'OTHER', label: 'Other' },
  ],
  WITHDRAWAL: [
    { value: 'OWNER_WITHDRAWAL', label: 'Owner withdrawal' },
    { value: 'BANK_DEPOSIT', label: 'Bank deposit' },
    { value: 'OTHER', label: 'Other' },
  ],
  PAY_IN: [
    { value: 'CHANGE_TOP_UP', label: 'Change top-up' },
    { value: 'OTHER', label: 'Other' },
  ],
}

export const CASH_TYPE_LABELS: Record<CashType, string> = { EXPENSE: 'Expense', WITHDRAWAL: 'Withdrawal', PAY_IN: 'Cash in' }

export const NOTE_MAX = 300
/** STAFF may void their own entry for this long (the API enforces it). */
export const STAFF_VOID_WINDOW_MS = 15 * 60_000

export type CashTotals = { expensesTotal: number; withdrawalsTotal: number; payInsTotal: number }

/** Non-voided totals by type. */
export function cashTotals(entries: Pick<CashEntry, 'type' | 'amount' | 'voidedAt'>[]): CashTotals {
  const t: CashTotals = { expensesTotal: 0, withdrawalsTotal: 0, payInsTotal: 0 }
  for (const e of entries) {
    if (e.voidedAt) continue
    if (e.type === 'EXPENSE') t.expensesTotal += e.amount
    else if (e.type === 'WITHDRAWAL') t.withdrawalsTotal += e.amount
    else t.payInsTotal += e.amount
  }
  return t
}

/** Expected cash = float + cash sales − cash refunds + cash in − expenses − withdrawals. */
export const expectedCash = (openingFloat: number, cashSales: number, cashRefunds: number, t: CashTotals) =>
  openingFloat + cashSales - cashRefunds + t.payInsTotal - t.expensesTotal - t.withdrawalsTotal

export type CashForm = { type: CashType; category: string; amountText: string; note: string }
export type CashFormResult =
  | { ok: true; amount: number; note: string | undefined }
  | { ok: false; errors: Partial<Record<'amount' | 'category' | 'note', string>> }

/** Checks the drawer form the way the API does, so the cashier sees the problem before sending. */
export function validateCashForm({ type, category, amountText, note }: CashForm): CashFormResult {
  const errors: Partial<Record<'amount' | 'category' | 'note', string>> = {}
  const amount = parseRupees(amountText)
  if (amount === null || amount <= 0) errors.amount = 'Enter an amount in rupees, e.g. 120'
  else if (amount > 100_000_000) errors.amount = 'That amount is too large'
  if (!CASH_CATEGORIES[type].some((c) => c.value === category)) errors.category = 'Pick a category'
  const trimmed = note.trim()
  if (trimmed.length > NOTE_MAX) errors.note = `Keep the note to ${NOTE_MAX} characters`
  else if (category === 'OTHER' && !trimmed) errors.note = 'Add a note for Other'
  if (Object.keys(errors).length > 0 || amount === null) return { ok: false, errors }
  return { ok: true, amount, note: trimmed || undefined }
}

/** Whether the signed-in user may void this entry now; the API has the final say. */
export const canVoid = (entry: CashEntry, user: { id: number | string; role: string }, now = Date.now()) =>
  !entry.voidedAt &&
  ((user.role !== 'STAFF' && user.role !== 'STORE_STAFF') || (entry.createdById === Number(user.id) && now - Date.parse(entry.createdAt) <= STAFF_VOID_WINDOW_MS))

/** Whether the signed-in user may edit this entry: STAFF and STORE_STAFF only their own. The API has the final say. */
export const canEditEntry = (entry: CashEntry, user: { id: number | string; role: string }) =>
  !entry.voidedAt && ((user.role !== 'STAFF' && user.role !== 'STORE_STAFF') || entry.createdById === Number(user.id))
