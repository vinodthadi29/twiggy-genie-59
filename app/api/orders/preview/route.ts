import { z } from 'zod'
import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import { previewOrder } from '@/lib/commerce/orders'
import { invalidateGenieOrderApprovals } from '@/lib/genie/order-actions'
import {
  commerceErrorResponse,
  readOptionalLimitedJson,
  sameOriginOrNoOrigin,
} from '@/lib/commerce/shared'

const requestSchema = z.object({
  delivery_address: z.string().trim().max(240).optional(),
}).strict()

export async function POST(request: Request) {
  if (!sameOriginOrNoOrigin(request)) {
    return Response.json({ error: 'This request could not be verified.' }, { status: 403 })
  }

  let input: z.infer<typeof requestSchema>
  try {
    input = requestSchema.parse(await readOptionalLimitedJson(request, 2048))
  } catch (error) {
    if (error instanceof Error && error.name === 'RequestBodyTooLargeError') {
      return Response.json({ error: 'Request is too large.' }, { status: 413 })
    }
    return Response.json({ ok: false, code: 'INVALID_REQUEST', error: 'Review your basket and try again.' }, { status: 400 })
  }

  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in to review your order.' }, { status: 401 })

  try {
    const result = await previewOrder(context, { delivery_address: input.delivery_address })
    await invalidateGenieOrderApprovals(context.user.id, 'SUPERSEDED')
    return Response.json(result, { headers: { 'Cache-Control': 'no-store, private' } })
  } catch (error) {
    return commerceErrorResponse(error)
  }
}
