import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { useSearchParams } from 'react-router'
import { afterLogin, useMe } from '../lib/shop.ts'

/**
 * Mounted once in the layout. After the Google redirect lands back on a page with ?login=google, moves the guest cart
 * and wishlist into the account and removes the marker from the address bar.
 */
export function GoogleLoginReturn() {
  const qc = useQueryClient()
  const me = useMe()
  const [params, setParams] = useSearchParams()
  const done = useRef(false)
  const returned = params.get('login') === 'google'
  useEffect(() => {
    if (!returned || done.current || me.isPending) return
    done.current = true
    const finish = me.data ? afterLogin(qc, me.data) : Promise.resolve(null)
    finish.finally(() => {
      setParams(
        (p) => {
          p.delete('login')
          return p
        },
        { replace: true },
      )
    })
  }, [returned, me.isPending, me.data, qc, setParams])
  return null
}
