import type { Customer } from '../lib/api.ts'
import { avatarColour, avatarInitial } from '../lib/avatar.ts'
import { UserIcon } from './Icons.tsx'

const sizes = {
  sm: { box: 'size-8 text-sm', icon: 18 },
  md: { box: 'size-11 text-lg', icon: 22 },
  lg: { box: 'size-16 text-2xl', icon: 32 },
} as const

/**
 * Circular customer avatar: the first letter of their first name on a logo-palette colour that stays
 * the same for that customer. Decorative; the surrounding control carries the accessible name.
 */
export function Avatar({
  customer,
  size = 'sm',
  ring = false,
  className = '',
}: {
  customer: Pick<Customer, 'id' | 'name' | 'phone'>
  size?: keyof typeof sizes
  /** Thin light ring that separates the avatar from the dark header. */
  ring?: boolean
  className?: string
}) {
  const { bg, fg } = avatarColour(customer.id ?? customer.phone)
  const initial = avatarInitial(customer.name)
  const s = sizes[size]
  return (
    <span
      aria-hidden
      style={{ backgroundColor: bg, color: fg }}
      className={`grid shrink-0 select-none place-items-center rounded-full font-semibold leading-none ${ring ? 'ring-2 ring-white/70' : ''} ${s.box} ${className}`}
    >
      {initial ?? <UserIcon width={s.icon} height={s.icon} />}
    </span>
  )
}
