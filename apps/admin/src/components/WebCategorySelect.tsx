import { useQuery } from '@tanstack/react-query'
import { controlClass } from '@boon/ui'
import { fetchWebTree, webTreeKey } from '../lib/webCategories.ts'

type Props = {
  label: string
  value: number | ''
  onChange: (id: number | '') => void
  disabled?: boolean
  id?: string
}

/** Website category picker: the 4 mains and their subcategories. The label is for screen readers when visually implied. */
export function WebCategorySelect({ label, value, onChange, disabled, id }: Props) {
  const tree = useQuery({ queryKey: webTreeKey, queryFn: fetchWebTree })
  return (
    <select
      id={id}
      aria-label={label}
      className={`${controlClass} w-full py-2`}
      value={value}
      disabled={disabled || tree.isPending}
      onChange={(e) => onChange(e.target.value ? Number(e.target.value) : '')}
    >
      <option value="">{tree.isPending ? 'Loading…' : tree.isError ? 'Could not load categories' : 'Pick a website category'}</option>
      {tree.data?.map((main) => (
        <optgroup key={main.id} label={main.name}>
          <option value={main.id}>{main.name}</option>
          {main.children.map((sub) => (
            <option key={sub.id} value={sub.id}>{main.name} › {sub.name}</option>
          ))}
        </optgroup>
      ))}
    </select>
  )
}
