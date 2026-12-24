import { z } from 'zod'
import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import { applyReorder, previewReorder } from '@/lib/commerce/reorder'
import {
  commerceErrorResponse,
  readOptionalLimitedJson,
  sameOriginOrNoOrigin,
} from '@/lib/commerce/shared'

const requestSchema = z.object({ apply: z.boolean().optional() }).strict()

export const dynamic = 'force-dynamic'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOriginOrNoOrigin(request)) return Response.json({ error: 'This request could not be verified.' }, { status: 403 })
  const { id } = await params

  let input: z.infer<typeof requestSchema>
  try {
    input = requestSchema.parse(await readOptionalLimitedJson(request, 256))
  } catch (error) {
    if (error instanceof Error && error.name === 'RequestBodyTooLargeError') {
      return Response.json({ error: 'Request is too large.' }, { status: 413 })
    }
    return Response.json({ ok: false, code: 'INVALID_REQUEST', error: 'Send { "apply"?: true | false }.' }, { status: 400 })
  }

  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in to reorder.' }, { status: 401 })

  try {
    if (input.apply === true) {
      const result = await applyReorder(context, id)
      return Response.json(result, { headers: { 'Cache-Control': 'no-store, private' } })
    }
    const preview = await previewReorder(context, id)
    return Response.json(preview, { headers: { 'Cache-Control': 'no-store, private' } })
  } catch (error) {
    return commerceErrorResponse(error)
  }
}
