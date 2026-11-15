import type { ReactNode } from 'react'
import { Link } from 'react-router'

/** CMS links are either shop paths (client-side navigation) or absolute http(s) URLs. */
export function SmartLink({ to, className, children }: { to: string; className?: string; children: ReactNode }) {
  if (to.startsWith('/')) {
    return (
      <Link to={to} className={className}>
        {children}
      </Link>
    )
  }
  return (
    <a href={to} rel="noopener noreferrer" className={className}>
      {children}
    </a>
  )
}
