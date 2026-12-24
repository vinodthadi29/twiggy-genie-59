import { z } from 'zod'
import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import { readLimitedJson, RequestBodyTooLargeError } from '@/lib/auth/read-limited-json'
import { sameOriginOrNoOrigin } from '@/lib/commerce/shared'
import { createConversation, genieAdmin, listConversations } from '@/lib/genie/store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const createSchema = z.object({ title: z.string().trim().max(80).optional() }).strict()

export async function GET(request: Request) {
  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ error: 'Sign in to see your conversations.' }, { status: 401 })
  try {
    const conversations = await listConversations(genieAdmin(), context.user.id)
    return Response.json(
      conversations.map((conversation) => ({
        id: conversation.id,
        title: conversation.title,
        state: conversation.state,
        updated_at: conversation.updated_at,
      })),
      { headers: { 'Cache-Control': 'private, no-store' } },
    )
  } catch {
    return Response.json({ error: 'Could not load conversations.' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  if (!sameOriginOrNoOrigin(request)) return Response.json({ error: 'This request could not be verified.' }, { status: 403 })
  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ error: 'Sign in to start a private conversation.' }, { status: 401 })

  let input: z.infer<typeof createSchema> = {}
  try {
    const raw = await readLimitedJson(request, 1024).catch((error) => {
      if (error instanceof RequestBodyTooLargeError) throw error
      return {}
    })
    input = createSchema.parse(raw ?? {})
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return Response.json({ error: 'Request is too large.' }, { status: 413 })
    return Response.json({ error: 'Send a valid conversation title.' }, { status: 400 })
  }

  try {
    const conversation = await createConversation(genieAdmin(), context.user.id, input.title ?? 'New conversation')
    return Response.json(
      { id: conversation.id, title: conversation.title, state: conversation.state, updated_at: conversation.updated_at },
      { status: 201, headers: { 'Cache-Control': 'private, no-store' } },
    )
  } catch {
    return Response.json({ error: 'Could not start a conversation.' }, { status: 500 })
  }
}
