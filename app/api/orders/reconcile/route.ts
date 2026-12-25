import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import { commerceErrorResponse, sameOriginOrNoOrigin } from '@/lib/commerce/shared'
import { reconcileActiveOrders } from '@/lib/genie/tracking-updates'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Active-order polling fallback. Advancing an order through tg_track_order
 * persists every transition in order_status_events; this endpoint runs that
 * reconciliation for the signed-in person's active orders and pushes new
 * statuses into linked Genie conversations. Safe to call repeatedly.
 */
export async function POST(request: Request) {
  if (!sameOriginOrNoOrigin(request)) return Response.json({ error: 'This request could not be verified.' }, { status: 403 })
  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in to refresh your orders.' }, { status: 401 })
  try {
    const result = await reconcileActiveOrders(context)
    return Response.json({ ok: true, ...result }, { headers: { 'Cache-Control': 'no-store, private' } })
  } catch (error) {
    return commerceErrorResponse(error)
  }
}
