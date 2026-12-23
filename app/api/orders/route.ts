import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import { listOrders } from '@/lib/commerce/orders'
import { commerceErrorResponse } from '@/lib/commerce/shared'

export async function GET(request: Request) {
  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in to see your orders.' }, { status: 401 })
  try {
    const result = await listOrders(context)
    return Response.json(result, { headers: { 'Cache-Control': 'no-store, private' } })
  } catch (error) {
    return commerceErrorResponse(error)
  }
}
