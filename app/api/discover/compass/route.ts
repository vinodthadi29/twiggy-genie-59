import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import { getCompassPayload } from '@/lib/personalization/compass-service'
import { commerceErrorResponse } from '@/lib/commerce/shared'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const context = await getAuthenticatedUserContext(request)
  if (!context) {
    return Response.json({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in to see your Craving Compass.' }, { status: 401 })
  }
  try {
    const payload = await getCompassPayload(context)
    return Response.json(payload, { headers: { 'Cache-Control': 'no-store, private' } })
  } catch (error) {
    return commerceErrorResponse(error)
  }
}
