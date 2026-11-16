import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { Icon } from '@boon/ui'
import { fetchStockNotifications, unreadBadge } from '../lib/stock.ts'
import { stockNotificationsKey } from '../pages/stock/NotificationsPage.tsx'

/** The shop's stock notifications bell; opens the Notifications page. Polls while the tab is visible. */
export function StockBell({ shopId, tone = 'light' }: { shopId: number; tone?: 'light' | 'dark' }) {
  const list = useQuery({
    queryKey: stockNotificationsKey(shopId),
    queryFn: () => fetchStockNotifications(shopId),
    refetchInterval: 30_000,
  })
  const unread = list.data?.unread ?? 0
  const badge = unreadBadge(unread)
  return (
    <Link
      to="/notifications"
      aria-label={unread > 0 ? `Shop notifications, ${unread} unread` : 'Shop notifications'}
      className={`relative inline-flex size-11 shrink-0 items-center justify-center rounded-lg ${tone === 'dark' ? 'text-white hover:bg-white/10' : 'text-ink/80 hover:bg-mist'}`}
    >
      <Icon name="bell" />
      {badge && (
        <span aria-hidden="true" className="absolute top-1 right-1 min-w-4.5 rounded-full bg-critical-fill px-1 text-center text-[11px] leading-4.5 font-semibold text-white">
          {badge}
        </span>
      )}
    </Link>
  )
}
