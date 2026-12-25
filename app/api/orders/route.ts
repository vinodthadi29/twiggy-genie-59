import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import { listOrders } from '@/lib/commerce/orders'
import { isActiveOrderStatus } from '@/lib/commerce/order-status'
import { commerceErrorResponse } from '@/lib/commerce/shared'
import { reconcileActiveOrders } from '@/lib/genie/tracking-updates'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in to see your orders.' }, { status: 401 })
  try {
    const result = await listOrders(context)
    // Active-order polling fallback: listing orders also persists any due
    // lifecycle transitions and mirrors real status changes into Genie chats.
    if (result.orders.some((order) => isActiveOrderStatus(order.status))) {
      try {
        await reconcileActiveOrders(context)
      } catch (syncError) {
        console.error('[orders] reconcile on list failed', { type: syncError instanceof Error ? syncError.name : typeof syncError })
      }
    }
    return Response.json(result, { headers: { 'Cache-Control': 'no-store, private' } })
  } catch (error) {
    return commerceErrorResponse(error)
  }
}
