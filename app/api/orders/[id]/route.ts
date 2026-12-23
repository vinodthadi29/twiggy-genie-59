import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import { trackOrder } from '@/lib/commerce/orders'
import { commerceErrorResponse } from '@/lib/commerce/shared'

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in to track your order.' }, { status: 401 })
  try {
    const result = await trackOrder(context, id)
    return Response.json(result, { headers: { 'Cache-Control': 'no-store, private' } })
  } catch (error) {
    return commerceErrorResponse(error)
  }
}
