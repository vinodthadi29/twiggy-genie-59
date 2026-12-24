import { z } from 'zod'
import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import { getActionStatus } from '@/lib/genie/order-actions'
import { genieAdmin } from '@/lib/genie/store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!z.string().uuid().safeParse(id).success) return Response.json({ error: 'Preview not found.' }, { status: 404 })
  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ error: 'Sign in to view this preview.' }, { status: 401 })
  try {
    const action = await getActionStatus({ admin: genieAdmin(), context, actionId: id })
    if (!action) return Response.json({ error: 'Preview not found.' }, { status: 404 })
    return Response.json({ ok: true, action }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch {
    return Response.json({ error: 'Could not load this preview.' }, { status: 500 })
  }
}
