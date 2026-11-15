import { Badge, type BadgeTone } from '@boon/ui'
import { statusLabels, type OrderStatus } from '../../lib/orders.ts'

const statusTones: Record<OrderStatus, BadgeTone> = {
  PENDING_PAYMENT: 'neutral',
  PAID: 'attention',
  PACKED: 'info',
  SHIPPED: 'info',
  DELIVERED: 'success',
  CANCELLED: 'critical',
  EXPIRED: 'neutral',
}

export const OrderStatusBadge = ({ status }: { status: OrderStatus }) => (
  <Badge tone={statusTones[status]}>{statusLabels[status]}</Badge>
)
