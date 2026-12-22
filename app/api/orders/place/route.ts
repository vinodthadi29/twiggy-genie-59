import { createHash } from 'node:crypto'
import { z } from 'zod'
import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import { readLimitedJson, RequestBodyTooLargeError } from '@/lib/auth/read-limited-json'
import { safetyMessage, type SafetyCode } from '@/lib/guardrails/food-safety'

const requestSchema = z.object({
  token: z.string().regex(/^[a-f0-9]{64}$/),
  approveLargeOrder: z.boolean(),
}).strict()

const statusByCode: Partial<Record<SafetyCode, number>> = {
  UNAUTHORIZED: 401,
  CONFIRMATION_INVALIDATED: 409,
  CONFIRMATION_EXPIRED: 409,
  ADDITIONAL_APPROVAL_REQUIRED: 409,
  BUDGET_EXCEEDED: 409,
  BUDGET_LIMIT_EXCEEDED: 409,
  ALLERGEN_VIOLATION: 422,
  ALLERGEN_DATA_UNKNOWN: 422,
  DIET_VIOLATION: 422,
  DISH_UNAVAILABLE: 422,
  RESTAURANT_CLOSED: 422,
}

export async function POST(request: Request) {
  const origin = request.headers.get('origin')
  if (origin && origin !== new URL(request.url).origin) {
    return Response.json({ error: 'This request could not be verified.' }, { status: 403 })
  }

  let input: z.infer<typeof requestSchema>
  try {
    input = requestSchema.parse(await readLimitedJson(request, 2048))
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return Response.json({ error: 'Request is too large.' }, { status: 413 })
    return Response.json({ error: 'Review your basket and try again.' }, { status: 400 })
  }

  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ code: 'UNAUTHORIZED', error: safetyMessage('UNAUTHORIZED') }, { status: 401 })

  const tokenHash = createHash('sha256').update(input.token).digest('hex')
  const { data, error } = await context.supabase.rpc('tg_place_order', {
    p_token_hash: tokenHash,
    p_approve_large_order: input.approveLargeOrder,
  })
  if (error) return Response.json({ error: 'We could not complete this order. Please review your basket again.' }, { status: 500 })

  const result = data as { ok?: boolean; code?: string; order_id?: string; status?: string; restaurant_confirmation?: string }
  if (!result?.ok) {
    const code = result?.code ?? 'CONFIRMATION_INVALIDATED'
    const message = safetyMessage(code)
    const status = statusByCode[code as SafetyCode] ?? 409
    return Response.json({ code, error: message }, { status, headers: { 'Cache-Control': 'no-store' } })
  }

  return Response.json({
    ok: true,
    orderId: result.order_id,
    status: result.status,
    restaurantConfirmation: result.restaurant_confirmation ?? 'not_requested',
  }, { headers: { 'Cache-Control': 'no-store, private' } })
}
