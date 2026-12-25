import { z } from 'zod'
import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import { readLimitedJson, RequestBodyTooLargeError } from '@/lib/auth/read-limited-json'
import { commerceErrorResponse, sameOriginOrNoOrigin } from '@/lib/commerce/shared'
import { joinGroup } from '@/lib/group/service'

const joinSchema = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/) }).strict()

export async function POST(request: Request) {
  if (!sameOriginOrNoOrigin(request)) {
    return Response.json({ error: 'This request could not be verified.' }, { status: 403 })
  }
  let input: z.infer<typeof joinSchema>
  try {
    input = joinSchema.parse(await readLimitedJson(request, 1024))
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return Response.json({ error: 'Request is too large.' }, { status: 413 })
    return Response.json({ ok: false, code: 'INVITE_INVALID' }, { status: 404 })
  }

  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ ok: false, code: 'UNAUTHORIZED' }, { status: 401 })
  try {
    return Response.json(await joinGroup(context, input.token), { headers: { 'Cache-Control': 'no-store, private' } })
  } catch (error) {
    return commerceErrorResponse(error)
  }
}
