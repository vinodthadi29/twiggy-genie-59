import { randomUUID } from 'node:crypto'
import type { AuthenticatedUserContext } from '@/lib/auth/user-context'
import { viewCart } from '@/lib/commerce/cart'
import { safetyMessage } from '@/lib/guardrails/food-safety'
import { callPlaceOrderViaMcp } from './mcp-agent'
import { cartFingerprint, openCapability, redactSecrets, sealCapability } from './order-security'
import {
  claimOrderAction,
  defaultStateData,
  finishToolLog,
  genieAdmin,
  getConversationForUser,
  getLatestPendingAction,
  getOrderAction,
  insertOrderAction,
  invalidatePendingActions,
  publicActionView,
  updateConversationState,
  updateOrderAction,
  type GenieAdmin,
  type OrderActionRow,
} from './store'
import { coerceStateData, safetyCheck } from './state-machine'
import type {
  GenieState,
  OrderActionStatus,
  OrderActionView,
  OrderPreviewView,
  OrderReceiptView,
  SafetyCheck,
} from './types'

const PLACING_STALE_MS = 120_000
const PENDING: OrderActionStatus[] = ['AWAITING_CONFIRMATION', 'AWAITING_ADDITIONAL_APPROVAL']

function previewOf(row: OrderActionRow): OrderPreviewView {
  return publicActionView(row).preview
}

function fingerprintForCart(cart: Awaited<ReturnType<typeof viewCart>>, deliveryAddress: string): string {
  return cartFingerprint({
    items: cart.items.map((item) => ({ dish_id: item.dish_id, quantity: item.quantity })),
    deliveryAddress,
    totalPaise: cart.total_paise,
  })
}

async function setConversationStateForAction(
  admin: GenieAdmin,
  row: OrderActionRow,
  state: GenieState,
  patch: { last_action_id?: string | null; last_order_id?: string | null } = {},
) {
  const conversation = await getConversationForUser(admin, row.conversation_id, row.user_id)
  const current = coerceStateData(conversation?.state_data ?? null)
  const next = {
    ...current,
    ...(patch.last_action_id !== undefined ? { last_action_id: patch.last_action_id } : {}),
    ...(patch.last_order_id !== undefined ? { last_order_id: patch.last_order_id } : {}),
    last_turn_at: new Date().toISOString(),
  }
  await updateConversationState(admin, row.conversation_id, row.user_id, state, next)
}

/**
 * Creates the server-side approval record for a preview returned by the real
 * MCP `preview_order` tool. The raw single-use confirmation never leaves the
 * server: it is sealed here, and the model/UI only ever see a non-secret id.
 */
export async function createPreviewAction(input: {
  admin: GenieAdmin
  userId: string
  conversationId: string
  confirmationId: string
  expiresAt: string
  requiresAdditionalApproval: boolean
  largeOrderThresholdInr: number
  totalPaise: number
  totalInr: number
  fingerprint: string
  preview: OrderPreviewView
}): Promise<{ id: string }> {
  await invalidatePendingActions(input.admin, { conversationId: input.conversationId }, 'SUPERSEDED')
  const row = await insertOrderAction(input.admin, {
    userId: input.userId,
    conversationId: input.conversationId,
    status: 'AWAITING_CONFIRMATION',
    confirmationSealed: sealCapability(input.confirmationId),
    confirmationExpiresAt: input.expiresAt,
    cartFingerprint: input.fingerprint,
    totalPaise: input.totalPaise,
    totalInr: input.totalInr,
    largeOrderRequired: input.requiresAdditionalApproval,
    largeOrderThresholdInr: input.largeOrderThresholdInr,
    preview: input.preview,
  })
  await setConversationStateForAction(input.admin, row, 'AWAITING_CONFIRMATION', { last_action_id: row.id })
  return { id: row.id }
}

/** Lazily reflects expiry, cart drift and stale placement attempts onto the stored action. */
export async function reconcileAction(
  admin: GenieAdmin,
  context: AuthenticatedUserContext,
  row: OrderActionRow,
): Promise<OrderActionRow> {
  const now = Date.now()
  if (PENDING.includes(row.status)) {
    if (new Date(row.confirmation_expires_at).getTime() <= now) {
      const updated = await updateOrderAction(admin, row.id, row.user_id, { status: 'EXPIRED', invalidated_at: new Date().toISOString(), invalidated_reason: 'PREVIEW_EXPIRED' })
      return updated ?? row
    }
    if (row.status === 'AWAITING_ADDITIONAL_APPROVAL' && row.approval_expires_at && new Date(row.approval_expires_at).getTime() <= now) {
      const updated = await updateOrderAction(admin, row.id, row.user_id, {
        status: 'AWAITING_CONFIRMATION',
        approval_sealed: null,
        approval_expires_at: null,
      })
      return updated ?? row
    }
    try {
      const cart = await viewCart(context)
      const currentFingerprint = fingerprintForCart(cart, previewOf(row).delivery_address)
      if (currentFingerprint !== row.cart_fingerprint) {
        const updated = await updateOrderAction(admin, row.id, row.user_id, {
          status: 'INVALIDATED',
          invalidated_at: new Date().toISOString(),
          invalidated_reason: 'CART_CHANGED',
        })
        const next = updated ?? row
        await setConversationStateForAction(admin, next, 'CART_EDITING')
        return next
      }
    } catch (error) {
      console.error('[genie] could not re-check basket for preview', { type: error instanceof Error ? error.name : typeof error })
    }
  }
  if (row.status === 'PLACING' && !row.order_id) {
    const age = now - new Date(row.updated_at).getTime()
    if (age > PLACING_STALE_MS) {
      const updated = await updateOrderAction(admin, row.id, row.user_id, {
        status: 'INVALIDATED',
        invalidated_at: new Date().toISOString(),
        invalidated_reason: 'PLACEMENT_INTERRUPTED',
      })
      return updated ?? row
    }
  }
  return row
}

export async function getActionStatus(input: {
  admin: GenieAdmin
  context: AuthenticatedUserContext
  actionId: string
}): Promise<OrderActionView | null> {
  const row = await getOrderAction(input.admin, input.actionId, input.context.user.id)
  if (!row) return null
  const reconciled = await reconcileAction(input.admin, input.context, row)
  return publicActionView(reconciled)
}

function receiptFromPayload(payload: Record<string, unknown>): OrderReceiptView {
  const restaurant = (payload.restaurant && typeof payload.restaurant === 'object' ? payload.restaurant : {}) as Record<string, unknown>
  const now = new Date().toISOString()
  return {
    order_id: String(payload.order_id ?? ''),
    status: String(payload.status ?? 'PLACED'),
    restaurant: { id: String(restaurant.id ?? ''), name: String(restaurant.name ?? 'Restaurant') },
    total_inr: Number(payload.total_inr ?? 0),
    eta_minutes: Number(payload.eta_minutes ?? 0),
    created_at: typeof payload.created_at === 'string' ? payload.created_at : now,
    estimated_delivery_at: typeof payload.estimated_delivery_at === 'string' ? payload.estimated_delivery_at : now,
    delivery_address: typeof payload.delivery_address === 'string' ? payload.delivery_address : '',
    can_cancel: payload.can_cancel !== false,
    cancellation_policy: typeof payload.cancellation_policy === 'string' ? payload.cancellation_policy : '',
  }
}

type ActionResult = {
  status: number
  body: Record<string, unknown> & { ok: boolean }
}

function failResult(status: number, code: string, message: string, action: OrderActionRow | null, extra: Record<string, unknown> = {}): ActionResult {
  return {
    status,
    body: {
      ok: false,
      code,
      error: message,
      ...(action ? { action: publicActionView(action) } : {}),
      ...extra,
    },
  }
}

function messageForCode(code: string, payload: Record<string, unknown>): string {
  if (typeof payload.message === 'string' && payload.message) return payload.message
  return safetyMessage(code)
}

function placementChecks(largeOrder: boolean, approvalStep: boolean): SafetyCheck[] {
  const checks: SafetyCheck[] = [
    safetyCheck('explicit_user_approval', 'passed', 'The signed-in owner pressed the approval control bound to this exact preview.'),
    safetyCheck('basket_binding', 'passed', 'Basket lines, delivery address and total still match the approved preview fingerprint.'),
  ]
  if (largeOrder) {
    checks.push(
      safetyCheck(
        'high_value_approval',
        approvalStep ? 'passed' : 'noted',
        approvalStep ? 'A separate approval of the exact total was recorded before placement.' : 'Above ₹2,000: a separate approval of the exact total is required before placement.',
      ),
    )
  }
  return checks
}

async function logPlacement(input: {
  admin: GenieAdmin
  row: OrderActionRow
  durationMs: number
  payload: Record<string, unknown>
  succeeded: boolean
  errorCode: string | null
  inputSummary: string
  resultSummary: string
  safetyChecks: SafetyCheck[]
}) {
  await finishToolLog(input.admin, {
    userId: input.row.user_id,
    toolCallId: `app-${randomUUID()}`,
    toolName: 'place_order',
    conversationId: input.row.conversation_id,
    messageUiId: null,
    inputSummary: input.inputSummary,
    resultSummary: input.resultSummary,
    result: redactSecrets(input.payload),
    succeeded: input.succeeded,
    errorCode: input.errorCode,
    durationMs: input.durationMs,
    safetyChecks: input.safetyChecks,
    transport: 'mcp',
  })
}

async function finalizePlaced(input: {
  admin: GenieAdmin
  row: OrderActionRow
  payload: Record<string, unknown>
}): Promise<ActionResult> {
  const receipt = receiptFromPayload(input.payload)
  const placed = await updateOrderAction(input.admin, input.row.id, input.row.user_id, {
    status: 'PLACED',
    receipt,
    order_id: receipt.order_id,
    placed_at: new Date().toISOString(),
    approval_sealed: null,
  })
  const finalRow = placed ?? input.row
  await setConversationStateForAction(input.admin, finalRow, 'ORDER_PLACED', {
    last_order_id: receipt.order_id,
    last_action_id: finalRow.id,
  })
  return {
    status: 200,
    body: {
      ok: true,
      status: 'PLACED',
      action: publicActionView(finalRow),
      conversationState: 'ORDER_PLACED',
    },
  }
}

async function invalidateForFailure(input: {
  admin: GenieAdmin
  row: OrderActionRow
  status: 'INVALIDATED' | 'EXPIRED'
  reason: string
  conversationState?: GenieState
}): Promise<OrderActionRow> {
  const updated = await updateOrderAction(input.admin, input.row.id, input.row.user_id, {
    status: input.status,
    invalidated_at: new Date().toISOString(),
    invalidated_reason: input.reason,
    approval_sealed: null,
  })
  const row = updated ?? { ...input.row, status: input.status, invalidated_reason: input.reason }
  if (input.conversationState) await setConversationStateForAction(input.admin, row, input.conversationState)
  return row
}

/**
 * Handles the person's explicit approval press on a preview card.
 * `AWAITING_CONFIRMATION` is the confirmation (and, above ₹2,000, the exact-total
 * approval that issues the second-stage credential). `AWAITING_ADDITIONAL_APPROVAL`
 * is the final placement press. Every call is authenticated, owner-scoped,
 * fingerprint-checked, expiry-checked and compare-and-set claimed.
 */
export async function confirmOrderAction(input: {
  admin: GenieAdmin
  context: AuthenticatedUserContext
  actionId: string
  accessToken: string | null
  mcpUrl: string
}): Promise<ActionResult> {
  const { admin, context, actionId } = input
  if (!input.accessToken) return failResult(401, 'UNAUTHORIZED', 'Sign in again to confirm this order.', null)

  const existing = await getOrderAction(admin, actionId, context.user.id)
  if (!existing) return failResult(404, 'NOT_FOUND', 'That order preview is no longer available.', null)

  let row = await reconcileAction(admin, context, existing)

  if (row.status === 'PLACED') {
    return {
      status: 200,
      body: { ok: true, status: 'PLACED', action: publicActionView(row), conversationState: 'ORDER_PLACED', alreadyPlaced: true },
    }
  }
  if (row.status === 'PLACING') {
    return failResult(409, 'PLACEMENT_IN_PROGRESS', 'This order is already being placed. Give it a moment and check Orders.', row)
  }
  if (row.status === 'INVALIDATED' || row.status === 'EXPIRED') {
    const code = row.status === 'EXPIRED' ? 'CONFIRMATION_EXPIRED' : (row.invalidated_reason === 'CART_CHANGED' ? 'CART_CHANGED' : 'CONFIRMATION_INVALIDATED')
    const message = row.status === 'EXPIRED'
      ? 'This preview expired before it was confirmed. Ask Genie for a fresh preview.'
      : row.invalidated_reason === 'CART_CHANGED'
        ? 'Your basket changed after this preview, so it was cancelled. Ask Genie for a fresh preview.'
        : 'This preview is no longer valid. Ask Genie for a fresh preview.'
    return failResult(409, code, message, row)
  }

  if (new Date(row.confirmation_expires_at).getTime() <= Date.now()) {
    const expired = await invalidateForFailure({ admin, row, status: 'EXPIRED', reason: 'PREVIEW_EXPIRED' })
    return failResult(409, 'CONFIRMATION_EXPIRED', 'This preview expired before it was confirmed. Ask Genie for a fresh preview.', expired)
  }

  try {
    const cart = await viewCart(context)
    if (fingerprintForCart(cart, previewOf(row).delivery_address) !== row.cart_fingerprint) {
      const invalidated = await invalidateForFailure({ admin, row, status: 'INVALIDATED', reason: 'CART_CHANGED', conversationState: 'CART_EDITING' })
      return failResult(409, 'CART_CHANGED', 'Your basket changed after this preview, so it was cancelled. Ask Genie for a fresh preview.', invalidated, { conversationState: 'CART_EDITING' })
    }
  } catch (error) {
    console.error('[genie] confirm basket check failed', { type: error instanceof Error ? error.name : typeof error })
    return failResult(503, 'SERVICE_UNAVAILABLE', 'We could not verify your basket right now. Please try again.', row)
  }

  const fromStatus = row.status
  const claimed = await claimOrderAction(admin, actionId, context.user.id, fromStatus, 'PLACING')
  if (!claimed) {
    const latest = await getOrderAction(admin, actionId, context.user.id)
    if (latest?.status === 'PLACED') {
      return { status: 200, body: { ok: true, status: 'PLACED', action: publicActionView(latest), conversationState: 'ORDER_PLACED', alreadyPlaced: true } }
    }
    return failResult(409, 'CONFIRMATION_INVALIDATED', 'That confirmation is already being handled. Check the preview card and Orders before trying again.', latest)
  }
  row = claimed

  const started = performance.now()
  const confirmationId = (() => {
    try {
      return openCapability(row.confirmation_sealed)
    } catch {
      return null
    }
  })()
  if (!confirmationId) {
    const invalidated = await invalidateForFailure({ admin, row, status: 'INVALIDATED', reason: 'UNREADABLE_APPROVAL' })
    return failResult(409, 'CONFIRMATION_INVALIDATED', 'This preview could not be verified. Ask Genie for a fresh preview.', invalidated)
  }

  if (fromStatus === 'AWAITING_CONFIRMATION') {
    const result = await callPlaceOrderViaMcp({
      url: input.mcpUrl,
      accessToken: input.accessToken,
      confirmationId,
    })
    const durationMs = Math.round(performance.now() - started)
    const payload = result.payload

    if (result.ok) {
      await logPlacement({
        admin,
        row,
        durationMs,
        payload,
        succeeded: true,
        errorCode: null,
        inputSummary: row.large_order_required ? 'confirmed preview (first stage)' : `confirmed preview for ₹${row.total_inr}`,
        resultSummary: `Order ${String(payload.order_id ?? '').slice(0, 8)} placed · ₹${payload.total_inr ?? row.total_inr}`,
        safetyChecks: placementChecks(row.large_order_required, !row.large_order_required),
      })
      return await finalizePlaced({ admin, row, payload })
    }

    if (payload.code === 'ADDITIONAL_APPROVAL_REQUIRED') {
      const approvalToken = typeof payload.large_order_approval_id === 'string' ? payload.large_order_approval_id : null
      const detail = typeof payload.detail === 'string' ? payload.detail : null
      if (approvalToken && detail === 'APPROVAL_NOT_OBTAINED') {
        const expiresAt = typeof payload.approval_expires_at === 'string' ? payload.approval_expires_at : new Date(Date.now() + 180_000).toISOString()
        const updated = await updateOrderAction(admin, row.id, row.user_id, {
          status: 'AWAITING_ADDITIONAL_APPROVAL',
          approval_sealed: sealCapability(approvalToken),
          approval_expires_at: expiresAt,
        })
        const next = updated ?? row
        await setConversationStateForAction(admin, next, 'AWAITING_ADDITIONAL_APPROVAL', { last_action_id: next.id })
        await logPlacement({
          admin,
          row,
          durationMs,
          payload,
          succeeded: false,
          errorCode: 'ADDITIONAL_APPROVAL_REQUIRED',
          inputSummary: `approve exact total ₹${row.total_inr}`,
          resultSummary: 'Exact-total approval recorded; order not placed yet',
          safetyChecks: placementChecks(true, false),
        })
        return {
          status: 200,
          body: {
            ok: true,
            status: 'AWAITING_ADDITIONAL_APPROVAL',
            action: publicActionView(next),
            conversationState: 'AWAITING_ADDITIONAL_APPROVAL',
          },
        }
      }
    }

    const code = typeof payload.code === 'string' ? payload.code : 'SERVICE_UNAVAILABLE'
    let failureStatus: { status: 'INVALIDATED' | 'EXPIRED'; reason: string; conversationState: GenieState } =
      { status: 'INVALIDATED', reason: code, conversationState: 'CART_EDITING' }
    let httpStatus = 422
    let message = messageForCode(code, payload)
    if (result.transportError) {
      failureStatus = { status: 'INVALIDATED', reason: 'PLACEMENT_UNCERTAIN', conversationState: 'TRACKING' }
      httpStatus = 503
      message = 'We could not confirm whether that order went through. Check your Orders before trying again.'
    } else if (code === 'CONFIRMATION_EXPIRED') {
      failureStatus = { status: 'EXPIRED', reason: code, conversationState: 'CART_EDITING' }
      httpStatus = 409
      message = 'This preview expired before it was confirmed. Ask Genie for a fresh preview.'
    } else if (code === 'CONFIRMATION_INVALIDATED') {
      failureStatus = { status: 'INVALIDATED', reason: code, conversationState: 'CART_EDITING' }
      httpStatus = 409
      message = 'That confirmation is no longer valid. Check your Orders, then ask Genie for a fresh preview if needed.'
    } else if (code === 'ADDITIONAL_APPROVAL_REQUIRED') {
      failureStatus = { status: 'INVALIDATED', reason: code, conversationState: 'CART_EDITING' }
      httpStatus = 409
      message = 'This order needs a fresh preview and a separate approval. Ask Genie to preview it again.'
    }
    const failedRow = await invalidateForFailure({ admin, row, status: failureStatus.status, reason: failureStatus.reason, conversationState: failureStatus.conversationState })
    await logPlacement({
      admin,
      row,
      durationMs,
      payload,
      succeeded: false,
      errorCode: code,
      inputSummary: `confirmed preview for ₹${row.total_inr}`,
      resultSummary: `Not placed (${code}): ${message}`,
      safetyChecks: placementChecks(row.large_order_required, false),
    })
    return failResult(httpStatus, code, message, failedRow, { conversationState: failureStatus.conversationState })
  }

  // fromStatus === 'AWAITING_ADDITIONAL_APPROVAL' → final placement with the recorded approval
  if (!row.approval_sealed || !row.approval_expires_at || new Date(row.approval_expires_at).getTime() <= Date.now()) {
    const reset = await updateOrderAction(admin, row.id, row.user_id, { status: 'AWAITING_CONFIRMATION', approval_sealed: null, approval_expires_at: null })
    const next = reset ?? row
    await setConversationStateForAction(admin, next, 'AWAITING_CONFIRMATION', { last_action_id: next.id })
    return failResult(409, 'ADDITIONAL_APPROVAL_REQUIRED', 'That approval expired. Approve the exact total again to continue.', next, { conversationState: 'AWAITING_CONFIRMATION' })
  }
  const approvalId = (() => {
    try {
      return openCapability(row.approval_sealed)
    } catch {
      return null
    }
  })()
  if (!approvalId) {
    const reset = await updateOrderAction(admin, row.id, row.user_id, { status: 'AWAITING_CONFIRMATION', approval_sealed: null, approval_expires_at: null })
    const next = reset ?? row
    await setConversationStateForAction(admin, next, 'AWAITING_CONFIRMATION', { last_action_id: next.id })
    return failResult(409, 'ADDITIONAL_APPROVAL_REQUIRED', 'That approval could not be read. Approve the exact total again to continue.', next, { conversationState: 'AWAITING_CONFIRMATION' })
  }

  const result = await callPlaceOrderViaMcp({
    url: input.mcpUrl,
    accessToken: input.accessToken,
    confirmationId,
    approvalId,
  })
  const durationMs = Math.round(performance.now() - started)
  const payload = result.payload
  if (result.ok) {
    await logPlacement({
      admin,
      row,
      durationMs,
      payload,
      succeeded: true,
      errorCode: null,
      inputSummary: `final placement for ₹${row.total_inr} with recorded approval`,
      resultSummary: `Order ${String(payload.order_id ?? '').slice(0, 8)} placed · ₹${payload.total_inr ?? row.total_inr}`,
      safetyChecks: placementChecks(true, true),
    })
    return await finalizePlaced({ admin, row, payload })
  }

  const code = typeof payload.code === 'string' ? payload.code : 'SERVICE_UNAVAILABLE'
  const detail = typeof payload.detail === 'string' ? payload.detail : null
  if (code === 'ADDITIONAL_APPROVAL_REQUIRED' && (detail === 'APPROVAL_EXPIRED' || detail === 'APPROVAL_MISMATCH' || detail === 'APPROVAL_NOT_OBTAINED')) {
    const reset = await updateOrderAction(admin, row.id, row.user_id, { status: 'AWAITING_CONFIRMATION', approval_sealed: null, approval_expires_at: null })
    const next = reset ?? row
    await setConversationStateForAction(admin, next, 'AWAITING_CONFIRMATION', { last_action_id: next.id })
    await logPlacement({
      admin,
      row,
      durationMs,
      payload,
      succeeded: false,
      errorCode: 'ADDITIONAL_APPROVAL_REQUIRED',
      inputSummary: `final placement for ₹${row.total_inr}`,
      resultSummary: `Not placed: approval ${detail ?? 'was not accepted'}`,
      safetyChecks: placementChecks(true, false),
    })
    return failResult(409, 'ADDITIONAL_APPROVAL_REQUIRED', 'That approval is no longer valid for this order. Approve the exact total again to continue.', next, { conversationState: 'AWAITING_CONFIRMATION' })
  }

  const status: 'INVALIDATED' | 'EXPIRED' = code === 'CONFIRMATION_EXPIRED' ? 'EXPIRED' : 'INVALIDATED'
  let message = messageForCode(code, payload)
  let httpStatus = 422
  if (result.transportError) {
    message = 'We could not confirm whether that order went through. Check your Orders before trying again.'
    httpStatus = 503
  } else if (code === 'CONFIRMATION_EXPIRED') {
    httpStatus = 409
    message = 'This preview expired before it was placed. Ask Genie for a fresh preview.'
  } else if (code === 'CONFIRMATION_INVALIDATED') {
    httpStatus = 409
    message = 'That confirmation is no longer valid. Check your Orders, then ask Genie for a fresh preview if needed.'
  }
  const failedRow = await invalidateForFailure({
    admin,
    row,
    status,
    reason: result.transportError ? 'PLACEMENT_UNCERTAIN' : code,
    conversationState: result.transportError ? 'TRACKING' : 'CART_EDITING',
  })
  await logPlacement({
    admin,
    row,
    durationMs,
    payload,
    succeeded: false,
    errorCode: code,
    inputSummary: `final placement for ₹${row.total_inr}`,
    resultSummary: `Not placed (${code}): ${message}`,
    safetyChecks: placementChecks(true, true),
  })
  return failResult(httpStatus, code, message, failedRow, { conversationState: result.transportError ? 'TRACKING' : 'CART_EDITING' })
}

export async function pendingActionForConversation(admin: GenieAdmin, conversationId: string) {
  return getLatestPendingAction(admin, conversationId)
}

export function defaultState() {
  return defaultStateData()
}

/**
 * Called by non-Genie commerce entry points (basket buttons, the standalone
 * order modal). Any cart or preview change makes an earlier Genie approval stale.
 */
export async function invalidateGenieOrderApprovals(
  userId: string,
  reason: string,
  options: { conversationState?: GenieState | null } = {},
): Promise<void> {
  try {
    await invalidatePendingActions(genieAdmin(), { userId }, reason, options)
  } catch (error) {
    console.error('[genie] approval invalidation failed', { type: error instanceof Error ? error.name : typeof error })
  }
}
