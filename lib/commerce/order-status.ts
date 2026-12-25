export const ORDER_LIFECYCLE = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const

export const ACTIVE_ORDER_STATUSES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY'] as const

export const TERMINAL_ORDER_STATUSES = ['DELIVERED', 'CANCELLED'] as const

/** Statuses pushed into the Genie conversation as structured tracking updates. */
export const TRACKING_PUSH_STATUSES = ['ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'] as const

export function isActiveOrderStatus(status: string): boolean {
  return (ACTIVE_ORDER_STATUSES as readonly string[]).includes(status)
}

export function isTerminalOrderStatus(status: string): boolean {
  return (TERMINAL_ORDER_STATUSES as readonly string[]).includes(status)
}

export function statusLabel(status: string): string {
  return status.replaceAll('_', ' ').toLowerCase().replace(/^./, (character) => character.toUpperCase())
}

export function orderNumber(orderId: string): string {
  return orderId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toUpperCase()
}

export function statusNarrative(status: string, restaurantName: string | null): string {
  const restaurant = restaurantName ?? 'The restaurant'
  switch (status) {
    case 'PLACED':
      return `${restaurant} has received your order.`
    case 'ACCEPTED':
      return `${restaurant} accepted your order.`
    case 'PREPARING':
      return `The kitchen at ${restaurant} is preparing your food.`
    case 'OUT_FOR_DELIVERY':
      return `Your order from ${restaurant} is out for delivery.`
    case 'DELIVERED':
      return `${restaurant} delivered this order.`
    case 'CANCELLED':
      return 'This order was cancelled.'
    default:
      return 'Order status updated.'
  }
}

/** One-sentence summary used for the structured update message text. */
export function trackingSummaryText(input: {
  orderNumber: string
  status: string
  restaurantName: string | null
  estimatedDeliveryAt?: string | null
  note?: string | null
}): string {
  const restaurant = input.restaurantName ?? 'your restaurant'
  const deliveryTime = input.estimatedDeliveryAt
    ? new Date(input.estimatedDeliveryAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })
    : null
  switch (input.status) {
    case 'ACCEPTED':
      return `Order #${input.orderNumber} from ${restaurant} was accepted.${deliveryTime ? ` Estimated arrival ${deliveryTime}.` : ''}`
    case 'PREPARING':
      return `Order #${input.orderNumber} from ${restaurant} is being prepared.${deliveryTime ? ` Estimated arrival ${deliveryTime}.` : ''}`
    case 'OUT_FOR_DELIVERY':
      return `Order #${input.orderNumber} from ${restaurant} is out for delivery.${deliveryTime ? ` Estimated arrival ${deliveryTime}.` : ''}`
    case 'DELIVERED':
      return `Order #${input.orderNumber} from ${restaurant} was delivered.`
    case 'CANCELLED':
      return `Order #${input.orderNumber} from ${restaurant} was cancelled.`
    default:
      return `Order #${input.orderNumber} from ${restaurant} is now ${statusLabel(input.status)}.`
  }
}
