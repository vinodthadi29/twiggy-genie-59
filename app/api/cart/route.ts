import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import { viewCart } from '@/lib/commerce/cart'
import { commerceErrorResponse } from '@/lib/commerce/shared'

export async function GET(request: Request) {
  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in to view your basket.' }, { status: 401 })
  try {
    const cart = await viewCart(context)
    return Response.json(cart, { headers: { 'Cache-Control': 'no-store, private' } })
  } catch (error) {
    return commerceErrorResponse(error)
  }
}
