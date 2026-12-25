import type { AuthenticatedUserContext } from '@/lib/auth/user-context'
import { mutateCart, viewCart, type CartView } from './cart'
import { trackOrder } from './orders'
import { failure, isUuid } from './shared'
import {
  evaluateDishSafety,
  safetyMessage,
  type DietaryPreference,
  type FoodProfile,
} from '@/lib/guardrails/food-safety'

export type ReorderBlocker = {
  dish_id: string | null
  dish_name: string
  code: string
  message: string
}

export type ReorderWarning = {
  dish_id: string | null
  dish_name: string
  code: string
  message: string
}

export type ReorderLine = {
  dish_id: string
  dish_name: string
  quantity: number
  unit_price_inr: number
  previous_unit_price_inr: number
  line_total_inr: number
  previous_line_total_inr: number
  prep_minutes: number
}

export type ReorderPreview = {
  ok: true
  order_id: string
  restaurant: { id: string; name: string | null; is_open: boolean; is_published: boolean }
  lines: ReorderLine[]
  blockers: ReorderBlocker[]
  warnings: ReorderWarning[]
  can_apply: boolean
  price_changed: boolean
  estimate: {
    item_count: number
    subtotal_inr: number
    previous_total_inr: number
    budget_inr: number | null
    eta_minutes: number
  }
}

type ProfileRow = {
  city: string | null
  dietary_preference: DietaryPreference | null
  allergens: string[] | null
  budget_inr: number | null
}

type DishRow = {
  id: string
  restaurant_id: string
  name: string
  veg_type: 'veg' | 'egg' | 'nonveg'
  jain_friendly: boolean
  allergens: string[] | null
  allergens_complete: boolean
  is_published: boolean
  is_available: boolean
  price_inr: number
  prep_minutes: number
}

type RestaurantRow = {
  id: string
  name: string
  city: string
  is_open: boolean
  is_published: boolean
}

/**
 * Re-validates a past order against *today's* menu, prices, restaurant state
 * and the person's saved food profile before anything can be added to the
 * basket. Blockers prevent reordering; warnings (such as a changed price) are
 * shown for review.
 */
export async function buildReorderPreview(context: AuthenticatedUserContext, orderId: string): Promise<{
  preview: ReorderPreview
  plan: Array<{ dish_id: string; quantity: number }>
}> {
  if (!isUuid(orderId)) throw failure('ORDER_NOT_FOUND')
  const tracked = await trackOrder(context, orderId)
  const order = tracked.order

  const { data: profileRow, error: profileError } = await context.supabase
    .from('profiles')
    .select('city, dietary_preference, allergens, budget_inr')
    .eq('id', context.user.id)
    .maybeSingle()
  if (profileError) throw failure('SERVICE_UNAVAILABLE')
  const profileRowTyped = profileRow as ProfileRow | null
  const profile: FoodProfile | null = profileRowTyped
    ? {
        dietary_preference: profileRowTyped.dietary_preference,
        allergens: Array.isArray(profileRowTyped.allergens) ? profileRowTyped.allergens : [],
        budget_inr: typeof profileRowTyped.budget_inr === 'number' ? profileRowTyped.budget_inr : null,
      }
    : null

  const { data: restaurantRow } = await context.supabase
    .from('restaurants')
    .select('id, name, city, is_open, is_published')
    .eq('id', order.restaurant_id)
    .maybeSingle()
  const restaurant = (restaurantRow as RestaurantRow | null) ?? null

  const dishIds = [...new Set(tracked.items.map((item) => item.dish_id).filter((value): value is string => Boolean(value)))]
  const dishById = new Map<string, DishRow>()
  if (dishIds.length) {
    const { data: dishRows } = await context.supabase
      .from('dishes')
      .select('id, restaurant_id, name, veg_type, jain_friendly, allergens, allergens_complete, is_published, is_available, price_inr, prep_minutes')
      .in('id', dishIds)
    for (const dish of (dishRows ?? []) as DishRow[]) dishById.set(dish.id, dish)
  }

  const blockers: ReorderBlocker[] = []
  const warnings: ReorderWarning[] = []
  const lines: ReorderLine[] = []
  const plan: Array<{ dish_id: string; quantity: number }> = []
  let currentTotal = 0
  let previousTotal = 0
  let maxPrep = 0

  for (const item of tracked.items) {
    const previousLineTotal = item.line_total_inr
    previousTotal += previousLineTotal
    const dish = item.dish_id ? dishById.get(item.dish_id) : undefined
    if (!dish) {
      blockers.push({
        dish_id: item.dish_id ?? null,
        dish_name: item.dish_name,
        code: 'DISH_UNAVAILABLE',
        message: `${item.dish_name} is no longer in the current menu.`,
      })
      continue
    }
    if (!profile || !profile.dietary_preference) {
      blockers.push({
        dish_id: dish.id,
        dish_name: dish.name,
        code: 'DIET_VIOLATION',
        message: 'Save your dietary preference in your food profile before reordering.',
      })
      continue
    }
    if (profileRowTyped?.city && restaurant && restaurant.city !== profileRowTyped.city) {
      blockers.push({
        dish_id: dish.id,
        dish_name: dish.name,
        code: 'OUTSIDE_PROFILE_CITY',
        message: `${restaurant.name} does not deliver to your saved city (${profileRowTyped.city}).`,
      })
      continue
    }
    const safety = evaluateDishSafety(
      profile,
      {
        veg_type: dish.veg_type,
        jain_friendly: dish.jain_friendly,
        allergens: dish.allergens,
        allergens_complete: dish.allergens_complete,
        is_published: dish.is_published,
        is_available: dish.is_available,
        price_inr: dish.price_inr,
      },
      restaurant ? { is_published: restaurant.is_published, is_open: restaurant.is_open } : null,
      true,
    )
    if (safety) {
      blockers.push({
        dish_id: dish.id,
        dish_name: dish.name,
        code: safety,
        message: `${dish.name}: ${safetyMessage(safety)}`,
      })
      continue
    }
    if (item.quantity > 10) {
      blockers.push({
        dish_id: dish.id,
        dish_name: dish.name,
        code: 'INVALID_QUANTITY',
        message: `${dish.name}: the basket supports at most 10 of one dish.`,
      })
      continue
    }

    const lineTotal = dish.price_inr * item.quantity
    currentTotal += lineTotal
    const changed = dish.price_inr !== item.unit_price_inr
    if (changed) {
      const delta = lineTotal - previousLineTotal
      warnings.push({
        dish_id: dish.id,
        dish_name: dish.name,
        code: 'PRICE_CHANGED',
        message: `${dish.name} is now ₹${dish.price_inr} (was ₹${item.unit_price_inr}) — ${delta > 0 ? `+₹${delta}` : `−₹${Math.abs(delta)}`} for ${item.quantity}.`,
      })
    }
    maxPrep = Math.max(maxPrep, dish.prep_minutes)
    lines.push({
      dish_id: dish.id,
      dish_name: dish.name,
      quantity: item.quantity,
      unit_price_inr: dish.price_inr,
      previous_unit_price_inr: item.unit_price_inr,
      line_total_inr: lineTotal,
      previous_line_total_inr: previousLineTotal,
      prep_minutes: dish.prep_minutes,
    })
    plan.push({ dish_id: dish.id, quantity: item.quantity })
  }

  const budgetInr = profile?.budget_inr ?? null
  if (lines.length > 0 && budgetInr != null && currentTotal > budgetInr) {
    blockers.push({
      dish_id: null,
      dish_name: 'Order total',
      code: 'BUDGET_EXCEEDED',
      message: `Today's total for this order is ₹${currentTotal}, above your saved ₹${budgetInr} budget.`,
    })
  }
  if (lines.length === 0 && blockers.length === 0) {
    blockers.push({
      dish_id: null,
      dish_name: 'Order',
      code: 'EMPTY_CART',
      message: 'This order has no reorderable items.',
    })
  }

  const preview: ReorderPreview = {
    ok: true,
    order_id: order.id,
    restaurant: {
      id: order.restaurant_id,
      name: restaurant?.name ?? order.restaurant_name,
      is_open: restaurant?.is_open ?? false,
      is_published: restaurant?.is_published ?? false,
    },
    lines,
    blockers,
    warnings,
    can_apply: blockers.length === 0,
    price_changed: lines.some((line) => line.unit_price_inr !== line.previous_unit_price_inr),
    estimate: {
      item_count: lines.reduce((sum, line) => sum + line.quantity, 0),
      subtotal_inr: currentTotal,
      previous_total_inr: previousTotal,
      budget_inr: budgetInr,
      eta_minutes: Math.max(25, maxPrep + 15),
    },
  }
  return { preview, plan }
}

export async function previewReorder(context: AuthenticatedUserContext, orderId: string): Promise<ReorderPreview> {
  const { preview } = await buildReorderPreview(context, orderId)
  return preview
}

/**
 * Replaces the basket with the re-validated items. The first line uses the
 * atomic `replace` action (clearing anything else), then each remaining line
 * is set to its exact quantity; every write is re-checked by tg_mutate_cart_item.
 */
export async function applyReorder(context: AuthenticatedUserContext, orderId: string): Promise<{ ok: true; preview: ReorderPreview; cart: CartView }> {
  const { preview, plan } = await buildReorderPreview(context, orderId)
  if (!preview.can_apply || plan.length === 0) {
    const first = preview.blockers[0]
    throw failure(first?.code ?? 'INVALID_REQUEST', 'REORDER_BLOCKED', {
      blockers: preview.blockers,
      warnings: preview.warnings,
    })
  }
  const [first, ...rest] = plan
  await mutateCart(context, { dish_id: first.dish_id, action: 'replace', quantity: first.quantity })
  for (const line of rest) {
    await mutateCart(context, { dish_id: line.dish_id, action: 'set', quantity: line.quantity })
  }
  const cart = await viewCart(context)
  return { ok: true, preview, cart }
}
