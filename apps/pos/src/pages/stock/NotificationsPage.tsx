import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { Banner, Button, Card, EmptyState, ErrorState, LoadingState, Page } from '@boon/ui'
import { useShop } from '../../components/Layout.tsx'
import { formatDateTime } from '../../lib/format.ts'
import { errorMessage } from '../../lib/forms.ts'
import { fetchStockNotifications, markAllStockNotificationsRead, markStockNotificationRead, stockKey } from '../../lib/stock.ts'

export const stockNotificationsKey = (shopId: number) => [...stockKey(shopId), 'notifications'] as const

/** Incoming stock, website picks, store return requests and request outcomes for this shop. */
export function NotificationsPage() {
  const shop = useShop()
  const queryClient = useQueryClient()
  const key = stockNotificationsKey(shop.id)
  const list = useQuery({ queryKey: key, queryFn: () => fetchStockNotifications(shop.id), refetchInterval: 30_000 })
  const refresh = () => void queryClient.invalidateQueries({ queryKey: key })
  const readAll = useMutation({ mutationFn: () => markAllStockNotificationsRead(shop.id), onSuccess: refresh })
  const readOne = useMutation({ mutationFn: (id: number) => markStockNotificationRead(shop.id, id), onSuccess: refresh })

  return (
    <Page
      title="Notifications"
      subtitle={shop.name}
      primaryAction={
        <Button loading={readAll.isPending} disabled={!list.data?.unread} onClick={() => readAll.mutate()}>
          Mark all read
        </Button>
      }
    >
      {(readAll.isError || readOne.isError) && <Banner>{errorMessage(readAll.error ?? readOne.error)}</Banner>}
      <Card flush>
        {list.isPending && <LoadingState />}
        {list.isError && <ErrorState onRetry={() => list.refetch()} />}
        {list.data?.items.length === 0 && (
          <EmptyState heading="No notifications" icon="bell">
            Incoming stock, website orders to pick and requests from the store show up here.
          </EmptyState>
        )}
        {list.data && list.data.items.length > 0 && (
          <ul className="divide-y divide-ink/5">
            {list.data.items.map((n) => (
              <li key={n.id} className={`flex flex-wrap items-center gap-3 px-4 py-3 ${n.readAt ? '' : 'bg-indigo-50/50'}`}>
                <span className="min-w-0 flex-1">
                  <span className={`block text-sm ${n.readAt ? '' : 'font-semibold'}`}>
                    {!n.readAt && <span className="sr-only">Unread: </span>}
                    {n.summary}
                  </span>
                  <span className="block text-xs text-ink/60">{formatDateTime(n.createdAt)}</span>
                </span>
                {n.link && (
                  <Link
                    to={n.link}
                    onClick={() => !n.readAt && readOne.mutate(n.id)}
                    className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-indigo hover:bg-indigo-50"
                  >
                    Open
                  </Link>
                )}
                {!n.readAt && (
                  <Button size="lg" onClick={() => readOne.mutate(n.id)} aria-label={`Mark read: ${n.summary}`}>
                    Mark read
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </Page>
  )
}
