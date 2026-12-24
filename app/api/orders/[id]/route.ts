import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import { trackOrder } from '@/lib/commerce/orders'
import { commerceErrorResponse } from '@/lib/commerce/shared'
import { syncTrackingUpdatesForOrder } from '@/lib/genie/tracking-updates'

export const dynamic = 'force-dynamic'

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in to track your order.' }, { status: 401 })
  try {
    const result = await trackOrder(context, id)
    // Polling fallback: reading an order persists any due transition (inside
    // tg_track_order) and mirrors real status changes into linked Genie chats.
    try {
      await syncTrackingUpdatesForOrder({ context, orderId: id, tracked: result })
    } catch (syncError) {
      console.error('[orders] tracking push failed', { type: syncError instanceof Error ? syncError.name : typeof syncError })
    }
    return Response.json(result, { headers: { 'Cache-Control': 'no-store, private' } })
  } catch (error) {
    return commerceErrorResponse(error)
  }
}
