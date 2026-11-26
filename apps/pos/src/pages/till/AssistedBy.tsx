import { useQuery } from '@tanstack/react-query'
import { roleLabel } from '@boon/ui'
import { fieldClass } from '../../lib/forms.ts'
import { fetchStaffOptions } from '../../lib/pos.ts'

/** The pick survives a reload on this device while the bill is open; completing the bill clears it. Storage can be blocked. */
const KEY = 'boon-pos-assisted-by'

export function readAssistedBy(): number | null {
  try {
    const id = Number(localStorage.getItem(KEY))
    return Number.isInteger(id) && id > 0 ? id : null
  } catch {
    return null
  }
}

export function saveAssistedBy(id: number | null) {
  try {
    if (id) localStorage.setItem(KEY, String(id))
    else localStorage.removeItem(KEY)
  } catch {
    // Storage blocked: the pick still holds in memory for this bill.
  }
}

export const staffOptionsQuery = { queryKey: ['pos', 'staff-options'], queryFn: fetchStaffOptions, staleTime: 5 * 60_000 }

/** "Assisted by": the staff member who helped the customer, for credit; the cashier is recorded separately. */
export function AssistedBy({ value, onChange }: { value: number | null; onChange: (id: number | null) => void }) {
  const staff = useQuery(staffOptionsQuery)
  return (
    <label className="block rounded-xl border border-line bg-surface p-3 text-sm">
      <span className="font-semibold">Assisted by</span>
      <select
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
        disabled={!staff.data}
        className={`${fieldClass} mt-1 h-11 w-full text-base`}
      >
        <option value="">No one / cashier only</option>
        {staff.data?.map((s) => (
          <option key={s.id} value={s.id}>
            {s.staffCode && `${s.staffCode} · `}
            {s.name} ({roleLabel(s.role)})
          </option>
        ))}
      </select>
      {staff.isPending && <span className="mt-1 block text-xs text-ink/60">Loading staff…</span>}
      {staff.isError && <span className="mt-1 block text-xs text-critical">Could not load staff. The bill can still be completed.</span>}
    </label>
  )
}
