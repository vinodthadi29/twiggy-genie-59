import { z } from 'zod'
import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import { readLimitedJson, RequestBodyTooLargeError } from '@/lib/auth/read-limited-json'
import { placeOrder } from '@/lib/commerce/orders'
import { invalidateGenieOrderApprovals } from '@/lib/genie/order-actions'
import { TOKEN_PATTERN, commerceErrorResponse, sameOriginOrNoOrigin } from '@/lib/commerce/shared'

const requestSchema = z.object({
  confirmation_id: z.string().regex(TOKEN_PATTERN),
  large_order_approval_id: z.string().regex(TOKEN_PATTERN).optional(),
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
    return Response.json({ ok: false, code: 'INVALID_REQUEST', error: 'Review your basket and try again.' }, { status: 400 })
  }

  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in to place this order.' }, { status: 401 })

  try {
    const result = await placeOrder(context, {
      confirmation_id: input.confirmation_id,
      large_order_approval_id: input.large_order_approval_id,
    })
    await invalidateGenieOrderApprovals(context.user.id, 'ORDER_PLACED_ELSEWHERE', { conversationState: null })
    return Response.json(result, { headers: { 'Cache-Control': 'no-store, private' } })
  } catch (error) {
    return commerceErrorResponse(error)
  }
}
