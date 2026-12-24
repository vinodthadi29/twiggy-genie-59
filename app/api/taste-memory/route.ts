import { z } from 'zod'
import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import { readLimitedJson, RequestBodyTooLargeError } from '@/lib/auth/read-limited-json'
import { commerceErrorResponse, sameOriginOrNoOrigin } from '@/lib/commerce/shared'
import { clearTasteMemory, loadTasteMemory, setTasteMemoryEnabled } from '@/lib/personalization/taste-memory-server'

export const dynamic = 'force-dynamic'

const patchSchema = z.object({ enabled: z.boolean() }).strict()

const NO_STORE = { 'Cache-Control': 'no-store, private' }

export async function GET(request: Request) {
  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in to see your Taste Memory.' }, { status: 401 })
  try {
    const view = await loadTasteMemory(context)
    return Response.json({ ok: true, ...view }, { headers: NO_STORE })
  } catch (error) {
    return commerceErrorResponse(error)
  }
}

export async function PATCH(request: Request) {
  if (!sameOriginOrNoOrigin(request)) return Response.json({ error: 'This request could not be verified.' }, { status: 403 })
  let body: z.infer<typeof patchSchema>
  try {
    body = patchSchema.parse(await readLimitedJson(request, 512))
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return Response.json({ error: 'Request is too large.' }, { status: 413 })
    return Response.json({ ok: false, code: 'INVALID_REQUEST', error: 'Send { "enabled": true | false }.' }, { status: 400 })
  }
  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in to change Taste Memory.' }, { status: 401 })
  try {
    const view = await setTasteMemoryEnabled(context, body.enabled)
    return Response.json({ ok: true, ...view }, { headers: NO_STORE })
  } catch (error) {
    return commerceErrorResponse(error)
  }
}

export async function DELETE(request: Request) {
  if (!sameOriginOrNoOrigin(request)) return Response.json({ error: 'This request could not be verified.' }, { status: 403 })
  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in to clear Taste Memory.' }, { status: 401 })
  try {
    const view = await clearTasteMemory(context)
    return Response.json({ ok: true, cleared: true, ...view }, { headers: NO_STORE })
  } catch (error) {
    return commerceErrorResponse(error)
  }
}
