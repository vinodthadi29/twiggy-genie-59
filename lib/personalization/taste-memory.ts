/**
 * Taste Memory — deterministic aggregation of a person's completed orders.
 *
 * Only food facts are derived: frequently ordered dishes and restaurants,
 * cuisine mix, spice level and typical spend. Nothing here infers health,
 * religion, income or any other sensitive trait, and nothing here is used as
 * a safety rule: saved diet and allergen restrictions are always enforced
 * separately by the eligibility filter before any memory value is read.
 */

export type TasteMemoryOrderItem = {
  dish_id: string | null
  dish_name: string
  quantity: number
  spice_level?: number | null
}

export type TasteMemoryOrder = {
  id: string
  created_at: string
  total_inr: number
  restaurant_id: string
  restaurant_name: string
  cuisine: string | null
  items: TasteMemoryOrderItem[]
}

export type TasteMemoryDish = {
  dish_id: string
  dish_name: string
  restaurant_id: string
  orders: number
  quantity: number
  last_ordered_at: string
}

export type TasteMemoryRestaurant = {
  restaurant_id: string
  restaurant_name: string
  cuisine: string | null
  orders: number
}

export type TasteMemoryCuisine = {
  cuisine: string
  orders: number
  share: number
}

export type TasteMemorySummary = {
  orderCount: number
  topDishes: TasteMemoryDish[]
  dishHistory: TasteMemoryDish[]
  topRestaurants: TasteMemoryRestaurant[]
  cuisines: TasteMemoryCuisine[]
  preferredSpice: number | null
  spiceLabel: 'mild' | 'medium' | 'spicy' | null
  typicalSpend: { min_inr: number; max_inr: number; median_inr: number; average_inr: number } | null
  lastOrderedAt: string | null
}

export function emptyTasteMemory(): TasteMemorySummary {
  return {
    orderCount: 0,
    topDishes: [],
    dishHistory: [],
    topRestaurants: [],
    cuisines: [],
    preferredSpice: null,
    spiceLabel: null,
    typicalSpend: null,
    lastOrderedAt: null,
  }
}

function nearestRank(sorted: number[], percentile: number): number {
  if (sorted.length === 0) return 0
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(percentile * sorted.length) - 1))
  return sorted[index]
}

function spiceLabelFor(value: number): 'mild' | 'medium' | 'spicy' {
  if (value <= 2) return 'mild'
  if (value <= 3.5) return 'medium'
  return 'spicy'
}

/** Aggregates completed orders into a bounded, explainable summary. */
export function computeTasteMemory(orders: TasteMemoryOrder[]): TasteMemorySummary {
  if (!orders.length) return emptyTasteMemory()

  const dishMap = new Map<string, TasteMemoryDish>()
  const restaurantMap = new Map<string, TasteMemoryRestaurant>()
  const cuisineCounts = new Map<string, number>()
  const totals: number[] = []
  let spiceWeighted = 0
  let spiceQuantity = 0
  let lastOrderedAt: string | null = null

  for (const order of orders) {
    totals.push(Math.max(0, Math.round(order.total_inr)))
    if (!lastOrderedAt || order.created_at > lastOrderedAt) lastOrderedAt = order.created_at

    const restaurant = restaurantMap.get(order.restaurant_id) ?? {
      restaurant_id: order.restaurant_id,
      restaurant_name: order.restaurant_name,
      cuisine: order.cuisine,
      orders: 0,
    }
    restaurant.orders += 1
    restaurantMap.set(order.restaurant_id, restaurant)

    const cuisine = order.cuisine?.trim()
    if (cuisine) cuisineCounts.set(cuisine, (cuisineCounts.get(cuisine) ?? 0) + 1)

    const seenInOrder = new Set<string>()
    for (const item of order.items) {
      const key = item.dish_id ?? `name:${item.dish_name.toLowerCase()}`
      const existing = dishMap.get(key) ?? {
        dish_id: item.dish_id ?? '',
        dish_name: item.dish_name,
        restaurant_id: order.restaurant_id,
        orders: 0,
        quantity: 0,
        last_ordered_at: order.created_at,
      }
      if (!seenInOrder.has(key)) {
        existing.orders += 1
        seenInOrder.add(key)
      }
      existing.quantity += Math.max(0, item.quantity)
      if (order.created_at > existing.last_ordered_at) existing.last_ordered_at = order.created_at
      dishMap.set(key, existing)

      if (typeof item.spice_level === 'number' && Number.isFinite(item.spice_level) && item.quantity > 0) {
        spiceWeighted += item.spice_level * item.quantity
        spiceQuantity += item.quantity
      }
    }
  }

  const dishHistory = [...dishMap.values()]
    .map((dish) => ({ ...dish, dish_id: dish.dish_id || `name:${dish.dish_name.toLowerCase()}` }))
    .sort((a, b) => b.orders - a.orders || b.quantity - a.quantity || a.dish_name.localeCompare(b.dish_name))
    .slice(0, 100)
  const topDishes = dishHistory.slice(0, 5)

  const topRestaurants = [...restaurantMap.values()]
    .sort((a, b) => b.orders - a.orders || a.restaurant_name.localeCompare(b.restaurant_name))
    .slice(0, 10)

  const orderCount = orders.length
  const cuisines: TasteMemoryCuisine[] = [...cuisineCounts.entries()]
    .map(([cuisine, count]) => ({ cuisine, orders: count, share: Math.round((count / orderCount) * 1000) / 1000 }))
    .sort((a, b) => b.orders - a.orders || a.cuisine.localeCompare(b.cuisine))

  let preferredSpice: number | null = null
  if (spiceQuantity > 0) {
    const mean = spiceWeighted / spiceQuantity
    preferredSpice = Math.round(mean * 2) / 2
  }

  const sortedTotals = [...totals].sort((a, b) => a - b)
  const typicalSpend = {
    min_inr: sortedTotals[0],
    max_inr: sortedTotals[sortedTotals.length - 1],
    median_inr: nearestRank(sortedTotals, 0.5),
    average_inr: Math.round(sortedTotals.reduce((sum, value) => sum + value, 0) / sortedTotals.length),
  }

  return {
    orderCount,
    topDishes,
    dishHistory,
    topRestaurants,
    cuisines,
    preferredSpice,
    spiceLabel: preferredSpice == null ? null : spiceLabelFor(preferredSpice),
    typicalSpend,
    lastOrderedAt,
  }
}

/** Plain-language list used in the Genie prompt (food facts only). */
export function describeTasteMemory(summary: TasteMemorySummary | null, favoriteNames: string[] = []): string[] {
  if (!summary || summary.orderCount === 0) {
    const lines = ['No completed orders have been recorded yet, so there is no order history to draw on.']
    if (favoriteNames.length) lines.push(`Favourites saved: ${favoriteNames.slice(0, 8).join(', ')}.`)
    return lines
  }
  const lines: string[] = [`Completed orders learned from: ${summary.orderCount}.`]
  if (summary.cuisines.length) {
    lines.push(`Cuisines: ${summary.cuisines.slice(0, 3).map((item) => `${item.cuisine} (${Math.round(item.share * 100)}%)`).join(', ')}.`)
  }
  if (summary.topDishes.length) {
    lines.push(`Frequently ordered dishes: ${summary.topDishes.map((dish) => `${dish.dish_name} ×${dish.quantity}`).join(', ')}.`)
  }
  if (summary.topRestaurants.length) {
    lines.push(`Frequently ordered restaurants: ${summary.topRestaurants.slice(0, 3).map((item) => `${item.restaurant_name} (${item.orders})`).join(', ')}.`)
  }
  if (summary.preferredSpice != null) {
    lines.push(`Typical spice level: ${summary.preferredSpice}/5 (${summary.spiceLabel}).`)
  }
  if (summary.typicalSpend) {
    lines.push(`Typical spend: median ₹${summary.typicalSpend.median_inr}, usual range ₹${summary.typicalSpend.min_inr}–₹${summary.typicalSpend.max_inr}.`)
  }
  if (favoriteNames.length) lines.push(`Favourites saved: ${favoriteNames.slice(0, 8).join(', ')}.`)
  return lines
}
