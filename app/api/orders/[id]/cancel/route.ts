import { z } from 'zod'
import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import { cancelOrder } from '@/lib/commerce/orders'
import {
  commerceErrorResponse,
  readOptionalLimitedJson,
  sameOriginOrNoOrigin,
} from '@/lib/commerce/shared'

const requestSchema = z.object({
  reason: z.string().trim().max(200).optional(),
}).strict()

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOriginOrNoOrigin(request)) {
    return Response.json({ error: 'This request could not be verified.' }, { status: 403 })
  }
  const { id } = await params

  let input: z.infer<typeof requestSchema>
  try {
    input = requestSchema.parse(await readOptionalLimitedJson(request, 1024))
  } catch (error) {
    if (error instanceof Error && error.name === 'RequestBodyTooLargeError') {
      return Response.json({ error: 'Request is too large.' }, { status: 413 })
    }
    return Response.json({ ok: false, code: 'INVALID_REQUEST', error: 'Check your cancellation request.' }, { status: 400 })
  }

  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in to cancel this order.' }, { status: 401 })

  try {
    const result = await cancelOrder(context, { order_id: id, reason: input.reason })
    return Response.json(result, { headers: { 'Cache-Control': 'no-store, private' } })
  } catch (error) {
    return commerceErrorResponse(error)
  }
}
