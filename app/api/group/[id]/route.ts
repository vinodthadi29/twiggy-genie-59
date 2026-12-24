import { z } from 'zod'
import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import { readLimitedJson, RequestBodyTooLargeError } from '@/lib/auth/read-limited-json'
import { TOKEN_PATTERN, commerceErrorResponse, sameOriginOrNoOrigin } from '@/lib/commerce/shared'
import {
  approveGroupOrder,
  cancelGroup,
  createGroupInvite,
  leaveGroup,
  mutateGroupItem,
  placeGroupOrder,
  previewGroupOrder,
  revokeGroupInvite,
  setGroupRestaurant,
  viewGroup,
} from '@/lib/group/service'

const NO_STORE = { 'Cache-Control': 'no-store, private' }

const actionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('set_restaurant'), restaurant_id: z.string().uuid() }).strict(),
  z.object({ action: z.literal('create_invite'), ttl_seconds: z.number().int().min(60).max(86_400).optional() }).strict(),
  z.object({ action: z.literal('revoke_invite'), invite_id: z.string().uuid() }).strict(),
  z.object({
    action: z.literal('item'),
    dish_id: z.string().uuid(),
    mode: z.enum(['add', 'remove', 'set']).optional(),
    quantity: z.number().int().min(0).max(10).optional(),
  }).strict(),
  z.object({ action: z.literal('leave') }).strict(),
  z.object({ action: z.literal('cancel') }).strict(),
  z.object({ action: z.literal('preview'), delivery_address: z.string().trim().min(1).max(240).optional() }).strict(),
  z.object({ action: z.literal('approve'), confirmation_id: z.string().regex(TOKEN_PATTERN) }).strict(),
  z.object({
    action: z.literal('place'),
    confirmation_id: z.string().regex(TOKEN_PATTERN),
    large_order_approval_id: z.string().regex(TOKEN_PATTERN).optional(),
  }).strict(),
])

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ ok: false, code: 'UNAUTHORIZED' }, { status: 401, headers: NO_STORE })
  const { id } = await params
  try {
    return Response.json(await viewGroup(context, id), { headers: NO_STORE })
  } catch (error) {
    return commerceErrorResponse(error)
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOriginOrNoOrigin(request)) {
    return Response.json({ error: 'This request could not be verified.' }, { status: 403 })
  }
  let input: z.infer<typeof actionSchema>
  try {
    input = actionSchema.parse(await readLimitedJson(request, 2048))
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return Response.json({ error: 'Request is too large.' }, { status: 413 })
    return Response.json({ ok: false, code: 'INVALID_REQUEST' }, { status: 400 })
  }

  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ ok: false, code: 'UNAUTHORIZED' }, { status: 401, headers: NO_STORE })
  const { id } = await params

  try {
    let result: Record<string, unknown>
    switch (input.action) {
      case 'set_restaurant':
        result = await setGroupRestaurant(context, id, input.restaurant_id)
        break
      case 'create_invite':
        result = await createGroupInvite(context, id, input.ttl_seconds)
        break
      case 'revoke_invite':
        result = await revokeGroupInvite(context, id, input.invite_id)
        break
      case 'item':
        result = await mutateGroupItem(context, id, { dish_id: input.dish_id, mode: input.mode, quantity: input.quantity })
        break
      case 'leave':
        result = await leaveGroup(context, id)
        break
      case 'cancel':
        result = await cancelGroup(context, id)
        break
      case 'preview':
        result = await previewGroupOrder(context, id, input.delivery_address)
        break
      case 'approve':
        result = await approveGroupOrder(context, input.confirmation_id)
        break
      case 'place':
        result = await placeGroupOrder(context, id, {
          confirmation_id: input.confirmation_id,
          large_order_approval_id: input.large_order_approval_id,
        })
        break
    }
    return Response.json(result, { headers: NO_STORE })
  } catch (error) {
    return commerceErrorResponse(error)
  }
}
