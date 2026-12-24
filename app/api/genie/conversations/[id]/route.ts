import { z } from 'zod'
import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import {
  genieAdmin,
  getConversationForUser,
  legacyRowsToUiMessages,
  listLegacyChatMessages,
  listMessageRows,
  rowToUiMessage,
} from '@/lib/genie/store'
import { coerceStateData } from '@/lib/genie/state-machine'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const idSchema = z.string().uuid()

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!idSchema.safeParse(id).success) return Response.json({ error: 'Conversation not found.' }, { status: 404 })

  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ error: 'Sign in to open this conversation.' }, { status: 401 })

  const admin = genieAdmin()
  let conversation
  try {
    conversation = await getConversationForUser(admin, id, context.user.id)
  } catch {
    return Response.json({ error: 'Could not load the conversation.' }, { status: 500 })
  }
  if (!conversation) return Response.json({ error: 'Conversation not found.' }, { status: 404 })

  try {
    const rows = await listMessageRows(admin, id, context.user.id)
    let messages = rows.map(rowToUiMessage)
    if (messages.length === 0) {
      const legacy = await listLegacyChatMessages(admin, id, context.user.id)
      messages = legacyRowsToUiMessages(legacy)
    }
    const stateData = coerceStateData(conversation.state_data)
    return Response.json(
      {
        id: conversation.id,
        title: conversation.title,
        state: conversation.state,
        stateInfo: {
          constraints: stateData.constraints,
          pendingQuestion: stateData.pending_question,
          lastActionId: stateData.last_action_id,
          lastOrderId: stateData.last_order_id,
        },
        messages,
      },
      { headers: { 'Cache-Control': 'private, no-store' } },
    )
  } catch {
    return Response.json({ error: 'Could not load messages.' }, { status: 500 })
  }
}
