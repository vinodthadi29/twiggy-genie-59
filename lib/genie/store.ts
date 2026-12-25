import { createAdminClient } from '@/lib/supabase/admin'
import { redactSecrets } from './order-security'
import { emptyConstraints } from './state-machine'
import {
  MODEL_TOOL_NAMES,
  type GenieMessageMetadata,
  type GenieState,
  type GenieStateData,
  type GenieUIMessage,
  type OrderActionStatus,
  type OrderActionView,
  type OrderPreviewView,
  type OrderReceiptView,
  type SafetyCheck,
} from './types'

export type GenieAdmin = ReturnType<typeof createAdminClient>

export function genieAdmin(): GenieAdmin {
  return createAdminClient()
}

export type ConversationRow = {
  id: string
  user_id: string
  title: string
  state: GenieState
  state_data: unknown
  created_at: string
  updated_at: string
}

export type MessageRow = {
  id: string
  conversation_id: string
  user_id: string
  role: string
  content: string
  metadata: unknown
  ui_message_id: string | null
  parts: unknown
  status: string
  model: string | null
  usage: unknown
  created_at: string
}

export type OrderActionRow = {
  id: string
  user_id: string
  conversation_id: string
  status: OrderActionStatus
  confirmation_sealed: string
  confirmation_expires_at: string
  cart_fingerprint: string
  total_paise: number
  total_inr: number
  large_order_required: boolean
  large_order_threshold_inr: number
  approval_sealed: string | null
  approval_expires_at: string | null
  preview: unknown
  receipt: unknown
  order_id: string | null
  placed_at: string | null
  invalidated_at: string | null
  invalidated_reason: string | null
  created_at: string
  updated_at: string
}

const PENDING_ACTION_STATUSES: OrderActionStatus[] = ['AWAITING_CONFIRMATION', 'AWAITING_ADDITIONAL_APPROVAL']
const ACTIVE_ACTION_STATUSES: OrderActionStatus[] = ['AWAITING_CONFIRMATION', 'AWAITING_ADDITIONAL_APPROVAL', 'PLACING']

export function defaultStateData(): GenieStateData {
  return {
    constraints: emptyConstraints(),
    pending_question: null,
    last_action_id: null,
    last_order_id: null,
    last_turn_at: null,
  }
}

export async function createConversation(admin: GenieAdmin, userId: string, title: string) {
  const { data, error } = await admin
    .from('conversations')
    .insert({ user_id: userId, title: title.slice(0, 80) || 'New conversation', state: 'DISCOVERY', state_data: defaultStateData() })
    .select('id, title, state, state_data, created_at, updated_at')
    .single()
  if (error || !data) throw new Error('Could not start a conversation.')
  return data as unknown as ConversationRow
}

export async function getConversationForUser(admin: GenieAdmin, conversationId: string, userId: string) {
  const { data, error } = await admin
    .from('conversations')
    .select('id, user_id, title, state, state_data, created_at, updated_at')
    .eq('id', conversationId)
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw new Error('Could not load the conversation.')
  return (data as unknown as ConversationRow | null) ?? null
}

export async function listConversations(admin: GenieAdmin, userId: string) {
  const { data, error } = await admin
    .from('conversations')
    .select('id, title, state, updated_at')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false })
    .limit(40)
  if (error) throw new Error('Could not load conversations.')
  return (data ?? []) as unknown as Array<{ id: string; title: string; state: GenieState; updated_at: string }>
}

export async function updateConversationState(
  admin: GenieAdmin,
  conversationId: string,
  userId: string,
  state: GenieState,
  stateData: GenieStateData,
  extra: { title?: string } = {},
) {
  const patch: Record<string, unknown> = {
    state,
    state_data: stateData,
    updated_at: new Date().toISOString(),
    ...(extra.title ? { title: extra.title.slice(0, 80) } : {}),
  }
  const { error } = await admin.from('conversations').update(patch).eq('id', conversationId).eq('user_id', userId)
  if (error) console.error('[genie] conversation state update failed', { code: error.code ?? 'unknown' })
}

export async function touchConversation(admin: GenieAdmin, conversationId: string, userId: string) {
  const { error } = await admin.from('conversations').update({ updated_at: new Date().toISOString() }).eq('id', conversationId).eq('user_id', userId)
  if (error) console.error('[genie] conversation touch failed', { code: error.code ?? 'unknown' })
}

export async function insertUserMessage(
  admin: GenieAdmin,
  input: { conversationId: string; userId: string; uiMessageId: string; text: string },
) {
  const row = {
    conversation_id: input.conversationId,
    user_id: input.userId,
    role: 'user',
    content: input.text,
    ui_message_id: input.uiMessageId,
    parts: [{ type: 'text', text: input.text }],
    status: 'completed',
    metadata: {},
  }
  const { error } = await admin.from('messages').upsert(row, { onConflict: 'conversation_id,ui_message_id', ignoreDuplicates: true })
  if (error) throw new Error('Could not save your message.')
}

export async function findMessageByUiId(admin: GenieAdmin, conversationId: string, uiMessageId: string) {
  const { data } = await admin
    .from('messages')
    .select('id, created_at, role')
    .eq('conversation_id', conversationId)
    .eq('ui_message_id', uiMessageId)
    .maybeSingle()
  return (data as unknown as { id: string; created_at: string; role: string } | null) ?? null
}

export async function deleteAssistantMessagesAfter(admin: GenieAdmin, conversationId: string, userId: string, afterIso: string) {
  const { error } = await admin
    .from('messages')
    .delete()
    .eq('conversation_id', conversationId)
    .eq('user_id', userId)
    .eq('role', 'assistant')
    .gt('created_at', afterIso)
  if (error) console.error('[genie] could not clear previous reply', { code: error.code ?? 'unknown' })
}

export async function listMessageRows(admin: GenieAdmin, conversationId: string, userId: string) {
  const { data, error } = await admin
    .from('messages')
    .select('id, conversation_id, user_id, role, content, metadata, ui_message_id, parts, status, model, usage, created_at')
    .eq('conversation_id', conversationId)
    .eq('user_id', userId)
    .in('role', ['user', 'assistant'])
    .order('created_at', { ascending: true })
    .limit(80)
  if (error) throw new Error('Could not load messages.')
  return (data ?? []) as unknown as MessageRow[]
}

export async function listLegacyChatMessages(admin: GenieAdmin, conversationId: string, userId: string) {
  const { data, error } = await admin
    .from('chat_messages')
    .select('id, role, content, created_at')
    .eq('conversation_id', conversationId)
    .eq('user_id', userId)
    .in('role', ['user', 'assistant'])
    .order('created_at', { ascending: true })
    .limit(80)
  if (error) return []
  return (data ?? []) as unknown as Array<{ id: string; role: string; content: string; created_at: string }>
}

export async function saveAssistantMessage(
  admin: GenieAdmin,
  input: {
    conversationId: string
    userId: string
    uiMessageId: string
    parts: unknown[]
    content: string
    status: 'completed' | 'failed' | 'aborted'
    model: string | null
    metadata: GenieMessageMetadata
    usage: unknown
  },
) {
  const row = {
    conversation_id: input.conversationId,
    user_id: input.userId,
    role: 'assistant',
    content: input.content.slice(0, 20000),
    ui_message_id: input.uiMessageId,
    parts: input.parts,
    status: input.status,
    model: input.model,
    usage: input.usage,
    metadata: input.metadata,
  }
  const { error } = await admin.from('messages').upsert(row, { onConflict: 'conversation_id,ui_message_id' })
  if (error) console.error('[genie] could not save assistant message', { code: error.code ?? 'unknown' })
}

const ALLOWED_TOOL_TYPES = new Set<string>(MODEL_TOOL_NAMES.map((name) => `tool-${name}`))

export function sanitizeStoredParts(parts: unknown, fallbackText = ''): unknown[] {
  const cleaned: unknown[] = []
  if (Array.isArray(parts)) {
    for (const raw of parts) {
      if (!raw || typeof raw !== 'object') continue
      const part = raw as Record<string, unknown>
      const type = part.type
      if (type === 'text' && typeof part.text === 'string') {
        cleaned.push({ type: 'text', text: part.text })
        continue
      }
      if (type === 'step-start') {
        cleaned.push({ type: 'step-start' })
        continue
      }
      if (typeof type === 'string' && (ALLOWED_TOOL_TYPES.has(type) || type === 'dynamic-tool')) {
        if (type === 'dynamic-tool' && !MODEL_TOOL_NAMES.includes(part.toolName as (typeof MODEL_TOOL_NAMES)[number])) continue
        const state = typeof part.state === 'string' ? part.state : 'input-available'
        if (!['input-streaming', 'input-available', 'output-available', 'output-error'].includes(state)) continue
        const base: Record<string, unknown> = {
          type,
          toolCallId: typeof part.toolCallId === 'string' ? part.toolCallId : `tool-${cleaned.length}`,
          state,
        }
        if (type === 'dynamic-tool') base.toolName = part.toolName
        if (part.input !== undefined) base.input = redactSecrets(part.input)
        if (part.rawInput !== undefined) base.rawInput = redactSecrets(part.rawInput)
        if (state === 'output-available' && part.output !== undefined) base.output = redactSecrets(part.output)
        if (state === 'output-error' && typeof part.errorText === 'string') base.errorText = part.errorText.slice(0, 500)
        cleaned.push(base)
        continue
      }
      if (type === 'data-tracking-update' && part.data && typeof part.data === 'object') {
        const data = part.data as Record<string, unknown>
        const status = typeof data.status === 'string' ? data.status.slice(0, 32) : ''
        if (!status) continue
        cleaned.push({
          type,
          ...(typeof part.id === 'string' ? { id: part.id } : {}),
          data: {
            orderId: typeof data.orderId === 'string' ? data.orderId : '',
            orderNumber: typeof data.orderNumber === 'string' ? data.orderNumber.slice(0, 16) : '',
            status,
            statusLabel: typeof data.statusLabel === 'string' ? data.statusLabel.slice(0, 48) : status,
            note: typeof data.note === 'string' ? data.note.slice(0, 200) : null,
            occurredAt: typeof data.occurredAt === 'string' ? data.occurredAt : '',
            restaurantName: typeof data.restaurantName === 'string' ? data.restaurantName.slice(0, 120) : null,
            etaMinutes: typeof data.etaMinutes === 'number' ? data.etaMinutes : 0,
            estimatedDeliveryAt: typeof data.estimatedDeliveryAt === 'string' ? data.estimatedDeliveryAt : '',
            canCancel: data.canCancel === true,
            cancellationPolicy: typeof data.cancellationPolicy === 'string' ? data.cancellationPolicy.slice(0, 300) : '',
            deliveryAddress: typeof data.deliveryAddress === 'string' ? data.deliveryAddress.slice(0, 240) : null,
            items: Array.isArray(data.items)
              ? data.items.slice(0, 20).map((item) => ({
                  dish_name: typeof (item as { dish_name?: unknown })?.dish_name === 'string' ? String((item as { dish_name: string }).dish_name).slice(0, 120) : 'Dish',
                  quantity: Number((item as { quantity?: unknown })?.quantity ?? 0) || 0,
                }))
              : [],
          },
        })
        continue
      }
      if (type === 'data-tool-trace' && part.data && typeof part.data === 'object') {
        const trace = part.data as Record<string, unknown>
        cleaned.push({
          type,
          ...(typeof part.id === 'string' ? { id: part.id } : {}),
          data: redactSecrets({
            toolCallId: typeof trace.toolCallId === 'string' ? trace.toolCallId : '',
            toolName: typeof trace.toolName === 'string' ? trace.toolName : 'tool',
            status: trace.status === 'running' || trace.status === 'failed' ? trace.status : 'succeeded',
            startedAt: typeof trace.startedAt === 'string' ? trace.startedAt : '',
            durationMs: typeof trace.durationMs === 'number' ? trace.durationMs : null,
            inputSummary: typeof trace.inputSummary === 'string' ? trace.inputSummary.slice(0, 240) : '',
            resultSummary: typeof trace.resultSummary === 'string' ? trace.resultSummary.slice(0, 320) : null,
            safetyChecks: Array.isArray(trace.safetyChecks) ? trace.safetyChecks.slice(0, 8) : [],
            transport: trace.transport === 'app' ? 'app' : 'mcp',
            error: typeof trace.error === 'string' ? trace.error.slice(0, 240) : null,
          }),
        })
      }
    }
  }
  if (cleaned.length === 0 && fallbackText) cleaned.push({ type: 'text', text: fallbackText })
  return cleaned
}

export function rowToUiMessage(row: MessageRow): GenieUIMessage {
  const metadataRaw = row.metadata && typeof row.metadata === 'object' ? (row.metadata as Record<string, unknown>) : {}
  const metadata: GenieMessageMetadata = {
    ...(typeof metadataRaw.provider === 'string' ? { provider: metadataRaw.provider } : {}),
    ...(typeof metadataRaw.modelId === 'string' ? { modelId: metadataRaw.modelId } : {}),
    ...(typeof metadataRaw.latencyMs === 'number' ? { latencyMs: metadataRaw.latencyMs } : {}),
    ...(typeof metadataRaw.steps === 'number' ? { steps: metadataRaw.steps } : {}),
    ...(metadataRaw.usage && typeof metadataRaw.usage === 'object' ? { usage: metadataRaw.usage as GenieMessageMetadata['usage'] } : {}),
    ...(typeof metadataRaw.error === 'string' && metadataRaw.error ? { error: metadataRaw.error.slice(0, 300) } : {}),
    ...(metadataRaw.tracking === true ? { tracking: true } : {}),
    status: row.status === 'failed' || row.status === 'aborted' || row.status === 'streaming' ? (row.status === 'streaming' ? 'aborted' : row.status) : 'completed',
    createdAt: row.created_at,
  }
  return {
    id: row.ui_message_id || row.id,
    role: row.role === 'assistant' ? 'assistant' : 'user',
    parts: sanitizeStoredParts(row.parts, row.content) as GenieUIMessage['parts'],
    metadata,
  }
}

export function legacyRowsToUiMessages(rows: Array<{ id: string; role: string; content: string; created_at: string }>): GenieUIMessage[] {
  return rows.map((row) => ({
    id: `legacy-${row.id}`,
    role: row.role === 'assistant' ? 'assistant' : 'user',
    parts: [{ type: 'text', text: row.content }] as GenieUIMessage['parts'],
    metadata: { status: 'completed', createdAt: row.created_at },
  }))
}

export async function startToolLog(
  admin: GenieAdmin,
  input: {
    userId: string
    conversationId: string
    toolCallId: string
    messageUiId: string | null
    toolName: string
    inputSummary: string
    args: unknown
    transport: 'mcp' | 'app'
  },
) {
  const { error } = await admin.from('tool_call_logs').upsert(
    {
      user_id: input.userId,
      conversation_id: input.conversationId,
      tool_name: input.toolName,
      tool_call_id: input.toolCallId,
      message_ui_id: input.messageUiId,
      arguments: redactSecrets(input.args ?? {}),
      input_summary: input.inputSummary,
      succeeded: false,
      transport: input.transport,
      safety_checks: [],
    },
    { onConflict: 'tool_call_id' },
  )
  if (error) console.error('[genie] tool log start failed', { code: error.code ?? 'unknown' })
}

export async function finishToolLog(
  admin: GenieAdmin,
  input: {
    userId: string
    toolCallId: string
    toolName: string
    conversationId: string
    messageUiId: string | null
    inputSummary: string
    resultSummary: string
    result: unknown
    succeeded: boolean
    errorCode: string | null
    durationMs: number
    safetyChecks: SafetyCheck[]
    transport: 'mcp' | 'app'
  },
) {
  const patch = {
    user_id: input.userId,
    conversation_id: input.conversationId,
    tool_name: input.toolName,
    message_ui_id: input.messageUiId,
    input_summary: input.inputSummary,
    result_summary: input.resultSummary,
    result: redactSecrets(input.result ?? {}),
    succeeded: input.succeeded,
    error_code: input.errorCode,
    duration_ms: input.durationMs,
    safety_checks: input.safetyChecks,
    transport: input.transport,
  }
  const { error } = await admin.from('tool_call_logs').upsert(
    { ...patch, tool_call_id: input.toolCallId },
    { onConflict: 'tool_call_id' },
  )
  if (error) console.error('[genie] tool log finish failed', { code: error.code ?? 'unknown' })
}

export async function insertOrderAction(
  admin: GenieAdmin,
  input: {
    userId: string
    conversationId: string
    status: 'AWAITING_CONFIRMATION'
    confirmationSealed: string
    confirmationExpiresAt: string
    cartFingerprint: string
    totalPaise: number
    totalInr: number
    largeOrderRequired: boolean
    largeOrderThresholdInr: number
    preview: OrderPreviewView
  },
) {
  const { data, error } = await admin
    .from('genie_order_actions')
    .insert({
      user_id: input.userId,
      conversation_id: input.conversationId,
      status: input.status,
      confirmation_sealed: input.confirmationSealed,
      confirmation_expires_at: input.confirmationExpiresAt,
      cart_fingerprint: input.cartFingerprint,
      total_paise: input.totalPaise,
      total_inr: input.totalInr,
      large_order_required: input.largeOrderRequired,
      large_order_threshold_inr: input.largeOrderThresholdInr,
      preview: input.preview,
    })
    .select('*')
    .single()
  if (error || !data) throw new Error('Could not store the order preview.')
  return data as unknown as OrderActionRow
}

export async function getOrderAction(admin: GenieAdmin, actionId: string, userId: string) {
  const { data, error } = await admin
    .from('genie_order_actions')
    .select('*')
    .eq('id', actionId)
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw new Error('Could not load the order preview.')
  return (data as unknown as OrderActionRow | null) ?? null
}

export async function updateOrderAction(
  admin: GenieAdmin,
  actionId: string,
  userId: string,
  patch: Partial<OrderActionRow>,
) {
  const { data, error } = await admin
    .from('genie_order_actions')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', actionId)
    .eq('user_id', userId)
    .select('*')
    .maybeSingle()
  if (error) throw new Error('Could not update the order preview.')
  return (data as unknown as OrderActionRow | null) ?? null
}

/** Compare-and-set claim so concurrent confirmations cannot double-place an order. */
export async function claimOrderAction(
  admin: GenieAdmin,
  actionId: string,
  userId: string,
  fromStatus: OrderActionStatus,
  toStatus: OrderActionStatus,
) {
  const { data, error } = await admin
    .from('genie_order_actions')
    .update({ status: toStatus, updated_at: new Date().toISOString() })
    .eq('id', actionId)
    .eq('user_id', userId)
    .eq('status', fromStatus)
    .select('*')
    .maybeSingle()
  if (error) throw new Error('Could not claim the order preview.')
  return (data as unknown as OrderActionRow | null) ?? null
}

export async function getLatestPendingAction(admin: GenieAdmin, conversationId: string) {
  const { data } = await admin
    .from('genie_order_actions')
    .select('*')
    .eq('conversation_id', conversationId)
    .in('status', ACTIVE_ACTION_STATUSES)
    .order('created_at', { ascending: false })
    .limit(1)
  const rows = (data ?? []) as unknown as OrderActionRow[]
  return rows[0] ?? null
}

export async function invalidatePendingActions(
  admin: GenieAdmin,
  scope: { conversationId?: string; userId?: string },
  reason: string,
  options: { conversationState?: GenieState | null } = {},
): Promise<{ invalidatedIds: string[]; conversationIds: string[] }> {
  let query = admin
    .from('genie_order_actions')
    .select('id, conversation_id')
    .in('status', PENDING_ACTION_STATUSES)
  if (scope.conversationId) query = query.eq('conversation_id', scope.conversationId)
  if (scope.userId) query = query.eq('user_id', scope.userId)
  const { data, error } = await query
  if (error) {
    console.error('[genie] pending action lookup failed', { code: error.code ?? 'unknown' })
    return { invalidatedIds: [], conversationIds: [] }
  }
  const rows = (data ?? []) as unknown as Array<{ id: string; conversation_id: string }>
  if (rows.length === 0) return { invalidatedIds: [], conversationIds: [] }
  const ids = rows.map((row) => row.id)
  const conversationIds = [...new Set(rows.map((row) => row.conversation_id))]
  const { error: updateError } = await admin
    .from('genie_order_actions')
    .update({
      status: 'INVALIDATED',
      invalidated_at: new Date().toISOString(),
      invalidated_reason: reason,
      updated_at: new Date().toISOString(),
    })
    .in('id', ids)
    .in('status', PENDING_ACTION_STATUSES)
  if (updateError) console.error('[genie] pending action invalidation failed', { code: updateError.code ?? 'unknown' })
  const nextState = options.conversationState === undefined ? 'CART_EDITING' : options.conversationState
  if (nextState !== null) {
    const now = new Date().toISOString()
    const { error: stateError } = await admin
      .from('conversations')
      .update({ state: nextState, updated_at: now })
      .in('id', conversationIds)
    if (stateError) console.error('[genie] conversation invalidation state failed', { code: stateError.code ?? 'unknown' })
  }
  return { invalidatedIds: ids, conversationIds }
}

function asPreview(value: unknown): OrderPreviewView {
  const raw = value && typeof value === 'object' ? (value as Partial<OrderPreviewView>) : {}
  const restaurant = raw.restaurant && typeof raw.restaurant === 'object'
    ? raw.restaurant
    : { id: '', name: 'Restaurant', city: null }
  return {
    restaurant: { id: String(restaurant.id ?? ''), name: String(restaurant.name ?? 'Restaurant'), city: restaurant.city ?? null },
    delivery_address: typeof raw.delivery_address === 'string' ? raw.delivery_address : '',
    item_count: Number(raw.item_count ?? 0),
    eta_minutes: Number(raw.eta_minutes ?? 0),
    estimated_delivery_at: typeof raw.estimated_delivery_at === 'string' ? raw.estimated_delivery_at : new Date().toISOString(),
    lines: Array.isArray(raw.lines)
      ? raw.lines.map((line) => ({
          dish_id: String(line.dish_id ?? ''),
          dish_name: String(line.dish_name ?? 'Dish'),
          quantity: Number(line.quantity ?? 0),
          unit_price_inr: Number(line.unit_price_inr ?? 0),
          line_total_inr: Number(line.line_total_inr ?? 0),
          prep_minutes: Number(line.prep_minutes ?? 0),
        }))
      : [],
    subtotal_inr: Number(raw.subtotal_inr ?? 0),
    delivery_fee_inr: Number(raw.delivery_fee_inr ?? 0),
    total_inr: Number(raw.total_inr ?? 0),
  }
}

function asReceipt(value: unknown): OrderReceiptView | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Partial<OrderReceiptView>
  if (!raw.order_id) return null
  const restaurant = raw.restaurant && typeof raw.restaurant === 'object' ? raw.restaurant : { id: '', name: 'Restaurant' }
  return {
    order_id: String(raw.order_id),
    status: String(raw.status ?? 'PLACED'),
    restaurant: { id: String(restaurant.id ?? ''), name: String(restaurant.name ?? 'Restaurant') },
    total_inr: Number(raw.total_inr ?? 0),
    eta_minutes: Number(raw.eta_minutes ?? 0),
    created_at: typeof raw.created_at === 'string' ? raw.created_at : new Date().toISOString(),
    estimated_delivery_at: typeof raw.estimated_delivery_at === 'string' ? raw.estimated_delivery_at : new Date().toISOString(),
    delivery_address: typeof raw.delivery_address === 'string' ? raw.delivery_address : '',
    can_cancel: raw.can_cancel === true,
    cancellation_policy: typeof raw.cancellation_policy === 'string' ? raw.cancellation_policy : '',
  }
}

export function publicActionView(row: OrderActionRow): OrderActionView {
  return {
    id: row.id,
    status: row.status,
    preview: asPreview(row.preview),
    requiresAdditionalApproval: row.large_order_required === true,
    largeOrderThresholdInr: row.large_order_threshold_inr,
    expiresAt: row.confirmation_expires_at,
    approvalExpiresAt: row.approval_expires_at,
    invalidatedReason: row.invalidated_reason,
    receipt: asReceipt(row.receipt),
    orderId: row.order_id,
    placedAt: row.placed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}
