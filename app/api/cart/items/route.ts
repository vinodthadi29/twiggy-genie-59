import { z } from 'zod'
import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import { readLimitedJson, RequestBodyTooLargeError } from '@/lib/auth/read-limited-json'
import { safetyMessage, type SafetyCode } from '@/lib/guardrails/food-safety'

const requestSchema = z.object({ dishId: z.string().uuid(), action: z.enum(['add', 'remove']) }).strict()
const statusByCode: Partial<Record<SafetyCode, number>> = {
  UNAUTHORIZED: 401,
  DISH_UNAVAILABLE: 404,
  BUDGET_EXCEEDED: 409,
}

export async function POST(request: Request) {
  const origin = request.headers.get('origin')
  if (origin && origin !== new URL(request.url).origin) return Response.json({ error: 'This request could not be verified.' }, { status: 403 })

  let input: z.infer<typeof requestSchema>
  try {
    input = requestSchema.parse(await readLimitedJson(request, 2048))
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return Response.json({ error: 'Request is too large.' }, { status: 413 })
    return Response.json({ error: 'Choose a valid menu item.' }, { status: 400 })
  }

  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ error: safetyMessage('UNAUTHORIZED') }, { status: 401 })
  const { data, error } = await context.supabase.rpc('tg_mutate_cart_item', {
    p_dish_id: input.dishId,
    p_action: input.action,
  })
  if (error) return Response.json({ error: 'Could not update your basket safely. Please try again.' }, { status: 500 })

  const result = data as { ok?: boolean; code?: SafetyCode; budget_inr?: number } | null
  if (!result?.ok) {
    const code = result?.code ?? 'DISH_UNAVAILABLE'
    const status = statusByCode[code] ?? (code === 'UNAUTHORIZED' ? 401 : 422)
    return Response.json({ code, error: safetyMessage(code), ...(result?.budget_inr ? { budget_inr: result.budget_inr } : {}) }, { status })
  }
  return Response.json({ ok: true })
}
