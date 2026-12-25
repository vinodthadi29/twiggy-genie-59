import type { AuthenticatedUserContext } from '@/lib/auth/user-context'
import { failure, rpcFailure } from '@/lib/commerce/shared'
import {
  CANCELLABLE_STATUSES,
  CANCELLATION_POLICY,
  LARGE_ORDER_APPROVAL_TTL_SECONDS,
  LARGE_ORDER_THRESHOLD_INR,
  LARGE_ORDER_THRESHOLD_PAISE,
  TOKEN_PATTERN,
  confirmationTtlSeconds,
  generateCapabilityToken,
  hashCapabilityToken,
  isUuid,
  paiseToInr,
} from '@/lib/commerce/shared'

type RpcResult = { ok?: boolean; code?: string; detail?: string } & Record<string, unknown>

export type OrderLine = {
  dish_id: string
  dish_name: string
  quantity: number
  unit_price_inr: number
  unit_price_paise: number
  line_total_paise: number
  line_total_inr: number
  prep_minutes: number
}

export type OrderItemRow = {
  dish_id: string | null
  dish_name: string
  quantity: number
  unit_price_inr: number
  unit_price_paise: number
  line_total_inr: number
  line_total_paise: number
}

export type OrderEventRow = {
  status: string
  note: string | null
  created_at: string
}

export type OrderDetail = {
  id: string
  status: string
  restaurant_id: string
  restaurant_name: string | null
  subtotal_inr: number
  subtotal_paise: number
  delivery_fee_inr: number
  delivery_fee_paise: number
  total_inr: number
  total_paise: number
  delivery_address: string | null
  eta_minutes: number
  created_at: string
  updated_at: string
  estimated_delivery_at: string
  can_cancel: boolean
  cancelled_at: string | null
  cancellation_policy: string
}

export type TrackedOrder = {
  ok: true
  order: OrderDetail
  items: OrderItemRow[]
  events: OrderEventRow[]
}

function readSnapshotFailure(result: RpcResult): never {
  const extra: Record<string, unknown> = {}
  if (result.budget_inr != null) extra.budget_inr = result.budget_inr
  if (result.dish_id != null) extra.dish_id = result.dish_id
  throw failure(result.code ?? 'INVALID_REQUEST', result.detail, extra)
}

export type PreviewOrderInput = { delivery_address?: string | null }

export async function previewOrder(context: AuthenticatedUserContext, input: PreviewOrderInput = {}) {
  const rawAddress = typeof input.delivery_address === 'string' ? input.delivery_address.trim() : ''
  if (rawAddress.length > 240) throw failure('ADDRESS_REQUIRED', 'ADDRESS_TOO_LONG')

  const token = generateCapabilityToken()
  const ttl = confirmationTtlSeconds()
  const { data, error } = await context.supabase.rpc('tg_prepare_order', {
    p_token_hash: hashCapabilityToken(token),
    p_ttl_seconds: ttl,
    p_delivery_address: rawAddress || null,
  })
  if (error) throw rpcFailure('tg_prepare_order', error)
  const result = data as RpcResult | null
  if (!result?.ok) readSnapshotFailure(result ?? {})

  const totalPaise = Number(result.total_paise)
  const lines = (Array.isArray(result.lines) ? result.lines : []) as OrderLine[]
  return {
    ok: true as const,
    confirmation_id: token,
    expires_at: result.expires_at as string,
    expires_in_seconds: Number(result.expires_in_seconds ?? ttl),
    requires_additional_approval: result.requires_large_order_confirmation === true,
    large_order_threshold_inr: LARGE_ORDER_THRESHOLD_INR,
    large_order_threshold_paise: LARGE_ORDER_THRESHOLD_PAISE,
    order: {
      restaurant: {
        id: result.restaurant_id as string,
        name: result.restaurant_name as string,
        city: result.restaurant_city as string | null,
      },
      delivery_address: result.delivery_address as string,
      item_count: Number(result.item_count),
      currency: 'INR' as const,
      eta_minutes: Number(result.eta_minutes),
      estimated_delivery_at: result.estimated_delivery_at as string,
      lines,
      subtotal_paise: totalPaise,
      delivery_fee_paise: 0,
      total_paise: totalPaise,
      subtotal_inr: paiseToInr(totalPaise),
      delivery_fee_inr: 0,
      total_inr: paiseToInr(totalPaise),
    },
  }
}

export type ApproveLargeOrderInput = { confirmation_id: string }

export async function approveLargeOrder(context: AuthenticatedUserContext, input: ApproveLargeOrderInput) {
  if (!TOKEN_PATTERN.test(input.confirmation_id)) throw failure('CONFIRMATION_INVALIDATED')
  const approvalToken = generateCapabilityToken()
  const { data, error } = await context.supabase.rpc('tg_approve_large_order', {
    p_token_hash: hashCapabilityToken(input.confirmation_id),
    p_approval_token_hash: hashCapabilityToken(approvalToken),
    p_ttl_seconds: LARGE_ORDER_APPROVAL_TTL_SECONDS,
  })
  if (error) throw rpcFailure('tg_approve_large_order', error)
  const result = data as RpcResult | null
  if (!result?.ok) readSnapshotFailure(result ?? {})
  const totalPaise = Number(result.total_paise)
  return {
    ok: true as const,
    approval_id: approvalToken,
    expires_at: result.approval_expires_at as string,
    expires_in_seconds: Number(result.expires_in_seconds ?? LARGE_ORDER_APPROVAL_TTL_SECONDS),
    total_paise: totalPaise,
    total_inr: paiseToInr(totalPaise),
    large_order_threshold_inr: LARGE_ORDER_THRESHOLD_INR,
    large_order_threshold_paise: LARGE_ORDER_THRESHOLD_PAISE,
  }
}

export type PlaceOrderInput = {
  confirmation_id: string
  large_order_approval_id?: string | null
  issue_approval_challenge?: boolean
}

export async function placeOrder(context: AuthenticatedUserContext, input: PlaceOrderInput) {
  if (!TOKEN_PATTERN.test(input.confirmation_id)) throw failure('CONFIRMATION_INVALIDATED')
  const approvalId = input.large_order_approval_id?.trim() || null
  if (approvalId && !TOKEN_PATTERN.test(approvalId)) {
    throw failure('ADDITIONAL_APPROVAL_REQUIRED', 'INVALID_APPROVAL')
  }

  const { data, error } = await context.supabase.rpc('tg_place_order', {
    p_token_hash: hashCapabilityToken(input.confirmation_id),
    p_large_order_approval_hash: approvalId ? hashCapabilityToken(approvalId) : null,
  })
  if (error) throw rpcFailure('tg_place_order', error)
  const result = data as RpcResult | null

  if (!result?.ok) {
    if (
      result?.code === 'ADDITIONAL_APPROVAL_REQUIRED'
      && input.issue_approval_challenge
      && !approvalId
      && result.detail === 'APPROVAL_NOT_OBTAINED'
    ) {
      const approval = await approveLargeOrder(context, { confirmation_id: input.confirmation_id })
      throw failure('ADDITIONAL_APPROVAL_REQUIRED', 'APPROVAL_NOT_OBTAINED', {
        total_paise: approval.total_paise,
        total_inr: approval.total_inr,
        large_order_approval_id: approval.approval_id,
        approval_expires_at: approval.expires_at,
        expires_in_seconds: approval.expires_in_seconds,
        large_order_threshold_inr: LARGE_ORDER_THRESHOLD_INR,
        large_order_threshold_paise: LARGE_ORDER_THRESHOLD_PAISE,
        instructions:
          'The order was NOT placed. Ask the user to explicitly approve this exact total, then call place_order again with both confirmation_id and large_order_approval_id before it expires.',
      })
    }
    const extra: Record<string, unknown> = {}
    for (const key of ['total_paise', 'total_inr', 'large_order_threshold_paise', 'large_order_threshold_inr', 'status', 'budget_inr']) {
      if (result?.[key] != null) extra[key] = result[key]
    }
    throw failure(result?.code ?? 'CONFIRMATION_INVALIDATED', result?.detail, extra)
  }

  const totalPaise = Number(result.total_paise)
  return {
    ok: true as const,
    order_id: result.order_id as string,
    status: result.status as string,
    restaurant: {
      id: result.restaurant_id as string,
      name: result.restaurant_name as string,
    },
    subtotal_paise: totalPaise,
    delivery_fee_paise: 0,
    total_paise: totalPaise,
    subtotal_inr: paiseToInr(totalPaise),
    delivery_fee_inr: 0,
    total_inr: paiseToInr(totalPaise),
    delivery_address: result.delivery_address as string,
    eta_minutes: Number(result.eta_minutes),
    created_at: result.created_at as string,
    estimated_delivery_at: result.estimated_delivery_at as string,
    restaurant_confirmation: (result.restaurant_confirmation as string) ?? 'not_requested',
    can_cancel: true,
    cancellation_policy: CANCELLATION_POLICY,
  }
}

export async function trackOrder(context: AuthenticatedUserContext, orderId: string): Promise<TrackedOrder> {
  if (!isUuid(orderId)) throw failure('ORDER_NOT_FOUND')
  const { data, error } = await context.supabase.rpc('tg_track_order', { p_order_id: orderId })
  if (error) throw rpcFailure('tg_track_order', error)
  const result = data as RpcResult | null
  if (!result?.ok) {
    throw failure(result?.code ?? 'ORDER_NOT_FOUND', result?.detail, result?.status ? { status: result.status } : {})
  }
  return {
    ok: true,
    order: result.order as OrderDetail,
    items: (result.items ?? []) as OrderItemRow[],
    events: (result.events ?? []) as OrderEventRow[],
  }
}

export type CancelOrderInput = { order_id: string; reason?: string | null }

export async function cancelOrder(context: AuthenticatedUserContext, input: CancelOrderInput) {
  if (!isUuid(input.order_id)) throw failure('ORDER_NOT_FOUND')
  const reason = typeof input.reason === 'string' ? input.reason.trim().slice(0, 200) : null
  const { data, error } = await context.supabase.rpc('tg_cancel_order', {
    p_order_id: input.order_id,
    p_reason: reason || null,
  })
  if (error) throw rpcFailure('tg_cancel_order', error)
  const result = data as RpcResult | null
  if (!result?.ok) {
    throw failure(result?.code ?? 'NOT_CANCELLABLE', result?.detail, result?.status ? { status: result.status } : {})
  }
  const tracked = await trackOrder(context, input.order_id)
  return {
    ...tracked,
    already_cancelled: result.already_cancelled === true,
  }
}

type OrderSummaryRow = {
  id: string
  status: string
  subtotal_inr: number
  delivery_fee_inr: number
  total_inr: number
  total_paise: number
  eta_minutes: number
  created_at: string
  restaurant: { name: string | null } | { name: string | null }[] | null
}

export async function listOrders(context: AuthenticatedUserContext) {
  const { data, error } = await context.supabase
    .from('orders')
    .select('id, status, subtotal_inr, delivery_fee_inr, total_inr, total_paise, eta_minutes, created_at, restaurant:restaurants(name)')
    .eq('user_id', context.user.id)
    .order('created_at', { ascending: false })
    .limit(20)
  if (error) {
    console.error('[commerce] order list failed', { code: error.code ?? 'unknown' })
    throw failure('SERVICE_UNAVAILABLE')
  }
  const rows = (data ?? []) as unknown as OrderSummaryRow[]
  const orders = await Promise.all(
    rows.map(async (row) => {
      let status = row.status
      if (['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY'].includes(status)) {
        const { data: advanced } = await context.supabase.rpc('tg_advance_order', { p_order_id: row.id })
        if ((advanced as { ok?: boolean; status?: string } | null)?.ok) {
          status = (advanced as { status?: string }).status ?? status
        }
      }
      const restaurant = Array.isArray(row.restaurant) ? row.restaurant[0] : row.restaurant
      const eta = Math.max(row.eta_minutes ?? 30, 25)
      return {
        id: row.id,
        status,
        restaurant_name: restaurant?.name ?? null,
        subtotal_inr: row.subtotal_inr,
        delivery_fee_inr: row.delivery_fee_inr,
        total_inr: row.total_inr,
        total_paise: row.total_paise,
        eta_minutes: eta,
        created_at: row.created_at,
        estimated_delivery_at: new Date(new Date(row.created_at).getTime() + eta * 60_000).toISOString(),
        can_cancel: (CANCELLABLE_STATUSES as readonly string[]).includes(status),
      }
    }),
  )
  return { ok: true as const, orders }
}
