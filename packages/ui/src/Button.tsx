import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { Link, type LinkProps } from 'react-router'
import { Icon, type IconName } from './Icon.tsx'

export type ButtonVariant = 'primary' | 'secondary' | 'plain' | 'critical'
export type ButtonSize = 'sm' | 'md' | 'lg'

const base =
  'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium whitespace-nowrap transition-colors select-none disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50'
const variants: Record<ButtonVariant, string> = {
  primary: 'bg-night text-on-night shadow-card hover:bg-night-hover active:bg-night',
  secondary: 'border border-line-strong bg-surface text-ink shadow-card hover:bg-mist active:bg-line/60',
  plain: 'text-indigo hover:bg-indigo-50 active:bg-indigo-50',
  critical: 'bg-critical-fill text-white shadow-card hover:bg-critical-fill-hover',
}
const sizes: Record<ButtonSize, string> = {
  sm: 'min-h-8 px-2.5 py-1 text-[13px] pointer-coarse:min-h-11',
  md: 'min-h-11 px-3 py-1.5 text-sm sm:min-h-9 pointer-coarse:min-h-11',
  lg: 'min-h-12 px-5 py-2.5 text-base',
}

export const buttonClass = (variant: ButtonVariant = 'secondary', className = '', size: ButtonSize = 'md') =>
  `${base} ${variants[variant]} ${sizes[size]} ${className}`

export function Spinner({ className = 'size-4' }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block shrink-0 animate-spin rounded-full border-2 border-current border-r-transparent opacity-70 ${className}`}
    />
  )
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant
  size?: ButtonSize
  /** Disables the button and swaps the label for loadingLabel while true. */
  loading?: boolean
  loadingLabel?: ReactNode
  icon?: IconName
}

export function Button({ variant, size, loading, loadingLabel, icon, className, disabled, children, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={buttonClass(variant, className, size)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <Spinner /> : icon && <Icon name={icon} className="size-4" />}
      {loading ? (loadingLabel ?? 'Saving…') : children}
    </button>
  )
}

/** Router link styled as a button, for navigation actions such as "Add product". */
export function ButtonLink({ variant, size, icon, className, children, ...rest }: LinkProps & { variant?: ButtonVariant; size?: ButtonSize; icon?: IconName }) {
  return (
    <Link className={buttonClass(variant, className, size)} {...rest}>
      {icon && <Icon name={icon} className="size-4" />}
      {children}
    </Link>
  )
}

type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  icon: IconName
  /** Accessible name; icon buttons have no visible text. */
  label: string
  variant?: ButtonVariant
  size?: ButtonSize
}

const iconSizes: Record<ButtonSize, string> = { sm: 'size-8 pointer-coarse:size-11', md: 'size-11 sm:size-9 pointer-coarse:size-11', lg: 'size-12' }

export function IconButton({ icon, label, variant = 'plain', size = 'md', className = '', type = 'button', ...rest }: IconButtonProps) {
  const tone = variant === 'plain' ? 'text-ink/70 hover:bg-mist hover:text-ink' : variants[variant]
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={`inline-flex shrink-0 items-center justify-center rounded-lg transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${tone} ${iconSizes[size]} ${className}`}
      {...rest}
    >
      <Icon name={icon} className={size === 'lg' ? 'size-6' : 'size-5'} />
    </button>
  )
}
