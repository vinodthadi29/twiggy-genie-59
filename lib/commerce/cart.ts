import type { AuthenticatedUserContext } from '@/lib/auth/user-context'
import { failure, rpcFailure } from '@/lib/commerce/shared'

export type CartAction = 'add' | 'remove' | 'set' | 'replace'

export type CartItemView = {
  dish_id: string
  dish_name: string
  quantity: number
  unit_price_inr: number
  unit_price_paise: number
  line_total_inr: number
  line_total_paise: number
  restaurant_id: string
  restaurant_name: string
  allergens: string[]
  allergens_complete: boolean
  veg_type: string
  jain_friendly: boolean
  spice_level: number
  prep_minutes: number
  is_available: boolean
  is_published: boolean
  restaurant_is_open: boolean
  restaurant_is_published: boolean
}

export type CartView = {
  ok: true
  cart_id: string | null
  cart_status: string
  cart_version: number
  item_count: number
  line_count: number
  items: CartItemView[]
  subtotal_paise: number
  subtotal_inr: number
  delivery_fee_paise: number
  total_paise: number
  total_inr: number
  restaurant_id: string | null
  restaurant_name: string | null
  mixed_restaurants: boolean
  budget_inr: number | null
  budget_paise: number | null
  delivery_address: string | null
  city: string | null
}

type RpcResult = { ok?: boolean; code?: string; detail?: string } & Record<string, unknown>

export async function viewCart(context: AuthenticatedUserContext): Promise<CartView> {
  const { data, error } = await context.supabase.rpc('tg_cart_view')
  if (error) throw rpcFailure('tg_cart_view', error)
  const result = data as RpcResult | null
  if (!result?.ok) throw failure(result?.code ?? 'UNAUTHORIZED', result?.detail)
  return result as unknown as CartView
}

export type MutateCartInput = {
  dish_id: string
  action: CartAction
  quantity?: number
}

export async function mutateCart(context: AuthenticatedUserContext, input: MutateCartInput) {
  const quantity = input.quantity ?? 1
  const minimum = input.action === 'set' ? 0 : 1
  if (!Number.isInteger(quantity) || quantity < minimum || quantity > 10) throw failure('INVALID_QUANTITY')
  if (input.action !== 'set' && quantity === 0) throw failure('INVALID_QUANTITY')

  const { data, error } = await context.supabase.rpc('tg_mutate_cart_item', {
    p_dish_id: input.dish_id,
    p_action: input.action,
    p_quantity: quantity,
  })
  if (error) throw rpcFailure('tg_mutate_cart_item', error)
  const result = data as RpcResult | null
  if (!result?.ok) {
    const extra = result?.budget_inr != null ? { budget_inr: result.budget_inr } : {}
    throw failure(result?.code ?? 'DISH_UNAVAILABLE', result?.detail, extra)
  }
  const cart = await viewCart(context)
  return {
    ok: true as const,
    action: input.action,
    dish_id: input.dish_id,
    quantity: typeof result.quantity === 'number' ? result.quantity : quantity,
    cart,
  }
}
