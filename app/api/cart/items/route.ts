import { z } from 'zod'
import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import { readLimitedJson, RequestBodyTooLargeError } from '@/lib/auth/read-limited-json'
import { mutateCart } from '@/lib/commerce/cart'
import { commerceErrorResponse, sameOriginOrNoOrigin } from '@/lib/commerce/shared'
import { invalidateGenieOrderApprovals } from '@/lib/genie/order-actions'

const requestSchema = z.object({
  dishId: z.string().uuid(),
  action: z.enum(['add', 'remove', 'set', 'replace']),
  quantity: z.number().int().min(0).max(10).optional(),
}).strict()

export async function POST(request: Request) {
  if (!sameOriginOrNoOrigin(request)) {
    return Response.json({ error: 'This request could not be verified.' }, { status: 403 })
  }

  let input: z.infer<typeof requestSchema>
  try {
    input = requestSchema.parse(await readLimitedJson(request, 2048))
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return Response.json({ error: 'Request is too large.' }, { status: 413 })
    return Response.json({ ok: false, code: 'INVALID_REQUEST', error: 'Choose a valid menu item and quantity.' }, { status: 400 })
  }

  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in to update your basket.' }, { status: 401 })

  try {
    const result = await mutateCart(context, {
      dish_id: input.dishId,
      action: input.action,
      quantity: input.quantity,
    })
    await invalidateGenieOrderApprovals(context.user.id, 'CART_CHANGED')
    return Response.json(result, { headers: { 'Cache-Control': 'no-store, private' } })
  } catch (error) {
    return commerceErrorResponse(error)
  }
}
