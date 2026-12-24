import { z } from 'zod'
import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import { genieAdmin, getConversationForUser } from '@/lib/genie/store'
import { coerceStateData } from '@/lib/genie/state-machine'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!z.string().uuid().safeParse(id).success) return Response.json({ error: 'Conversation not found.' }, { status: 404 })
  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ error: 'Sign in to view this conversation.' }, { status: 401 })
  try {
    const conversation = await getConversationForUser(genieAdmin(), id, context.user.id)
    if (!conversation) return Response.json({ error: 'Conversation not found.' }, { status: 404 })
    const stateData = coerceStateData(conversation.state_data)
    return Response.json(
      {
        state: conversation.state,
        constraints: stateData.constraints,
        pendingQuestion: stateData.pending_question,
        lastActionId: stateData.last_action_id,
        lastOrderId: stateData.last_order_id,
      },
      { headers: { 'Cache-Control': 'private, no-store' } },
    )
  } catch {
    return Response.json({ error: 'Could not load the conversation state.' }, { status: 500 })
  }
}
