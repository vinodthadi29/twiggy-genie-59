import { createHash, randomBytes } from 'node:crypto'
import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import { safetyMessage, type SafetyCode } from '@/lib/guardrails/food-safety'

const statusByCode: Partial<Record<SafetyCode, number>> = {
  UNAUTHORIZED: 401,
  EMPTY_CART: 409,
  ADDRESS_REQUIRED: 409,
  BUDGET_EXCEEDED: 409,
  BUDGET_LIMIT_EXCEEDED: 409,
  DISH_UNAVAILABLE: 422,
  RESTAURANT_CLOSED: 422,
  ALLERGEN_DATA_UNKNOWN: 422,
  ALLERGEN_VIOLATION: 422,
  DIET_VIOLATION: 422,
  MIXED_RESTAURANTS: 422,
  INVALID_QUANTITY: 422,
}

export async function POST(request: Request) {
  const origin = request.headers.get('origin')
  if (origin && origin !== new URL(request.url).origin) {
    return Response.json({ error: 'This request could not be verified.' }, { status: 403 })
  }

  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ code: 'UNAUTHORIZED', error: safetyMessage('UNAUTHORIZED') }, { status: 401 })

  const token = randomBytes(32).toString('hex')
  const tokenHash = createHash('sha256').update(token).digest('hex')
  const { data, error } = await context.supabase.rpc('tg_prepare_order', { p_token_hash: tokenHash })
  if (error) return Response.json({ error: 'We could not verify your basket. Please try again.' }, { status: 500 })

  const snapshot = data as {
    ok?: boolean
    code?: string
    total_paise?: number
    requires_large_order_confirmation?: boolean
    expires_in_seconds?: number
    restaurant_id?: string
    lines?: Array<{ dish_id: string; dish_name: string; quantity: number; unit_price_inr: number; line_total_paise: number }>
  }
  if (!snapshot?.ok) {
    const code = snapshot?.code ?? 'INVALID_QUANTITY'
    const message = safetyMessage(code)
    const status = statusByCode[code as SafetyCode] ?? 422
    return Response.json({ code, error: message }, { status, headers: { 'Cache-Control': 'no-store' } })
  }

  return Response.json({
    ok: true,
    token,
    expiresInSeconds: snapshot.expires_in_seconds ?? 600,
    restaurantId: snapshot.restaurant_id,
    totalPaise: snapshot.total_paise,
    requiresLargeOrderConfirmation: snapshot.requires_large_order_confirmation === true,
    lines: snapshot.lines ?? [],
    restaurantConfirmation: 'not_requested',
  }, { headers: { 'Cache-Control': 'no-store, private' } })
}
