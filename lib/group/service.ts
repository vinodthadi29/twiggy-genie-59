import type { AuthenticatedUserContext } from '@/lib/auth/user-context'
import { confirmationTtlSeconds, failure, generateCapabilityToken, hashCapabilityToken, isUuid, rpcFailure } from '@/lib/commerce/shared'
import { evaluateDishSafety, type DietaryPreference } from '@/lib/guardrails/food-safety'

type RpcResult = { ok?: boolean; code?: string; detail?: string } & Record<string, unknown>

const GROUP_INVITE_TTL_MIN_SECONDS = 60
const GROUP_INVITE_TTL_DEFAULT_SECONDS = 3600
const GROUP_INVITE_TTL_MAX_SECONDS = 86_400

export type GroupItemView = {
  group_item_id: string
  dish_id: string
  dish_name: string
  quantity: number
  unit_price_inr: number
  unit_price_paise: number
  line_total_inr: number
  line_total_paise: number
  prep_minutes: number
  veg_type: string
  jain_friendly: boolean
  spice_level: number
  allergens: string[]
  allergens_complete: boolean
  safety_error: string | null
}

export type GroupMemberView = {
  user_id: string
  role: 'owner' | 'member'
  display_name: string
  is_owner: boolean
  subtotal_paise: number
  subtotal_inr: number
  items: GroupItemView[]
}

export type GroupView = {
  ok: true
  group: {
    id: string
    name: string
    status: 'OPEN' | 'LOCKED' | 'PLACED' | 'CANCELLED'
    owner_id: string
    restaurant_id: string | null
    cart_version: number
    membership_version: number
    order_id: string | null
    delivery_address: string | null
    created_at: string
    updated_at: string
    finalized_at: string | null
  }
  restaurant: { id: string; name: string; city: string; cuisine: string; is_open: boolean; is_published: boolean } | null
  me: { user_id: string; is_owner: boolean; role: 'owner' | 'member' }
  members: GroupMemberView[]
  warnings: Array<{ code: string; member_id: string; dish_id: string; dish_name: string }>
  totals: {
    subtotal_paise: number
    subtotal_inr: number
    item_count: number
    line_count: number
    eta_minutes: number | null
    requires_large_order_approval: boolean
  }
  disclaimer: string
}

export type GroupSummary = {
  id: string
  name: string
  status: string
  role: 'owner' | 'member'
  restaurant_id: string | null
  restaurant_name: string | null
  member_count: number
  order_id: string | null
  created_at: string
  updated_at: string
}

export type GroupMenu = {
  ok: true
  restaurant: { id: string; name: string; city: string; cuisine: string; is_open: boolean }
  dishes: Array<{
    id: string
    name: string
    price_inr: number
    price_paise: number
    veg_type: string
    jain_friendly: boolean
    spice_level: number
    prep_minutes: number
    rating: number | null
    allergens: string[]
    allergens_complete: boolean
  }>
  filtered_out: number
  participant_budget: { budget_inr: number | null; spent_paise: number; remaining_paise: number | null }
  filters: { dietary_preference: string | null; allergens: string[] }
}

function unwrap<T>(name: string, data: unknown): T {
  const result = data as RpcResult | null
  if (!result?.ok) {
    const extra: Record<string, unknown> = {}
    for (const key of ['budget_inr', 'budget_scope', 'item_count', 'member_id', 'dish_id', 'status', 'total_paise', 'large_order_threshold_paise', 'large_order_threshold_inr']) {
      if (result?.[key] !== undefined) extra[key] = result[key]
    }
    throw failure(result?.code ?? 'SERVICE_UNAVAILABLE', result?.detail, extra)
  }
  return result as unknown as T
}

async function callRpc<T>(context: AuthenticatedUserContext, name: string, params: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await context.supabase.rpc(name, params)
  if (error) throw rpcFailure(name, error)
  return unwrap<T>(name, data)
}

export async function listGroups(context: AuthenticatedUserContext) {
  return await callRpc<{ ok: true; groups: GroupSummary[] }>(context, 'tg_group_list')
}

export async function createGroup(context: AuthenticatedUserContext, input: { name: string; restaurant_id?: string }) {
  return await callRpc<{ ok: true; group_id: string; name: string; status: string }>(context, 'tg_group_create', {
    p_name: input.name,
    p_restaurant_id: input.restaurant_id ?? null,
  })
}

export async function viewGroup(context: AuthenticatedUserContext, groupId: string): Promise<GroupView> {
  if (!isUuid(groupId)) throw failure('GROUP_NOT_FOUND')
  return await callRpc<GroupView>(context, 'tg_group_view', { p_group_id: groupId })
}

export async function setGroupRestaurant(context: AuthenticatedUserContext, groupId: string, restaurantId: string) {
  if (!isUuid(groupId) || !isUuid(restaurantId)) throw failure('INVALID_REQUEST')
  return await callRpc<{ ok: true; group_id: string; restaurant_id: string; restaurant_name: string }>(
    context, 'tg_group_set_restaurant', { p_group_id: groupId, p_restaurant_id: restaurantId },
  )
}

export async function createGroupInvite(context: AuthenticatedUserContext, groupId: string, ttlSeconds?: number) {
  if (!isUuid(groupId)) throw failure('GROUP_NOT_FOUND')
  const ttl = Math.min(GROUP_INVITE_TTL_MAX_SECONDS, Math.max(GROUP_INVITE_TTL_MIN_SECONDS, ttlSeconds ?? GROUP_INVITE_TTL_DEFAULT_SECONDS))
  const token = generateCapabilityToken()
  const result = await callRpc<{ ok: true; invite_id: string; group_id: string; expires_at: string; expires_in_seconds: number }>(
    context, 'tg_group_invite_create', { p_group_id: groupId, p_token_hash: hashCapabilityToken(token), p_ttl_seconds: ttl },
  )
  return { ...result, token, path: `/group/join/${token}` }
}

export async function revokeGroupInvite(context: AuthenticatedUserContext, groupId: string, inviteId: string) {
  if (!isUuid(groupId) || !isUuid(inviteId)) throw failure('INVALID_REQUEST')
  return await callRpc<{ ok: true; invite_id: string; revoked_at: string }>(context, 'tg_group_invite_revoke', {
    p_group_id: groupId, p_invite_id: inviteId,
  })
}

export async function joinGroup(context: AuthenticatedUserContext, token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) throw failure('INVITE_INVALID')
  return await callRpc<{ ok: true; group_id: string; joined: boolean; already_member: boolean }>(context, 'tg_group_join', {
    p_token_hash: hashCapabilityToken(token),
  })
}

export type GroupItemMode = 'add' | 'remove' | 'set'

export async function mutateGroupItem(context: AuthenticatedUserContext, groupId: string, input: { dish_id: string; mode?: GroupItemMode; quantity?: number }) {
  if (!isUuid(groupId) || !isUuid(input.dish_id)) throw failure('INVALID_REQUEST')
  const mode = input.mode ?? 'add'
  const quantity = input.quantity ?? 1
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > 10 || (mode !== 'set' && quantity < 1)) throw failure('INVALID_QUANTITY')
  return await callRpc<{ ok: true; group_id: string; dish_id: string; quantity: number }>(context, 'tg_group_item_mutate', {
    p_group_id: groupId, p_dish_id: input.dish_id, p_action: mode, p_quantity: quantity,
  })
}

export async function leaveGroup(context: AuthenticatedUserContext, groupId: string) {
  if (!isUuid(groupId)) throw failure('GROUP_NOT_FOUND')
  return await callRpc<{ ok: true; group_id: string; left: boolean }>(context, 'tg_group_leave', { p_group_id: groupId })
}

export async function cancelGroup(context: AuthenticatedUserContext, groupId: string) {
  if (!isUuid(groupId)) throw failure('GROUP_NOT_FOUND')
  return await callRpc<{ ok: true; group_id: string; status: string; already_cancelled: boolean }>(context, 'tg_group_cancel', { p_group_id: groupId })
}

export async function previewGroupOrder(context: AuthenticatedUserContext, groupId: string, deliveryAddress?: string) {
  if (!isUuid(groupId)) throw failure('GROUP_NOT_FOUND')
  const token = generateCapabilityToken()
  const result = await callRpc<Record<string, unknown>>(context, 'tg_group_prepare', {
    p_group_id: groupId,
    p_token_hash: hashCapabilityToken(token),
    p_ttl_seconds: confirmationTtlSeconds(),
    p_delivery_address: deliveryAddress ?? null,
  })
  return { ...result, confirmation_id: token }
}

export async function approveGroupOrder(context: AuthenticatedUserContext, confirmationId: string) {
  if (!/^[a-f0-9]{64}$/.test(confirmationId)) throw failure('CONFIRMATION_INVALIDATED')
  const approvalToken = generateCapabilityToken()
  const result = await callRpc<Record<string, unknown>>(context, 'tg_group_approve', {
    p_token_hash: hashCapabilityToken(confirmationId),
    p_approval_token_hash: hashCapabilityToken(approvalToken),
    p_ttl_seconds: 180,
  })
  return { ...result, large_order_approval_id: approvalToken }
}

export async function placeGroupOrder(context: AuthenticatedUserContext, groupId: string, input: { confirmation_id: string; large_order_approval_id?: string }) {
  if (!isUuid(groupId)) throw failure('GROUP_NOT_FOUND')
  if (!/^[a-f0-9]{64}$/.test(input.confirmation_id)) throw failure('CONFIRMATION_INVALIDATED')
  if (input.large_order_approval_id && !/^[a-f0-9]{64}$/.test(input.large_order_approval_id)) throw failure('CONFIRMATION_INVALIDATED')
  return await callRpc<Record<string, unknown>>(context, 'tg_group_place', {
    p_group_id: groupId,
    p_token_hash: hashCapabilityToken(input.confirmation_id),
    p_approval_token_hash: input.large_order_approval_id ? hashCapabilityToken(input.large_order_approval_id) : null,
  })
}

type MenuDishRow = {
  id: string
  name: string
  price_inr: number
  price_paise: number
  veg_type: 'veg' | 'egg' | 'nonveg'
  jain_friendly: boolean
  spice_level: number
  prep_minutes: number
  rating: number | null
  allergens: string[] | null
  allergens_complete: boolean
  is_published: boolean
  is_available: boolean
  restaurant_id: string
}

type MemberProfileRow = {
  dietary_preference: DietaryPreference | null
  allergens: string[] | null
  budget_inr: number | null
}

/**
 * Menu for a Feast Together group. The dish safety engine runs against the
 * requesting member's own saved profile and remaining budget; the group's
 * chosen restaurant is used instead of the member's saved city so invited
 * friends from other cities can still contribute safely.
 */
export async function getGroupMenu(context: AuthenticatedUserContext, groupId: string): Promise<GroupMenu> {
  const view = await viewGroup(context, groupId)
  if (!view.restaurant) throw failure('GROUP_RESTAURANT_REQUIRED')
  if (!view.restaurant.is_published) throw failure('DISH_UNAVAILABLE')
  if (!view.restaurant.is_open) throw failure('RESTAURANT_CLOSED')

  const [{ data: profileData, error: profileError }, { data: dishData, error: dishError }] = await Promise.all([
    context.supabase.from('profiles').select('dietary_preference, allergens, budget_inr').eq('id', context.user.id).maybeSingle(),
    context.supabase
      .from('dishes')
      .select('id, name, price_inr, price_paise, veg_type, jain_friendly, spice_level, prep_minutes, rating, allergens, allergens_complete, is_published, is_available, restaurant_id')
      .eq('restaurant_id', view.restaurant.id)
      .eq('is_published', true)
      .eq('is_available', true)
      .order('name', { ascending: true })
      .limit(300),
  ])
  if (profileError) throw rpcFailure('profiles', profileError)
  if (dishError) throw rpcFailure('dishes', dishError)
  const profile = (profileData as MemberProfileRow | null) ?? null
  if (!profile) throw failure('UNAUTHORIZED')

  const myMembership = view.members.find((member) => member.user_id === context.user.id)
  const spentPaise = myMembership?.subtotal_paise ?? 0
  const budgetPaise = profile.budget_inr != null ? profile.budget_inr * 100 : null

  const dishes: GroupMenu['dishes'] = []
  let filteredOut = 0
  for (const dish of (dishData ?? []) as unknown as MenuDishRow[]) {
    const safety = evaluateDishSafety(profile, dish, view.restaurant, true)
    const overBudget = budgetPaise != null && spentPaise + dish.price_paise > budgetPaise
    if (safety !== null || overBudget) {
      filteredOut += 1
      continue
    }
    dishes.push({
      id: dish.id,
      name: dish.name,
      price_inr: dish.price_inr,
      price_paise: dish.price_paise,
      veg_type: dish.veg_type,
      jain_friendly: dish.jain_friendly,
      spice_level: dish.spice_level,
      prep_minutes: dish.prep_minutes,
      rating: dish.rating,
      allergens: dish.allergens ?? [],
      allergens_complete: dish.allergens_complete,
    })
  }

  return {
    ok: true,
    restaurant: {
      id: view.restaurant.id,
      name: view.restaurant.name,
      city: view.restaurant.city,
      cuisine: view.restaurant.cuisine,
      is_open: view.restaurant.is_open,
    },
    dishes,
    filtered_out: filteredOut,
    participant_budget: {
      budget_inr: profile.budget_inr,
      spent_paise: spentPaise,
      remaining_paise: budgetPaise != null ? Math.max(0, budgetPaise - spentPaise) : null,
    },
    filters: {
      dietary_preference: profile.dietary_preference,
      allergens: profile.allergens ?? [],
    },
  }
}
