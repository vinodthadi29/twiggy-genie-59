import { z } from 'zod'
import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import { readLimitedJson, RequestBodyTooLargeError } from '@/lib/auth/read-limited-json'
import { approveLargeOrder } from '@/lib/commerce/orders'
import { TOKEN_PATTERN, commerceErrorResponse, sameOriginOrNoOrigin } from '@/lib/commerce/shared'

const requestSchema = z.object({
  confirmation_id: z.string().regex(TOKEN_PATTERN),
}).strict()

export async function POST(request: Request) {
  if (!sameOriginOrNoOrigin(request)) {
    return Response.json({ error: 'This request could not be verified.' }, { status: 403 })
  }

  let input: z.infer<typeof requestSchema>
  try {
    input = requestSchema.parse(await readLimitedJson(request, 1024))
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return Response.json({ error: 'Request is too large.' }, { status: 413 })
    return Response.json({ ok: false, code: 'INVALID_REQUEST', error: 'Review your order and try again.' }, { status: 400 })
  }

  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in to approve this order.' }, { status: 401 })

  try {
    const result = await approveLargeOrder(context, { confirmation_id: input.confirmation_id })
    return Response.json(result, { headers: { 'Cache-Control': 'no-store, private' } })
  } catch (error) {
    return commerceErrorResponse(error)
  }
}
