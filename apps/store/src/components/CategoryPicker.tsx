import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useState, type KeyboardEvent } from 'react'
import { controlClass } from '@boon/ui'
import { ApiError } from '../lib/api.ts'
import { categoriesQueryKey, createCategory, type CategoryNode } from '../lib/products.ts'

type Option = { id: number; name: string; label: string }

type Props = {
  /** Selected category id as a string ('' for none), as kept in the product form. */
  value: string
  onChange: (categoryId: string) => void
  categories: CategoryNode[] | undefined
  id?: string
  'aria-describedby'?: string
  'aria-invalid'?: boolean | 'true' | 'false'
  className?: string
}

const flatten = (roots: CategoryNode[]): Option[] =>
  roots.flatMap((root) => [
    { id: root.id, name: root.name, label: root.name },
    ...root.children.map((c) => ({ id: c.id, name: c.name, label: `${root.name} › ${c.name}` })),
  ])

/**
 * Searchable category field: typing filters the categories; when no name matches exactly it offers to add the typed
 * name as a new category and selects it.
 */
export function CategoryPicker({ value, onChange, categories, id, className = `${controlClass} w-full`, ...aria }: Props) {
  const listId = useId()
  const queryClient = useQueryClient()
  const [query, setQuery] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)

  const options = categories ? flatten(categories) : []
  const selected = options.find((o) => String(o.id) === value)
  const typed = (query ?? '').trim()
  const needle = typed.toLowerCase()
  const matches = needle ? options.filter((o) => o.label.toLowerCase().includes(needle)) : options
  const canAdd = typed.length >= 2 && categories !== undefined && !options.some((o) => o.name.toLowerCase() === needle)
  const count = matches.length + (canAdd ? 1 : 0)

  const add = useMutation({
    mutationFn: createCategory,
    onSuccess: async (category) => {
      await queryClient.invalidateQueries({ queryKey: categoriesQueryKey })
      choose(String(category.id))
    },
  })

  function choose(categoryId: string) {
    onChange(categoryId)
    setQuery(null)
    setOpen(false)
  }

  function pick(index: number) {
    if (index < matches.length) choose(String(matches[index].id))
    else if (canAdd && !add.isPending) add.mutate(typed)
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) return setOpen(true)
      if (count > 0) setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : count - 1)) % count)
    } else if (e.key === 'Enter' && open) {
      e.preventDefault()
      if (count > 0) pick(Math.min(active, count - 1))
    } else if (e.key === 'Escape' && open) {
      e.preventDefault()
      setQuery(null)
      setOpen(false)
    }
  }

  const optionId = (i: number) => `${listId}-${i}`
  const current = Math.min(active, count - 1)

  return (
    <div className="relative">
      <input
        {...aria}
        id={id}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && count > 0 ? optionId(current) : undefined}
        autoComplete="off"
        className={className}
        placeholder={categories ? 'Search or add a category' : 'Loading categories…'}
        value={query ?? selected?.label ?? ''}
        onChange={(e) => {
          setQuery(e.target.value)
          setActive(0)
          setOpen(true)
          add.reset()
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => {
          setQuery(null)
          setOpen(false)
        }}
        onKeyDown={onKeyDown}
      />
      {open && (
        <ul id={listId} role="listbox" className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border border-line bg-surface py-1 text-sm shadow-lg">
          {categories === undefined && <li className="px-3 py-2 text-ink/60">Loading categories…</li>}
          {categories !== undefined && count === 0 && <li className="px-3 py-2 text-ink/60">No categories match. Type at least 2 letters to add one.</li>}
          {matches.map((o, i) => (
            <li
              key={o.id}
              id={optionId(i)}
              role="option"
              aria-selected={String(o.id) === value}
              className={`cursor-pointer px-3 py-2 ${i === current ? 'bg-mist' : ''} ${String(o.id) === value ? 'font-semibold' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(i)}
            >
              {o.label}
            </li>
          ))}
          {canAdd && (
            <li
              id={optionId(matches.length)}
              role="option"
              aria-selected={false}
              aria-disabled={add.isPending}
              className={`cursor-pointer border-t border-line px-3 py-2 font-medium text-indigo ${current === matches.length ? 'bg-mist' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(matches.length)}
            >
              {add.isPending ? `Adding '${typed}'…` : `Add category '${typed}'`}
            </li>
          )}
        </ul>
      )}
      {add.isError && (
        <p role="alert" className="mt-1 text-xs font-medium text-critical">
          {add.error instanceof ApiError ? add.error.message : 'Could not add the category. Try again.'}
        </p>
      )}
    </div>
  )
}
