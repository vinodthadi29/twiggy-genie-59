import type { AuthenticatedUserContext } from '@/lib/auth/user-context'
import { escapeLike, failure, isUuid } from '@/lib/commerce/shared'
import { evaluateDishSafety, evaluateOrderBudget, type DietaryPreference } from '@/lib/guardrails/food-safety'

type ProfileRow = {
  city: string | null
  dietary_preference: DietaryPreference | null
  allergens: string[] | null
  budget_inr: number | null
}

type RestaurantRow = {
  id: string
  name: string
  city: string
  cuisine: string
  rating: number | null
  price_band: number | null
  open_hours: string | null
  is_open: boolean
  is_published: boolean
}

type DishRow = {
  id: string
  restaurant_id: string
  name: string
  price_inr: number
  price_paise: number
  veg_type: 'veg' | 'egg' | 'nonveg'
  jain_friendly: boolean
  spice_level: number
  allergens: string[] | null
  allergens_complete: boolean
  prep_minutes: number
  rating: number | null
  is_published: boolean
  is_available: boolean
}

const restaurantColumns = 'id, name, city, cuisine, rating, price_band, open_hours, is_open, is_published'
const dishColumns =
  'id, restaurant_id, name, price_inr, price_paise, veg_type, jain_friendly, spice_level, allergens, allergens_complete, prep_minutes, rating, is_published, is_available'

async function loadProfile(context: AuthenticatedUserContext): Promise<ProfileRow | null> {
  const { data, error } = await context.supabase
    .from('profiles')
    .select('city, dietary_preference, allergens, budget_inr')
    .eq('id', context.user.id)
    .maybeSingle()
  if (error) {
    console.error('[commerce] profile lookup failed', { code: error.code ?? 'unknown' })
    throw failure('SERVICE_UNAVAILABLE')
  }
  return (data as ProfileRow | null) ?? null
}

export type SearchRestaurantsInput = {
  query?: string
  cuisine?: string
  city?: string
  limit?: number
}

export async function searchRestaurants(context: AuthenticatedUserContext, input: SearchRestaurantsInput) {
  const profile = await loadProfile(context)
  const city = input.city?.trim() || profile?.city || null
  const query = input.query?.trim()
  const cuisine = input.cuisine?.trim()
  const limit = Math.min(Math.max(input.limit ?? 10, 1), 25)

  let request = context.supabase
    .from('restaurants')
    .select(restaurantColumns)
    .eq('is_published', true)
    .eq('is_open', true)
  if (city) request = request.eq('city', city)
  if (cuisine) request = request.ilike('cuisine', `%${escapeLike(cuisine)}%`)
  if (query) request = request.ilike('name', `%${escapeLike(query)}%`)
  const { data, error } = await request
    .order('rating', { ascending: false, nullsFirst: false })
    .order('name', { ascending: true })
    .limit(limit)
  if (error) {
    console.error('[commerce] restaurant search failed', { code: error.code ?? 'unknown' })
    throw failure('SERVICE_UNAVAILABLE')
  }
  const restaurants = (data ?? []) as unknown as RestaurantRow[]
  return {
    ok: true as const,
    count: restaurants.length,
    city,
    restaurants: restaurants.map((restaurant) => ({
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      rating: restaurant.rating,
      price_band: restaurant.price_band,
      open_hours: restaurant.open_hours,
      is_open: restaurant.is_open,
    })),
  }
}

export type GetMenuInput = {
  restaurant_id?: string
  query?: string
  limit?: number
}

const DISH_QUERY_STOP_WORDS = new Set([
  'a', 'an', 'and', 'any', 'are', 'dish', 'dishes', 'food', 'for', 'i', 'in', 'is', 'me', 'of', 'or',
  'something', 'the', 'to', 'want', 'with',
])

/**
 * Models often pass a phrase like "soup or curry or dal" as a query. Matching that
 * whole string against a dish name never succeeds, so each meaningful word is
 * matched independently instead.
 */
export function dishQueryTokens(query: string): string[] {
  const tokens = query
    .trim()
    .toLocaleLowerCase('en-IN')
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 2 && !DISH_QUERY_STOP_WORDS.has(token))
  return [...new Set(tokens)]
}

export async function getMenu(context: AuthenticatedUserContext, input: GetMenuInput) {
  const profile = await loadProfile(context)
  if (!profile) throw failure('UNAUTHORIZED')
  const limit = Math.min(Math.max(input.limit ?? 20, 1), 50)
  const query = input.query?.trim().toLocaleLowerCase('en-IN')
  const queryTokens = query ? dishQueryTokens(query) : []

  let restaurant: RestaurantRow | null = null
  let dishRows: DishRow[] = []

  if (input.restaurant_id) {
    if (!isUuid(input.restaurant_id)) throw failure('DISH_UNAVAILABLE')
    const { data: restaurantData, error: restaurantError } = await context.supabase
      .from('restaurants')
      .select(restaurantColumns)
      .eq('id', input.restaurant_id)
      .maybeSingle()
    if (restaurantError) {
      console.error('[commerce] restaurant lookup failed', { code: restaurantError.code ?? 'unknown' })
      throw failure('SERVICE_UNAVAILABLE')
    }
    restaurant = (restaurantData as RestaurantRow | null) ?? null
    if (!restaurant || !restaurant.is_published) throw failure('DISH_UNAVAILABLE')
    if (profile.city && restaurant.city !== profile.city) throw failure('OUTSIDE_PROFILE_CITY')
    if (!restaurant.is_open) throw failure('RESTAURANT_CLOSED')

    const { data: dishData, error: dishError } = await context.supabase
      .from('dishes')
      .select(dishColumns)
      .eq('restaurant_id', restaurant.id)
      .eq('is_published', true)
      .eq('is_available', true)
      .order('name', { ascending: true })
      .limit(200)
    if (dishError) {
      console.error('[commerce] menu lookup failed', { code: dishError.code ?? 'unknown' })
      throw failure('SERVICE_UNAVAILABLE')
    }
    dishRows = (dishData ?? []) as unknown as DishRow[]
  } else {
    let request = context.supabase
      .from('dishes')
      .select(`${dishColumns}, restaurant:restaurants!inner(${restaurantColumns})`)
      .eq('is_published', true)
      .eq('is_available', true)
      .eq('restaurants.is_open', true)
      .eq('restaurants.is_published', true)
    if (profile.city) request = request.eq('restaurants.city', profile.city)
    const { data, error } = await request
      .order('rating', { ascending: false, nullsFirst: false })
      .limit(500)
    if (error) {
      console.error('[commerce] menu search failed', { code: error.code ?? 'unknown' })
      throw failure('SERVICE_UNAVAILABLE')
    }
    const rows = (data ?? []) as unknown as Array<DishRow & { restaurant: RestaurantRow | RestaurantRow[] }>
    dishRows = rows.map((row) => ({
      ...row,
      restaurant_id: Array.isArray(row.restaurant) ? row.restaurant[0].id : row.restaurant.id,
      _restaurant: Array.isArray(row.restaurant) ? row.restaurant[0] : row.restaurant,
    })) as unknown as DishRow[]
  }

  const restaurantById = new Map<string, RestaurantRow>()
  if (restaurant) restaurantById.set(restaurant.id, restaurant)

  const dishes = []
  for (const dish of dishRows) {
    const dishRestaurant =
      restaurantById.get(dish.restaurant_id) ??
      ((dish as unknown as { _restaurant?: RestaurantRow })._restaurant ?? null)
    if (!dishRestaurant) continue
    if (!restaurantById.has(dishRestaurant.id)) restaurantById.set(dishRestaurant.id, dishRestaurant)
    if (profile.city && dishRestaurant.city !== profile.city) continue
    if (evaluateDishSafety(profile, dish, dishRestaurant, true) !== null) continue
    if (evaluateOrderBudget(profile, dish.price_inr) !== null) continue
    if (queryTokens.length > 0) {
      const name = dish.name.toLocaleLowerCase('en-IN')
      if (!queryTokens.some((token) => name.includes(token))) continue
    }
    dishes.push({
      id: dish.id,
      name: dish.name,
      restaurant_id: dishRestaurant.id,
      restaurant_name: dishRestaurant.name,
      restaurant_city: dishRestaurant.city,
      restaurant_cuisine: dishRestaurant.cuisine,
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
    if (dishes.length >= limit) break
  }

  return {
    ok: true as const,
    restaurant: restaurant
      ? { id: restaurant.id, name: restaurant.name, city: restaurant.city, cuisine: restaurant.cuisine, is_open: restaurant.is_open }
      : null,
    count: dishes.length,
    dishes,
    filters: {
      dietary_preference: profile.dietary_preference,
      allergens: profile.allergens ?? [],
      budget_inr: profile.budget_inr,
      city: profile.city,
    },
  }
}
