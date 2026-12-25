import type { AuthenticatedUserContext } from '@/lib/auth/user-context'
import { trackOrder, type TrackedOrder } from '@/lib/commerce/orders'
import {
  ACTIVE_ORDER_STATUSES,
  TRACKING_PUSH_STATUSES,
  orderNumber,
  statusLabel,
  trackingSummaryText,
} from '@/lib/commerce/order-status'
import { genieAdmin, saveAssistantMessage, type GenieAdmin } from './store'
import type { TrackingUpdateData } from './types'

export function trackingMessageId(orderId: string, status: string): string {
  return `tracking:${orderId}:${status}`
}

/** True when a stored message already shows this order status (tool card or update card). */
function messagesShowStatus(messageParts: unknown[], orderId: string, status: string): boolean {
  for (const parts of messageParts) {
    if (!Array.isArray(parts)) continue
    for (const raw of parts) {
      if (!raw || typeof raw !== 'object') continue
      const part = raw as Record<string, unknown>
      if (part.type === 'data-tracking-update') {
        const data = part.data as { orderId?: unknown; status?: unknown } | undefined
        if (data && data.orderId === orderId && data.status === status) return true
      } else if (typeof part.type === 'string' && part.type.startsWith('tool-') && part.state === 'output-available') {
        const output = part.output as { ok?: unknown; order?: { id?: unknown; status?: unknown } } | undefined
        if (output && output.ok === true && output.order && output.order.id === orderId && output.order.status === status) return true
      }
    }
  }
  return false
}

/**
 * Finds conversations that belong to this user and are linked to the order,
 * then appends one structured tracking-update message per lifecycle status
 * that has actually been persisted in `order_status_events` and not pushed yet.
 * Deterministic message ids make every call idempotent and safe to retry.
 */
export async function syncTrackingUpdatesForOrder(input: {
  context: AuthenticatedUserContext
  orderId: string
  tracked?: TrackedOrder
  excludeStatuses?: string[]
  admin?: GenieAdmin
}): Promise<{ pushed: number }> {
  const { context, orderId } = input
  const tracked = input.tracked ?? await trackOrder(context, orderId)
  const order = tracked.order
  const eventByStatus = new Map<string, { status: string; note: string | null; created_at: string }>()
  for (const event of tracked.events) {
    const existing = eventByStatus.get(event.status)
    if (!existing || event.created_at < existing.created_at) eventByStatus.set(event.status, event)
  }

  const statuses = TRACKING_PUSH_STATUSES.filter(
    (status) => eventByStatus.has(status) && !(input.excludeStatuses ?? []).includes(status),
  )
  if (statuses.length === 0) return { pushed: 0 }

  const admin = input.admin ?? genieAdmin()
  const conversationIds = new Set<string>()

  const { data: actionRows } = await admin
    .from('genie_order_actions')
    .select('conversation_id')
    .eq('user_id', context.user.id)
    .eq('order_id', orderId)
    .limit(10)
  for (const row of (actionRows ?? []) as Array<{ conversation_id: string }>) conversationIds.add(row.conversation_id)

  const { data: linkedConversations } = await admin
    .from('conversations')
    .select('id')
    .eq('user_id', context.user.id)
    .contains('state_data', { last_order_id: orderId })
    .limit(10)
  for (const row of (linkedConversations ?? []) as Array<{ id: string }>) conversationIds.add(row.id)

  if (conversationIds.size === 0) return { pushed: 0 }

  const items = tracked.items.map((item) => ({ dish_name: item.dish_name, quantity: item.quantity }))
  const number = orderNumber(order.id)
  let pushed = 0

  for (const conversationId of conversationIds) {
    const { data: recentMessages } = await admin
      .from('messages')
      .select('parts')
      .eq('conversation_id', conversationId)
      .eq('user_id', context.user.id)
      .order('created_at', { ascending: false })
      .limit(40)
    const shownParts = ((recentMessages ?? []) as Array<{ parts: unknown }>).map((row) => row.parts)

    for (const status of statuses) {
      const event = eventByStatus.get(status)!
      if (messagesShowStatus(shownParts, orderId, status)) continue
      const uiMessageId = trackingMessageId(orderId, status)
      const { data: existing } = await admin
        .from('messages')
        .select('id')
        .eq('conversation_id', conversationId)
        .eq('ui_message_id', uiMessageId)
        .maybeSingle()
      if (existing) continue

      const data: TrackingUpdateData = {
        orderId: order.id,
        orderNumber: number,
        status,
        statusLabel: statusLabel(status),
        note: event.note,
        occurredAt: event.created_at,
        restaurantName: order.restaurant_name,
        etaMinutes: order.eta_minutes,
        estimatedDeliveryAt: order.estimated_delivery_at,
        canCancel: order.can_cancel,
        cancellationPolicy: order.cancellation_policy,
        deliveryAddress: order.delivery_address,
        items,
      }
      const text = trackingSummaryText({
        orderNumber: number,
        status,
        restaurantName: order.restaurant_name,
        estimatedDeliveryAt: order.estimated_delivery_at,
        note: event.note,
      })
      await saveAssistantMessage(admin, {
        conversationId,
        userId: context.user.id,
        uiMessageId,
        parts: [
          { type: 'text', text },
          { type: 'data-tracking-update', id: uidFor(orderId, status), data },
        ],
        content: text,
        status: 'completed',
        model: null,
        metadata: { status: 'completed', createdAt: event.created_at, tracking: true },
        usage: null,
      })
      pushed += 1
    }
    await admin
      .from('conversations')
      .update({ state: 'TRACKING', updated_at: new Date().toISOString() })
      .eq('id', conversationId)
      .eq('user_id', context.user.id)
  }

  return { pushed }
}

function uidFor(orderId: string, status: string): string {
  return `tracking-${orderId.slice(0, 8)}-${status.toLowerCase()}`
}

/**
 * Active-order polling fallback: advances every active order the signed-in
 * person owns (persisting real transitions through tg_track_order) and pushes
 * any new status into linked Genie conversations. No scheduler is required.
 */
export async function reconcileActiveOrders(context: AuthenticatedUserContext): Promise<{ checked: number; changed: number; pushed: number }> {
  const admin = genieAdmin()
  const { data, error } = await admin
    .from('orders')
    .select('id, status')
    .eq('user_id', context.user.id)
    .in('status', [...ACTIVE_ORDER_STATUSES])
    .order('created_at', { ascending: false })
    .limit(10)
  if (error) return { checked: 0, changed: 0, pushed: 0 }

  let changed = 0
  let pushed = 0
  for (const row of (data ?? []) as Array<{ id: string; status: string }>) {
    try {
      const tracked = await trackOrder(context, row.id)
      if (tracked.order.status !== row.status) changed += 1
      const result = await syncTrackingUpdatesForOrder({ context, orderId: row.id, tracked, admin })
      pushed += result.pushed
    } catch (syncError) {
      console.error('[genie] active order reconcile failed', { type: syncError instanceof Error ? syncError.name : typeof syncError })
    }
  }
  return { checked: (data ?? []).length, changed, pushed }
}
