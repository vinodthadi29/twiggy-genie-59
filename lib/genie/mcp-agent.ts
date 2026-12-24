import { createMCPClient, type MCPClient } from '@ai-sdk/mcp'
import type { ToolSet } from 'ai'
import { safetyMessage } from '@/lib/guardrails/food-safety'
import {
  filterDishesForRestrictions,
  normalizeConstraintAllergen,
  profileAllergens,
  safetyCheck,
} from './state-machine'
import { cartFingerprint, redactSecrets } from './order-security'
import type { GenieAdmin } from './store'
import { finishToolLog, startToolLog } from './store'
import {
  MODEL_TOOL_NAMES,
  type ActionRefreshSignal,
  type CartSummary,
  type ConversationConstraints,
  type LiveCartSignal,
  type ModelToolName,
  type OrderPreviewView,
  type ProfileFacts,
  type SafetyCheck,
  type ToolTraceData,
} from './types'

export const TOOL_TIMEOUT_MS = 15_000

export type McpTool = {
  description?: string
  title?: string
  metadata?: Record<string, unknown>
  inputSchema: unknown
  execute?: (input: unknown, options?: unknown) => Promise<unknown> | unknown
}

export type McpToolSet = Record<string, McpTool>

export type EmitChunk =
  | { type: 'data-tool-trace'; id: string; data: ToolTraceData }
  | { type: 'data-cart-live'; id?: string; data: LiveCartSignal; transient: true }
  | { type: 'data-action-state'; id?: string; data: ActionRefreshSignal; transient: true }

export type EmitFn = (chunk: EmitChunk) => void

export async function connectTwiggyMcp(input: { url: string; accessToken: string }): Promise<MCPClient> {
  return createMCPClient({
    protocolVersionDiscovery: false,
    clientName: 'twiggy-genie-web',
    version: '1.0.0',
    transport: {
      type: 'http',
      url: input.url,
      headers: { Authorization: `Bearer ${input.accessToken}` },
      redirect: 'error',
    },
  })
}

export type NormalizedToolResult = { payload: Record<string, unknown>; isError: boolean }

export function normalizeToolResult(raw: unknown): NormalizedToolResult {
  let payload: Record<string, unknown> | null = null
  let flag = false
  if (raw && typeof raw === 'object') {
    const result = raw as { structuredContent?: unknown; content?: unknown; isError?: boolean }
    flag = result.isError === true
    if (result.structuredContent && typeof result.structuredContent === 'object' && !Array.isArray(result.structuredContent)) {
      payload = result.structuredContent as Record<string, unknown>
    } else if (Array.isArray(result.content)) {
      const text = result.content.find((item) => item && typeof item === 'object' && (item as { type?: string }).type === 'text') as { text?: string } | undefined
      if (text?.text) {
        try {
          const parsed = JSON.parse(text.text) as unknown
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) payload = parsed as Record<string, unknown>
        } catch {
          payload = { ok: !flag, message: text.text.slice(0, 400) }
        }
      }
    }
  }
  if (!payload) payload = { ok: !flag, code: flag ? 'SERVICE_UNAVAILABLE' : undefined, message: flag ? 'The ordering service returned an error.' : undefined }
  if (payload.ok === false) flag = true
  if (payload.ok === undefined) payload.ok = !flag
  return { payload, isError: flag }
}

function shortId(value: unknown): string {
  return typeof value === 'string' && value.length > 10 ? `${value.slice(0, 8)}…` : typeof value === 'string' ? value : 'unknown'
}

function clip(value: string, max = 180): string {
  const normalized = value.replace(/\s+/g, ' ').trim()
  return normalized.length > max ? `${normalized.slice(0, max - 1)}…` : normalized
}

export function summarizeInput(toolName: string, input: unknown): string {
  const args = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  switch (toolName) {
    case 'search_restaurants': {
      const parts: string[] = []
      if (typeof args.query === 'string' && args.query.trim()) parts.push(`name ~ "${clip(args.query, 40)}"`)
      if (typeof args.cuisine === 'string' && args.cuisine.trim()) parts.push(`cuisine: ${clip(args.cuisine, 30)}`)
      if (typeof args.city === 'string' && args.city.trim()) parts.push(`city: ${clip(args.city, 30)}`)
      parts.push(`limit ${typeof args.limit === 'number' ? args.limit : 10}`)
      return clip(parts.join(' · '))
    }
    case 'get_menu': {
      const parts: string[] = []
      parts.push(typeof args.restaurant_id === 'string' ? `restaurant ${shortId(args.restaurant_id)}` : 'across eligible restaurants')
      if (typeof args.query === 'string' && args.query.trim()) parts.push(`search "${clip(args.query, 40)}"`)
      parts.push(`limit ${typeof args.limit === 'number' ? args.limit : 20}`)
      return clip(parts.join(' · '))
    }
    case 'view_cart':
      return 'current basket'
    case 'add_to_cart':
      return clip(`${typeof args.action === 'string' ? args.action : 'add'} ${typeof args.quantity === 'number' ? args.quantity : 1} × dish ${shortId(args.dish_id)}`)
    case 'preview_order':
      return 'validate basket and create a bound preview'
    case 'track_order':
      return `order ${shortId(args.order_id)}`
    case 'cancel_order':
      return `order ${shortId(args.order_id)}`
    default:
      return 'tool call'
  }
}

function dishNameFromResult(payload: Record<string, unknown>, dishId: unknown): string | null {
  const cart = payload.cart as CartSummary | undefined
  if (cart && Array.isArray(cart.items)) {
    const match = cart.items.find((item) => item.dish_id === dishId)
    if (match?.dish_name) return match.dish_name
  }
  return null
}

export function summarizeResult(toolName: string, payload: Record<string, unknown>): string {
  if (payload.ok === false) {
    const code = typeof payload.code === 'string' ? payload.code : 'UNKNOWN'
    const message = typeof payload.message === 'string' ? payload.message : safetyMessage(code)
    return clip(`Stopped (${code}): ${message}`)
  }
  switch (toolName) {
    case 'search_restaurants': {
      const count = Number(payload.count ?? 0)
      const city = typeof payload.city === 'string' ? ` in ${payload.city}` : ''
      return `${count} open restaurant${count === 1 ? '' : 's'}${city}`
    }
    case 'get_menu': {
      const count = Number(payload.count ?? 0)
      const excluded = Number((payload.conversation_filter as { excluded?: number } | undefined)?.excluded ?? 0)
      return `${count} eligible dish${count === 1 ? '' : 'es'}${excluded > 0 ? ` · ${excluded} hidden by active limits` : ''}`
    }
    case 'add_to_cart': {
      const cart = payload.cart as CartSummary | undefined
      if (!cart) return 'Basket updated'
      return clip(`Basket: ${cart.item_count} item${cart.item_count === 1 ? '' : 's'} · ₹${cart.total_inr}${cart.restaurant_name ? ` · ${cart.restaurant_name}` : ''}`)
    }
    case 'view_cart': {
      const count = Number(payload.item_count ?? 0)
      const total = Number(payload.total_inr ?? 0)
      const restaurant = typeof payload.restaurant_name === 'string' ? ` · ${payload.restaurant_name}` : ''
      return `${count} item${count === 1 ? '' : 's'} · ₹${total}${restaurant}`
    }
    case 'preview_order': {
      const order = payload.order as { total_inr?: number; eta_minutes?: number } | undefined
      const extra = payload.requires_additional_approval ? ' · needs extra approval' : ' · awaiting the user'
      return clip(`Preview ${shortId(payload.preview_id)} · ₹${order?.total_inr ?? '?'} · ETA ${order?.eta_minutes ?? '?'} min${extra}`)
    }
    case 'track_order': {
      const order = payload.order as { id?: string; status?: string; can_cancel?: boolean } | undefined
      return clip(`Order ${shortId(order?.id)} · ${order?.status ?? 'UNKNOWN'} · ${order?.can_cancel ? 'cancellation open' : 'cancellation closed'}`)
    }
    case 'cancel_order': {
      const order = payload.order as { status?: string } | undefined
      return payload.already_cancelled ? `Already cancelled · ${order?.status ?? 'CANCELLED'}` : `Cancelled · ${order?.status ?? 'CANCELLED'}`
    }
    default:
      return 'Completed'
  }
}

const ERROR_CHECKS: Record<string, { rule: string; outcome: SafetyCheck['outcome']; detail: string }> = {
  UNAUTHORIZED: { rule: 'identity', outcome: 'blocked', detail: 'No signed-in user was attached to the request.' },
  DISH_UNAVAILABLE: { rule: 'availability', outcome: 'blocked', detail: 'The dish is unpublished, unavailable or unknown.' },
  RESTAURANT_CLOSED: { rule: 'restaurant_hours', outcome: 'blocked', detail: 'The restaurant is currently closed.' },
  DIET_VIOLATION: { rule: 'saved_dietary_preference', outcome: 'blocked', detail: 'The dish does not match the dietary preference saved on your profile.' },
  ALLERGEN_DATA_UNKNOWN: { rule: 'allergen_data', outcome: 'blocked', detail: 'Allergen data is incomplete or unrecognised, so the item fails closed.' },
  ALLERGEN_VIOLATION: { rule: 'saved_allergens', outcome: 'blocked', detail: 'The dish matches an allergen saved on your profile.' },
  BUDGET_EXCEEDED: { rule: 'saved_budget', outcome: 'blocked', detail: 'The total would exceed your saved meal budget.' },
  BUDGET_LIMIT_EXCEEDED: { rule: 'saved_budget', outcome: 'blocked', detail: 'The total would exceed your saved meal budget.' },
  MIXED_RESTAURANTS: { rule: 'single_restaurant', outcome: 'blocked', detail: 'One order can only contain dishes from one restaurant.' },
  CART_RESTAURANT_MISMATCH: { rule: 'single_restaurant', outcome: 'blocked', detail: 'One order can only contain dishes from one restaurant.' },
  INVALID_QUANTITY: { rule: 'quantity_cap', outcome: 'blocked', detail: 'Quantity must stay between 1 and 10 per dish.' },
  EMPTY_CART: { rule: 'cart_validation', outcome: 'blocked', detail: 'There is nothing in the basket to preview or order.' },
  ADDRESS_REQUIRED: { rule: 'delivery_address', outcome: 'blocked', detail: 'A delivery address is required before an order can be previewed.' },
  CONFIRMATION_INVALIDATED: { rule: 'preview_binding', outcome: 'blocked', detail: 'The preview was tied to a basket or profile that has since changed.' },
  CONFIRMATION_EXPIRED: { rule: 'preview_expiry', outcome: 'blocked', detail: 'The preview confirmation expired before it was used.' },
  ADDITIONAL_APPROVAL_REQUIRED: { rule: 'high_value_approval', outcome: 'blocked', detail: 'Orders above ₹2,000 need a separate approval of the exact total.' },
  OUTSIDE_PROFILE_CITY: { rule: 'delivery_city', outcome: 'blocked', detail: 'The restaurant is outside the city saved on your profile.' },
  NOT_CANCELLABLE: { rule: 'cancellation_window', outcome: 'blocked', detail: 'Cancellation is closed once an order is out for delivery or delivered.' },
  ORDER_NOT_FOUND: { rule: 'order_ownership', outcome: 'blocked', detail: 'The order does not belong to your signed-in account or does not exist.' },
  SERVICE_UNAVAILABLE: { rule: 'service_health', outcome: 'blocked', detail: 'The ordering service is temporarily unavailable.' },
  TOOL_UNAVAILABLE: { rule: 'service_health', outcome: 'blocked', detail: 'The ordering service did not respond, so nothing was changed.' },
  INVALID_REQUEST: { rule: 'input_validation', outcome: 'blocked', detail: 'The backend rejected the request parameters.' },
}

export function buildSafetyChecks(input: {
  toolName: string
  payload: Record<string, unknown>
  profile: ProfileFacts
  constraints: ConversationConstraints
  applied: string[]
  excluded: number
}): SafetyCheck[] {
  const { toolName, payload, profile, constraints, applied, excluded } = input
  if (payload.ok === false) {
    const code = typeof payload.code === 'string' ? payload.code : 'UNKNOWN'
    const mapped = ERROR_CHECKS[code]
    if (mapped) return [{ ...mapped, detail: mapped.detail }]
    return [safetyCheck('backend_guardrail', 'blocked', typeof payload.message === 'string' ? payload.message : safetyMessage(code))]
  }
  switch (toolName) {
    case 'search_restaurants':
      return [safetyCheck('catalogue_visibility', 'passed', 'Only published, open restaurants were returned.')]
    case 'get_menu': {
      const checks: SafetyCheck[] = [
        safetyCheck(
          'saved_profile_filters',
          'passed',
          `Filtered for ${profile.dietary_preference ?? 'any diet'}, allergens: ${profileAllergens(profile).join(', ') || 'none'}, budget: ${profile.budget_inr != null ? `₹${profile.budget_inr}` : 'unset'}, city: ${profile.city ?? 'unset'}.`,
        ),
      ]
      if (applied.length > 0) {
        checks.push(safetyCheck('conversation_limits', 'noted', `Enforced ${applied.join('; ')}${excluded > 0 ? ` (${excluded} hidden)` : ''}.`))
      }
      if (constraints.extra_allergens.length > 0) {
        checks.push(safetyCheck('conversation_allergens', 'passed', `Also excluded ${constraints.extra_allergens.join(', ')}.`))
      }
      return checks
    }
    case 'add_to_cart':
      return [safetyCheck('cart_write_validation', 'passed', 'Availability, restaurant open state, saved dietary preference, allergens, budget and the 10-unit cap were re-checked by the MCP server.')]
    case 'view_cart':
      return [safetyCheck('authoritative_pricing', 'passed', 'Basket lines and totals come from the server-side basket.')]
    case 'preview_order': {
      const requires = payload.requires_additional_approval === true
      return [
        safetyCheck('order_revalidation', 'passed', 'Availability, restaurant, dietary, allergen, budget, address and single-restaurant rules were re-checked.'),
        safetyCheck(
          'preview_binding',
          'noted',
          requires ? 'Above ₹2,000: a separate explicit approval is required before placement.' : 'Single-use confirmation bound to this exact basket; it expires shortly.',
        ),
      ]
    }
    case 'track_order':
      return [safetyCheck('order_ownership', 'passed', 'Only orders owned by your signed-in account can be read.')]
    case 'cancel_order':
      return [safetyCheck('cancellation_window', 'passed', 'Cancellation is only accepted while PLACED, ACCEPTED or PREPARING.')]
    default:
      return []
  }
}

export type AgentTurnState = {
  turn: {
    cartChanged: boolean
    previewActionId: string | null
    orderTracked: boolean
    orderCancelled: boolean
    trackedOrderId: string | null
    usedTools: string[]
  }
  emit: EmitFn
  admin: GenieAdmin
  userId: string
  conversationId: string
  assistantMessageId: string
  profile: ProfileFacts
  constraints: ConversationConstraints
  onCartChanged?: (cart: CartSummary) => Promise<void> | void
  onPreviewCreated?: (input: {
    confirmationId: string
    expiresAt: string
    requiresAdditionalApproval: boolean
    largeOrderThresholdInr: number
    totalPaise: number
    totalInr: number
    fingerprint: string
    preview: OrderPreviewView
  }) => Promise<{ id: string }>
}

function previewFromRawOrder(rawOrder: Record<string, unknown>): { preview: OrderPreviewView; totalPaise: number } {
  const restaurant = (rawOrder.restaurant && typeof rawOrder.restaurant === 'object' ? rawOrder.restaurant : {}) as Record<string, unknown>
  const linesRaw = Array.isArray(rawOrder.lines) ? (rawOrder.lines as Array<Record<string, unknown>>) : []
  const lines = linesRaw.map((line) => ({
    dish_id: String(line.dish_id ?? ''),
    dish_name: String(line.dish_name ?? 'Dish'),
    quantity: Number(line.quantity ?? 0),
    unit_price_inr: Number(line.unit_price_inr ?? 0),
    line_total_inr: Number(line.line_total_inr ?? 0),
    prep_minutes: Number(line.prep_minutes ?? 0),
  }))
  const totalPaise = Number(rawOrder.total_paise ?? Math.round(Number(rawOrder.total_inr ?? 0) * 100))
  return {
    totalPaise,
    preview: {
      restaurant: {
        id: String(restaurant.id ?? ''),
        name: String(restaurant.name ?? 'Restaurant'),
        city: typeof restaurant.city === 'string' ? restaurant.city : null,
      },
      delivery_address: String(rawOrder.delivery_address ?? ''),
      item_count: Number(rawOrder.item_count ?? lines.reduce((sum, line) => sum + line.quantity, 0)),
      eta_minutes: Number(rawOrder.eta_minutes ?? 0),
      estimated_delivery_at: String(rawOrder.estimated_delivery_at ?? new Date().toISOString()),
      lines,
      subtotal_inr: Number(rawOrder.subtotal_inr ?? rawOrder.total_inr ?? 0),
      delivery_fee_inr: Number(rawOrder.delivery_fee_inr ?? 0),
      total_inr: Number(rawOrder.total_inr ?? 0),
    },
  }
}

function sanitizeErrorPayload(payload: Record<string, unknown>): Record<string, unknown> {
  const safe = redactSecrets(payload)
  const code = typeof safe.code === 'string' ? safe.code : 'SERVICE_UNAVAILABLE'
  return {
    ...safe,
    ok: false,
    code,
    message: typeof safe.message === 'string' && safe.message ? safe.message : safetyMessage(code),
  }
}

async function executeWrappedTool(
  state: AgentTurnState,
  toolName: ModelToolName,
  tool: McpTool,
  input: unknown,
  options: unknown,
): Promise<Record<string, unknown>> {
  const toolCallId = String((options as { toolCallId?: string } | undefined)?.toolCallId ?? `${toolName}-${Date.now()}`)
  const startedAt = new Date().toISOString()
  const started = performance.now()
  let inputSummary = summarizeInput(toolName, input)
  const runningTrace: ToolTraceData = {
    toolCallId,
    toolName,
    status: 'running',
    startedAt,
    durationMs: null,
    inputSummary,
    resultSummary: null,
    safetyChecks: [],
    transport: 'mcp',
    error: null,
  }
  state.emit({ type: 'data-tool-trace', id: toolCallId, data: runningTrace })
  await startToolLog(state.admin, {
    userId: state.userId,
    conversationId: state.conversationId,
    toolCallId,
    messageUiId: state.assistantMessageId,
    toolName,
    inputSummary,
    args: redactSecrets(input ?? {}),
    transport: 'mcp',
  })

  let payload: Record<string, unknown>
  let failed = false
  let errorCode: string | null = null
  try {
    const baseSignal = (options as { abortSignal?: AbortSignal } | undefined)?.abortSignal
    const timeoutSignal = AbortSignal.timeout(TOOL_TIMEOUT_MS)
    const signal = baseSignal ? AbortSignal.any([baseSignal, timeoutSignal]) : timeoutSignal
    const raw = await tool.execute!(input, { ...(options as object ?? {}), abortSignal: signal })
    const normalized = normalizeToolResult(raw)
    payload = normalized.payload
    failed = normalized.isError
  } catch (error) {
    failed = true
    errorCode = 'TOOL_UNAVAILABLE'
    const name = error instanceof Error ? error.name : 'Error'
    console.error('[genie] MCP tool failed', { toolName, type: name })
    payload = {
      ok: false,
      code: 'TOOL_UNAVAILABLE',
      message: name === 'TimeoutError' || name === 'AbortError'
        ? 'The ordering service did not answer in time, so nothing was changed.'
        : 'The ordering service could not be reached, so nothing was changed.',
    }
  }

  let applied: string[] = []
  let excluded = 0

  if (toolName === 'add_to_cart' && payload.ok === true) {
    const dishName = dishNameFromResult(payload, (input as { dish_id?: unknown } | undefined)?.dish_id)
    const action = String((input as { action?: unknown } | undefined)?.action ?? 'add')
    const quantity = Number(payload.quantity ?? (input as { quantity?: unknown } | undefined)?.quantity ?? 1)
    if (dishName) inputSummary = clip(`${action} ${quantity} × ${dishName}`)
    const cart = payload.cart as CartSummary | undefined
    if (cart) {
      state.turn.cartChanged = true
      state.emit({ type: 'data-cart-live', data: { itemCount: cart.item_count, totalInr: cart.total_inr, cartVersion: cart.cart_version }, transient: true })
      try {
        await state.onCartChanged?.(cart)
      } catch (error) {
        console.error('[genie] cart change hook failed', { type: error instanceof Error ? error.name : typeof error })
      }
    }
  }

  if (toolName === 'get_menu' && payload.ok === true && Array.isArray(payload.dishes)) {
    const filtered = filterDishesForRestrictions(
      payload.dishes as Array<{ id: string; name: string; price_inr: number; veg_type: string; jain_friendly: boolean; allergens: string[]; allergens_complete: boolean; spice_level: number; prep_minutes: number }>,
      state.profile,
      state.constraints,
    )
    applied = filtered.applied
    excluded = filtered.excluded
    payload = {
      ...payload,
      dishes: filtered.kept,
      count: filtered.kept.length,
      ...(applied.length > 0 ? { conversation_filter: { applied, excluded } } : {}),
    }
  }

  if (toolName === 'preview_order' && payload.ok === true) {
    const rawConfirmation = typeof payload.confirmation_id === 'string' ? payload.confirmation_id : null
    const rawOrder = (payload.order && typeof payload.order === 'object' ? payload.order : {}) as Record<string, unknown>
    try {
      if (!rawConfirmation || !state.onPreviewCreated) throw new Error('Preview handler unavailable')
      const { preview, totalPaise } = previewFromRawOrder(rawOrder)
      const fingerprint = cartFingerprint({
        items: preview.lines.map((line) => ({ dish_id: line.dish_id, quantity: line.quantity })),
        deliveryAddress: preview.delivery_address,
        totalPaise,
      })
      const action = await state.onPreviewCreated({
        confirmationId: rawConfirmation,
        expiresAt: String(payload.expires_at ?? new Date(Date.now() + 300_000).toISOString()),
        requiresAdditionalApproval: payload.requires_additional_approval === true,
        largeOrderThresholdInr: Number(payload.large_order_threshold_inr ?? 2000),
        totalPaise,
        totalInr: preview.total_inr,
        fingerprint,
        preview,
      })
      state.turn.previewActionId = action.id
      payload = {
        ok: true,
        preview_id: action.id,
        expires_at: payload.expires_at,
        expires_in_seconds: payload.expires_in_seconds,
        requires_additional_approval: payload.requires_additional_approval === true,
        large_order_threshold_inr: Number(payload.large_order_threshold_inr ?? 2000),
        large_order_threshold_paise: Number(payload.large_order_threshold_paise ?? 200_000),
        order: preview,
        next_step:
          'A preview card with an approval button is now shown to the user. Tell them to review it and confirm with the button if everything is right. Do not say the order is placed: placement only happens after the app verifies that button press.',
      }
    } catch (error) {
      console.error('[genie] could not persist preview', { type: error instanceof Error ? error.name : typeof error })
      payload = {
        ok: false,
        code: 'SERVICE_UNAVAILABLE',
        message: 'The preview could not be saved for confirmation. Please try again.',
      }
      failed = true
      errorCode = 'SERVICE_UNAVAILABLE'
    }
  }

  if ((toolName === 'track_order' || toolName === 'cancel_order') && payload.ok === true) {
    if (toolName === 'track_order') state.turn.orderTracked = true
    if (toolName === 'cancel_order') state.turn.orderCancelled = true
    const trackedOrder = payload.order as { id?: unknown } | undefined
    if (typeof trackedOrder?.id === 'string') state.turn.trackedOrderId = trackedOrder.id
  }

  if (payload.ok === false && !errorCode) errorCode = typeof payload.code === 'string' ? payload.code : 'UNKNOWN'
  const safePayload = payload.ok === true ? redactSecrets(payload) : sanitizeErrorPayload(payload)
  const succeeded = !failed && safePayload.ok === true
  const durationMs = Math.max(0, Math.round(performance.now() - started))
  const resultSummary = summarizeResult(toolName, safePayload)
  const safetyChecks = buildSafetyChecks({
    toolName,
    payload: safePayload,
    profile: state.profile,
    constraints: state.constraints,
    applied,
    excluded,
  })
  if (!state.turn.usedTools.includes(toolName)) state.turn.usedTools.push(toolName)

  const finalTrace: ToolTraceData = {
    toolCallId,
    toolName,
    status: succeeded ? 'succeeded' : 'failed',
    startedAt,
    durationMs,
    inputSummary,
    resultSummary,
    safetyChecks,
    transport: 'mcp',
    error: succeeded ? null : (typeof safePayload.message === 'string' ? clip(safePayload.message, 200) : null),
  }
  state.emit({ type: 'data-tool-trace', id: toolCallId, data: finalTrace })
  await finishToolLog(state.admin, {
    userId: state.userId,
    toolCallId,
    toolName,
    conversationId: state.conversationId,
    messageUiId: state.assistantMessageId,
    inputSummary,
    resultSummary,
    result: safePayload,
    succeeded,
    errorCode: succeeded ? null : errorCode,
    durationMs,
    safetyChecks,
    transport: 'mcp',
  })
  return safePayload
}

export function buildModelTools(rawTools: McpToolSet, state: AgentTurnState): ToolSet {
  const tools: Record<string, Record<string, unknown>> = {}
  for (const name of MODEL_TOOL_NAMES) {
    const original = rawTools[name]
    if (!original || typeof original.execute !== 'function') {
      throw new Error(`The Twiggy MCP server did not expose ${name}.`)
    }
    tools[name] = {
      description: original.description,
      ...(original.title ? { title: original.title } : {}),
      inputSchema: original.inputSchema,
      ...(original.metadata ? { metadata: original.metadata } : {}),
      execute: (input: unknown, options: unknown) => executeWrappedTool(state, name, original, input, options),
    }
  }
  return tools as unknown as ToolSet
}

export type PlaceOrderMcpResult = {
  ok: boolean
  transportError: boolean
  payload: Record<string, unknown>
}

export async function callPlaceOrderViaMcp(input: {
  url: string
  accessToken: string
  confirmationId: string
  approvalId?: string | null
}): Promise<PlaceOrderMcpResult> {
  let client: MCPClient | null = null
  try {
    client = await connectTwiggyMcp({ url: input.url, accessToken: input.accessToken })
    const args: Record<string, unknown> = { confirmation_id: input.confirmationId }
    if (input.approvalId) args.large_order_approval_id = input.approvalId
    const raw = await client.callTool({ name: 'place_order', arguments: args, options: { timeout: TOOL_TIMEOUT_MS } })
    const normalized = normalizeToolResult(raw)
    return { ok: !normalized.isError, transportError: false, payload: normalized.payload }
  } catch (error) {
    console.error('[genie] placement MCP call failed', { type: error instanceof Error ? error.name : typeof error })
    return {
      ok: false,
      transportError: true,
      payload: { ok: false, code: 'SERVICE_UNAVAILABLE', message: 'The ordering service did not respond.' },
    }
  } finally {
    await client?.close().catch(() => {})
  }
}

export function normalizeAllergenList(values: string[]): string[] {
  return [...new Set(values.map((value) => normalizeConstraintAllergen(value)).filter((value): value is string => Boolean(value)))]
}
