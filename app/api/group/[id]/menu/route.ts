import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import { commerceErrorResponse } from '@/lib/commerce/shared'
import { getGroupMenu } from '@/lib/group/service'

const NO_STORE = { 'Cache-Control': 'no-store, private' }

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ ok: false, code: 'UNAUTHORIZED' }, { status: 401, headers: NO_STORE })
  const { id } = await params
  try {
    return Response.json(await getGroupMenu(context, id), { headers: NO_STORE })
  } catch (error) {
    return commerceErrorResponse(error)
  }
}
