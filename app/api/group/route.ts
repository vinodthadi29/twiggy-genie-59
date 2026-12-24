import { z } from 'zod'
import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import { readLimitedJson, RequestBodyTooLargeError } from '@/lib/auth/read-limited-json'
import { commerceErrorResponse, sameOriginOrNoOrigin } from '@/lib/commerce/shared'
import { createGroup, listGroups } from '@/lib/group/service'

const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  restaurant_id: z.string().uuid().optional(),
}).strict()

const NO_STORE = { 'Cache-Control': 'no-store, private' }

export async function GET(request: Request) {
  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ ok: false, code: 'UNAUTHORIZED' }, { status: 401, headers: NO_STORE })
  try {
    return Response.json(await listGroups(context), { headers: NO_STORE })
  } catch (error) {
    return commerceErrorResponse(error)
  }
}

export async function POST(request: Request) {
  if (!sameOriginOrNoOrigin(request)) {
    return Response.json({ error: 'This request could not be verified.' }, { status: 403 })
  }
  let input: z.infer<typeof createSchema>
  try {
    input = createSchema.parse(await readLimitedJson(request, 2048))
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return Response.json({ error: 'Request is too large.' }, { status: 413 })
    return Response.json({ ok: false, code: 'INVALID_REQUEST', error: 'Give this group order a name (1–120 characters).' }, { status: 400 })
  }

  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ ok: false, code: 'UNAUTHORIZED' }, { status: 401, headers: NO_STORE })
  try {
    return Response.json(await createGroup(context, input), { headers: NO_STORE })
  } catch (error) {
    return commerceErrorResponse(error)
  }
}
