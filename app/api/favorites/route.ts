import { z } from 'zod'
import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import { readLimitedJson, RequestBodyTooLargeError } from '@/lib/auth/read-limited-json'
import { commerceErrorResponse, sameOriginOrNoOrigin } from '@/lib/commerce/shared'
import { listFavoriteDishIds, setFavorite } from '@/lib/personalization/taste-memory-server'

export const dynamic = 'force-dynamic'

const bodySchema = z.object({
  dishId: z.string().min(1).max(64),
  favorite: z.boolean().optional(),
}).strict()

const NO_STORE = { 'Cache-Control': 'no-store, private' }

export async function GET(request: Request) {
  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in to see your favourites.' }, { status: 401 })
  try {
    const favoriteDishIds = await listFavoriteDishIds(context)
    return Response.json({ ok: true, favoriteDishIds }, { headers: NO_STORE })
  } catch (error) {
    return commerceErrorResponse(error)
  }
}

export async function POST(request: Request) {
  if (!sameOriginOrNoOrigin(request)) return Response.json({ error: 'This request could not be verified.' }, { status: 403 })
  let body: z.infer<typeof bodySchema>
  try {
    body = bodySchema.parse(await readLimitedJson(request, 512))
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return Response.json({ error: 'Request is too large.' }, { status: 413 })
    return Response.json({ ok: false, code: 'INVALID_REQUEST', error: 'Send { "dishId": "…", "favorite"?: true | false }.' }, { status: 400 })
  }
  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in to save favourites.' }, { status: 401 })
  try {
    const result = await setFavorite(context, { dishId: body.dishId, favorite: body.favorite })
    return Response.json(result, { headers: NO_STORE })
  } catch (error) {
    return commerceErrorResponse(error)
  }
}
