import {
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  generateId,
  isStepCount,
  streamText,
  toUIMessageStream,
  type UIMessage,
} from 'ai'
import { z } from 'zod'
import { getAuthenticatedUserContext, type AuthenticatedUserContext } from '@/lib/auth/user-context'
import { readLimitedJson, RequestBodyTooLargeError } from '@/lib/auth/read-limited-json'
import { sameOriginOrNoOrigin } from '@/lib/commerce/shared'
import { buildGenieInstructions } from '@/lib/genie/instructions'
import { buildModelTools, connectTwiggyMcp, TOOL_TIMEOUT_MS, type EmitFn, type McpToolSet } from '@/lib/genie/mcp-agent'
import { createPreviewAction, reconcileAction } from '@/lib/genie/order-actions'
import { resolveGenieModel } from '@/lib/genie/provider'
import { syncTrackingUpdatesForOrder } from '@/lib/genie/tracking-updates'
import { MEAL_LABELS, timeContextForCity } from '@/lib/personalization/craving-compass'
import { describeTasteMemory } from '@/lib/personalization/taste-memory'
import { loadTasteMemory } from '@/lib/personalization/taste-memory-server'
import { mcpUrlForRequest, resolveGenieAccessToken } from '@/lib/genie/session'
import {
  coerceStateData,
  extractTrailingQuestion,
  mergeConstraintsFromText,
  resolveConversationState,
} from '@/lib/genie/state-machine'
import {
  deleteAssistantMessagesAfter,
  findMessageByUiId,
  genieAdmin,
  getConversationForUser,
  getLatestPendingAction,
  insertUserMessage,
  invalidatePendingActions,
  listMessageRows,
  saveAssistantMessage,
  rowToUiMessage,
  updateConversationState,
  type GenieAdmin,
} from '@/lib/genie/store'
import {
  MODEL_TOOL_NAMES,
  type CartSummary,
  type GenieMessageMetadata,
  type GenieState,
  type GenieStateData,
  type GenieUIMessage,
  type OrderActionView,
  type ProfileFacts,
} from '@/lib/genie/types'
import { publicActionView } from '@/lib/genie/store'

export const runtime = 'nodejs'
export const maxDuration = 120

const MAX_STEPS = 10
const TOTAL_TIMEOUT_MS = 110_000
const STEP_TIMEOUT_MS = 50_000

const bodySchema = z
  .object({
    conversationId: z.string().uuid(),
    messageId: z.string().min(1).max(128).regex(/^[A-Za-z0-9_.:-]+$/),
    text: z.string().trim().min(1).max(2000),
    regenerate: z.boolean().optional(),
  })
  .strict()

function userFacingStreamError(error: unknown): string {
  const parts = [error instanceof Error ? error.name : '', error instanceof Error ? error.message : '', error instanceof Error && error.cause instanceof Error ? error.cause.message : '']
  const text = parts.join(' ').toLowerCase()
  if (/quota|rate.?limit|429|high demand|too many requests|overloaded|temporarily unavailable/.test(text)) {
    return 'The AI provider is temporarily rate-limited. Nothing was ordered — please try again in a moment.'
  }
  return 'The Genie could not finish this reply. Please try again.'
}

function sanitizeError(error: unknown): string {
  const name = error instanceof Error ? error.name : 'Error'
  const message = error instanceof Error ? error.message : 'Unknown failure'
  return `${name}: ${message}`
    .replace(/Bearer\s+[A-Za-z0-9._~-]+/gi, 'Bearer [redacted]')
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[redacted]')
    .replace(/sk-[A-Za-z0-9_-]{10,}/g, '[redacted]')
    .slice(0, 240)
}

function textFromParts(parts: GenieUIMessage['parts']): string {
  return parts
    .filter((part): part is { type: 'text'; text: string } => part.type === 'text' && typeof (part as { text?: unknown }).text === 'string')
    .map((part) => part.text)
    .join('')
    .trim()
}

function summarizeUsage(usage: unknown) {
  const raw = (usage && typeof usage === 'object' ? usage : {}) as Record<string, unknown>
  return {
    inputTokens: typeof raw.inputTokens === 'number' ? raw.inputTokens : undefined,
    outputTokens: typeof raw.outputTokens === 'number' ? raw.outputTokens : undefined,
    totalTokens: typeof raw.totalTokens === 'number' ? raw.totalTokens : undefined,
    reasoningTokens: typeof raw.reasoningTokens === 'number' ? raw.reasoningTokens : undefined,
  }
}

function partsForModel(message: GenieUIMessage): UIMessage {
  const parts = message.parts.filter((part) => {
    const type = (part as { type?: string }).type ?? ''
    return type === 'text' || type === 'step-start' || type === 'dynamic-tool' || (type.startsWith('tool-') && MODEL_TOOL_NAMES.some((name) => type === `tool-${name}`))
  })
  return { id: message.id, role: message.role, parts } as UIMessage
}

export async function POST(request: Request) {
  if (!sameOriginOrNoOrigin(request)) {
    return Response.json({ error: 'This request could not be verified.' }, { status: 403 })
  }

  let body: z.infer<typeof bodySchema>
  try {
    body = bodySchema.parse(await readLimitedJson(request, 8192))
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return Response.json({ error: 'Request is too large.' }, { status: 413 })
    return Response.json({ error: 'Please send a shorter, valid message.' }, { status: 400 })
  }

  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ error: 'Sign in to start a private conversation.' }, { status: 401 })
  const userId = context.user.id

  const { data: profileRow, error: profileError } = await context.supabase
    .from('profiles')
    .select('display_name, address, city, dietary_preference, allergens, budget_inr, preferred_spice_level')
    .eq('id', userId)
    .maybeSingle()
  if (profileError) return Response.json({ error: 'Could not load your food profile.' }, { status: 503 })
  if (!profileRow) return Response.json({ error: 'Set your food preferences before starting a chat.', needsProfile: true }, { status: 409 })
  if (!profileRow.city) return Response.json({ error: 'Set your city before asking for local menu suggestions.', needsProfile: true }, { status: 409 })
  if (!profileRow.dietary_preference) return Response.json({ error: 'Save your dietary preference before starting a chat.', needsProfile: true }, { status: 409 })

  const modelResult = await resolveGenieModel()
  if (!modelResult.ok) {
    return Response.json(
      {
        error: modelResult.status.message,
        code: 'GENIE_NOT_CONFIGURED',
        configured: false,
        provider: modelResult.status.provider,
        missingKeys: modelResult.status.missingKeys,
      },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const accessToken = await resolveGenieAccessToken(request, context)
  if (!accessToken) return Response.json({ error: 'Your session could not be verified. Sign in again.' }, { status: 401 })

  const admin = genieAdmin()
  const conversation = await getConversationForUser(admin, body.conversationId, userId)
  if (!conversation) return Response.json({ error: 'That conversation is unavailable.' }, { status: 404 })

  let previousState: GenieState = conversation.state
  const stateData = coerceStateData(conversation.state_data)

  // ---- Persist the user turn and load the authoritative history -------------
  if (body.regenerate) {
    const target = await findMessageByUiId(admin, conversation.id, body.messageId)
    if (!target || target.role !== 'user') {
      return Response.json({ error: 'There is no earlier message to retry from here.' }, { status: 409 })
    }
    const existingRows = await listMessageRows(admin, conversation.id, userId)
    const targetIndex = existingRows.findIndex((row) => row.ui_message_id === body.messageId)
    if (targetIndex === -1 || existingRows.slice(targetIndex + 1).some((row) => row.role === 'user')) {
      return Response.json({ error: 'That reply is no longer the latest one. Reload the conversation.' }, { status: 409 })
    }
    await deleteAssistantMessagesAfter(admin, conversation.id, userId, target.created_at)
  } else {
    const existing = await findMessageByUiId(admin, conversation.id, body.messageId)
    if (existing && existing.role !== 'user') {
      return Response.json({ error: 'That message id is already in use.' }, { status: 409 })
    }
    if (!existing) {
      try {
        await insertUserMessage(admin, { conversationId: conversation.id, userId, uiMessageId: body.messageId, text: body.text })
      } catch {
        return Response.json({ error: 'Could not save your message.' }, { status: 500 })
      }
    }
  }

  const rows = await listMessageRows(admin, conversation.id, userId)
  if (rows.length === 0) return Response.json({ error: 'Could not load this conversation.' }, { status: 409 })
  const lastRow = rows.at(-1)
  if (!lastRow || lastRow.role !== 'user') {
    return Response.json({ error: 'The latest message could not be loaded. Reload the conversation and try again.' }, { status: 409 })
  }
  const uiMessages = rows.map(rowToUiMessage)
  const latestUserText = lastRow.content

  // ---- Deterministic constraint extraction + live state --------------------
  const mergedConstraints = mergeConstraintsFromText(latestUserText, stateData.constraints)
  const workingStateData: GenieStateData = { ...stateData, constraints: mergedConstraints, pending_question: null }

  const profileFacts: ProfileFacts = {
    dietary_preference: profileRow.dietary_preference,
    allergens: Array.isArray(profileRow.allergens) ? profileRow.allergens : [],
    budget_inr: typeof profileRow.budget_inr === 'number' ? profileRow.budget_inr : null,
    city: profileRow.city,
  }

  let cart: CartSummary | null = null
  try {
    const { data: cartData } = await context.supabase.rpc('tg_cart_view')
    if (cartData && typeof cartData === 'object' && (cartData as { ok?: boolean }).ok === true) cart = cartData as unknown as CartSummary
  } catch {
    cart = null
  }

  let pendingActionView: OrderActionView | null = null
  try {
    const pendingRow = await getLatestPendingAction(admin, conversation.id)
    if (pendingRow) {
      const reconciled = await reconcileAction(admin, context, pendingRow)
      if (reconciled.status === 'AWAITING_CONFIRMATION' || reconciled.status === 'AWAITING_ADDITIONAL_APPROVAL' || reconciled.status === 'PLACING') {
        if (reconciled.status === 'PLACING') pendingActionView = null
        else pendingActionView = publicActionView(reconciled)
      } else if (pendingRow.status !== reconciled.status) {
        previousState = await reloadConversationState(admin, conversation.id, userId, previousState)
      }
      if (previousState === 'AWAITING_CONFIRMATION' || previousState === 'AWAITING_ADDITIONAL_APPROVAL') {
        if (!pendingActionView) previousState = cart && cart.item_count > 0 ? 'CART_EDITING' : 'DISCOVERY'
      }
    }
  } catch (error) {
    console.error('[genie] pending action lookup failed', { type: error instanceof Error ? error.name : typeof error })
  }

  // ---- Connect to the real Twiggy MCP server --------------------------------
  const mcpUrl = mcpUrlForRequest(request)
  const connection = await openMcpConnection(mcpUrl, accessToken).catch((error: unknown) => {
    console.error('[genie] MCP connection failed', { type: error instanceof Error ? error.name : typeof error })
    return null
  })
  if (!connection) {
    return Response.json(
      { error: 'Genie could not reach the Twiggy ordering tools right now. Please try again.', code: 'MCP_UNAVAILABLE' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    )
  }
  const { client: mcpClient, tools: rawTools } = connection
  const missingTools = MODEL_TOOL_NAMES.filter((name) => !rawTools[name] || typeof rawTools[name].execute !== 'function')
  if (missingTools.length > 0) {
    console.error('[genie] MCP server missing expected tools', { missing: missingTools })
    await mcpClient.close().catch(() => {})
    return Response.json({ error: 'The Twiggy ordering tools are incomplete right now. Please try again.' }, { status: 503 })
  }

  let modelMessages: Awaited<ReturnType<typeof convertToModelMessages>>
  try {
    modelMessages = await convertToModelMessages(uiMessages.map(partsForModel), { ignoreIncompleteToolCalls: true })
  } catch (error) {
    console.error('[genie] history conversion failed', { type: error instanceof Error ? error.name : typeof error })
    await mcpClient.close().catch(() => {})
    return Response.json({ error: 'This conversation history could not be loaded safely. Start a new conversation.' }, { status: 409 })
  }

  // ---- Authenticated preference context for the agent ----------------------
  let tasteMemoryInput: { enabled: boolean; lines: string[]; favoriteNames: string[] } | null = null
  try {
    const memory = await loadTasteMemory(context)
    tasteMemoryInput = {
      enabled: memory.enabled,
      lines: describeTasteMemory(memory.summary, memory.favoriteDishNames),
      favoriteNames: memory.favoriteDishNames,
    }
  } catch (memoryError) {
    console.error('[genie] taste memory unavailable', { type: memoryError instanceof Error ? memoryError.name : typeof memoryError })
  }
  const timeContext = timeContextForCity(profileFacts.city)
  const instructions = buildGenieInstructions({
    profile: {
      ...profileFacts,
      display_name: profileRow.display_name ?? null,
      address: profileRow.address ?? null,
      preferred_spice_level: typeof profileRow.preferred_spice_level === 'number' ? profileRow.preferred_spice_level : null,
    },
    constraints: mergedConstraints,
    state: previousState,
    stateData: workingStateData,
    cart,
    pendingAction: pendingActionView,
    serverInstructions: mcpClient.instructions ?? null,
    tasteMemory: tasteMemoryInput,
    timeContext: {
      city: timeContext.city,
      localTime: timeContext.localTime,
      timezone: timeContext.timezone,
      mealLabel: MEAL_LABELS[timeContext.mealPeriod],
    },
  })

  // ---- Compose the streamed UI response ------------------------------------
  const assistantMessageId = generateId()
  const startedAt = performance.now()
  let stepsCount = 0
  let recordedError: string | null = null
  let finalUsage: GenieMessageMetadata['usage'] = undefined
  let finishReason: string | undefined
  const turn = {
    cartChanged: false,
    previewActionId: null as string | null,
    orderTracked: false,
    orderCancelled: false,
    trackedOrderId: null as string | null,
    usedTools: [] as string[],
    lastCart: null as CartSummary | null,
  }

  const recordError = (error: unknown) => {
    recordedError = recordedError ?? sanitizeError(error)
    const cause = error instanceof Error && error.cause instanceof Error ? sanitizeError(error.cause) : undefined
    console.error('[genie] stream error', {
      type: error instanceof Error ? error.name : typeof error,
      message: sanitizeError(error),
      ...(cause ? { cause } : {}),
    })
  }

  const stream = createUIMessageStream<GenieUIMessage>({
    originalMessages: uiMessages,
    onError: (error) => {
      recordError(error)
      return userFacingStreamError(error)
    },
    execute: async ({ writer }) => {
      writer.write({ type: 'start', messageId: assistantMessageId })
      const emit: EmitFn = (chunk) => writer.write(chunk as Parameters<typeof writer.write>[0])

      const tools = buildModelTools(rawTools, {
        emit,
        admin,
        userId,
        conversationId: conversation.id,
        assistantMessageId,
        profile: profileFacts,
        constraints: mergedConstraints,
        turn,
        onCartChanged: async (latestCart) => {
          turn.cartChanged = true
          turn.lastCart = latestCart
          await invalidatePendingActions(admin, { conversationId: conversation.id }, 'CART_CHANGED')
        },
        onPreviewCreated: async (input) => createPreviewAction({
          admin,
          userId,
          conversationId: conversation.id,
          confirmationId: input.confirmationId,
          expiresAt: input.expiresAt,
          requiresAdditionalApproval: input.requiresAdditionalApproval,
          largeOrderThresholdInr: input.largeOrderThresholdInr,
          totalPaise: input.totalPaise,
          totalInr: input.totalInr,
          fingerprint: input.fingerprint,
          preview: input.preview,
        }),
      })

      const result = streamText({
        model: modelResult.model,
        ...(modelResult.providerOptions ? { providerOptions: modelResult.providerOptions } : {}),
        instructions,
        messages: modelMessages,
        tools,
        stopWhen: isStepCount(MAX_STEPS),
        timeout: {
          totalMs: TOTAL_TIMEOUT_MS,
          stepMs: STEP_TIMEOUT_MS,
          firstChunkMs: 30_000,
          chunkMs: 25_000,
          toolMs: TOOL_TIMEOUT_MS + 5_000,
        },
        maxRetries: 1,
        abortSignal: request.signal,
        toolCallConcurrency: 1,
        onStepEnd: ({ stepNumber }) => {
          stepsCount = Math.max(stepsCount, stepNumber + 1)
        },
        onEnd: ({ usage, steps, finishReason: reason }) => {
          stepsCount = Math.max(stepsCount, steps.length)
          finalUsage = summarizeUsage(usage)
          finishReason = reason
        },
        onError: ({ error }) => {
          recordError(error)
        },
      })

      writer.merge(
        toUIMessageStream({
          stream: result.stream,
          sendStart: false,
          messageMetadata: ({ part }) => {
            if (part.type === 'start') {
              return { provider: modelResult.provider, modelId: modelResult.modelId, createdAt: new Date().toISOString() }
            }
            return undefined
          },
          onError: (error) => {
            recordError(error)
            return userFacingStreamError(error)
          },
        }),
      )
    },
    onEnd: async ({ responseMessage, outcome, isAborted, isCancelled }) => {
      const status: 'completed' | 'failed' | 'aborted' =
        isAborted || isCancelled || outcome.status === 'aborted'
          ? 'aborted'
          : outcome.status === 'failed' || finishReason === 'error'
            ? 'failed'
            : 'completed'
      const text = textFromParts(responseMessage.parts)
      const latencyMs = Math.round(performance.now() - startedAt)

      try {
        if (responseMessage.parts.length > 0) {
          const metadata: GenieMessageMetadata = {
            provider: modelResult.provider,
            modelId: modelResult.modelId,
            status,
            latencyMs,
            ...(stepsCount > 0 ? { steps: stepsCount } : {}),
            ...(finalUsage ? { usage: finalUsage } : {}),
            ...(recordedError ? { error: recordedError } : {}),
            createdAt: new Date().toISOString(),
          }
          const content = text || responseMessage.parts
            .filter((part) => (part as { type?: string }).type === 'data-tool-trace')
            .map((part) => {
              const trace = (part as { data?: { toolName?: string; resultSummary?: string } }).data
              return trace?.resultSummary ? `${trace.toolName}: ${trace.resultSummary}` : ''
            })
            .filter(Boolean)
            .join('\n')
          await saveAssistantMessage(admin, {
            conversationId: conversation.id,
            userId,
            uiMessageId: assistantMessageId,
            parts: responseMessage.parts,
            content,
            status,
            model: modelResult.modelId,
            metadata,
            usage: finalUsage ?? null,
          })
        }

        const pending = await resolvePendingAfterTurn(admin, context, conversation.id)
        let cartItemCount: number | null = turn.lastCart ? turn.lastCart.item_count : cart ? cart.item_count : null
        try {
          const { data: latestCart } = await context.supabase.rpc('tg_cart_view')
          if (latestCart && typeof latestCart === 'object' && (latestCart as { ok?: boolean }).ok === true) {
            cartItemCount = Number((latestCart as { item_count?: number }).item_count ?? 0)
          }
        } catch {
          // keep the last known count
        }

        const trailingQuestion = status === 'completed' ? extractTrailingQuestion(text) : null
        const previewCreated = Boolean(turn.previewActionId)
        const nextState = resolveConversationState({
          previousState,
          pendingActionStatus: pending?.status === 'AWAITING_ADDITIONAL_APPROVAL' || pending?.status === 'AWAITING_CONFIRMATION' ? pending.status : null,
          previewCreated,
          cartChanged: turn.cartChanged,
          cartItemCount,
          orderTracked: turn.orderTracked,
          orderCancelled: turn.orderCancelled,
          assistantEndedWithQuestion: trailingQuestion !== null,
          hasPlacedOrder: Boolean(workingStateData.last_order_id),
        })

        const finalState: GenieState = nextState
        const finalStateData: GenieStateData = {
          constraints: mergedConstraints,
          pending_question: finalState === 'CLARIFICATION' ? trailingQuestion : null,
          last_action_id: pending?.id ?? workingStateData.last_action_id,
          last_order_id: workingStateData.last_order_id,
          last_turn_at: new Date().toISOString(),
        }
        await updateConversationState(admin, conversation.id, userId, finalState, finalStateData)

        // Mirror any persisted lifecycle events for the tracked order into this
        // conversation as structured tracking updates (statuses already shown
        // by a tool card in this chat are skipped).
        const syncOrderId = turn.trackedOrderId ?? workingStateData.last_order_id
        if (syncOrderId) {
          try {
            await syncTrackingUpdatesForOrder({ context, orderId: syncOrderId, admin })
          } catch (syncError) {
            console.error('[genie] tracking update push failed', { type: syncError instanceof Error ? syncError.name : typeof syncError })
          }
        }
      } catch (error) {
        console.error('[genie] post-turn persistence failed', { type: error instanceof Error ? error.name : typeof error })
      } finally {
        await mcpClient.close().catch(() => {})
      }
    },
  })

  return createUIMessageStreamResponse({
    stream,
    headers: {
      'Cache-Control': 'no-store, no-transform',
      'X-Conversation-Id': conversation.id,
      'X-Assistant-Message-Id': assistantMessageId,
    },
  })
}

async function openMcpConnection(url: string, accessToken: string) {
  const client = await connectTwiggyMcp({ url, accessToken })
  try {
    const tools = (await client.tools()) as unknown as McpToolSet
    return { client, tools }
  } catch (error) {
    await client.close().catch(() => {})
    throw error
  }
}

async function reloadConversationState(admin: GenieAdmin, conversationId: string, userId: string, fallback: GenieState): Promise<GenieState> {
  try {
    const fresh = await getConversationForUser(admin, conversationId, userId)
    return fresh?.state ?? fallback
  } catch {
    return fallback
  }
}

async function resolvePendingAfterTurn(admin: GenieAdmin, context: AuthenticatedUserContext, conversationId: string) {
  const row = await getLatestPendingAction(admin, conversationId)
  if (!row) return null
  const reconciled = await reconcileAction(admin, context, row)
  if (reconciled.status === 'AWAITING_CONFIRMATION' || reconciled.status === 'AWAITING_ADDITIONAL_APPROVAL') return reconciled
  return null
}
