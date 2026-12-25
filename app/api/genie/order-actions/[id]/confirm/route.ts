import { z } from 'zod'
import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import { confirmOrderAction } from '@/lib/genie/order-actions'
import { mcpUrlForRequest, resolveGenieAccessToken } from '@/lib/genie/session'
import { genieAdmin } from '@/lib/genie/store'
import { sameOriginOrNoOrigin } from '@/lib/commerce/shared'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!sameOriginOrNoOrigin(request)) {
    return Response.json({ ok: false, code: 'FORBIDDEN', error: 'This request could not be verified.' }, { status: 403 })
  }
  if (!z.string().uuid().safeParse(id).success) {
    return Response.json({ ok: false, code: 'NOT_FOUND', error: 'That order preview is no longer available.' }, { status: 404 })
  }
  const context = await getAuthenticatedUserContext(request)
  if (!context) {
    return Response.json({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in to confirm this order.' }, { status: 401 })
  }
  const accessToken = await resolveGenieAccessToken(request, context)
  if (!accessToken) {
    return Response.json({ ok: false, code: 'UNAUTHORIZED', error: 'Your session could not be verified. Sign in again.' }, { status: 401 })
  }

  try {
    const result = await confirmOrderAction({
      admin: genieAdmin(),
      context,
      actionId: id,
      accessToken,
      mcpUrl: mcpUrlForRequest(request),
    })
    return Response.json(result.body, { status: result.status, headers: { 'Cache-Control': 'no-store, private' } })
  } catch (error) {
    console.error('[genie] confirm action failed', { type: error instanceof Error ? error.name : typeof error })
    return Response.json(
      { ok: false, code: 'SERVICE_UNAVAILABLE', error: 'We could not complete that confirmation right now. Check Orders before trying again.' },
      { status: 503, headers: { 'Cache-Control': 'no-store, private' } },
    )
  }
}
