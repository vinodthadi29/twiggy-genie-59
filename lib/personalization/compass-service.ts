import type { AuthenticatedUserContext } from '@/lib/auth/user-context'
import { failure } from '@/lib/commerce/shared'
import type { DietaryPreference } from '@/lib/guardrails/food-safety'
import {
  COMPASS_FORMULA_DOC,
  buildCompassCollections,
  rankCompassDishes,
  timeContextForCity,
  type CompassCollection,
  type CompassContext,
  type CompassDish,
  type CompassDishResult,
  type CompassProfile,
  type TimeContext,
} from './craving-compass'
import { loadTasteMemory } from './taste-memory-server'
import type { TasteMemorySummary } from './taste-memory'

export type CompassPayload = {
  ok: true
  ready: boolean
  reason?: string
  generatedAt: string
  formula: string
  time: TimeContext
  tasteMemory: {
    enabled: boolean
    orderCount: number
    summary: TasteMemorySummary | null
    favorites: string[]
  }
  collections: CompassCollection[]
  favourites: CompassDishResult[]
  eligibleCount: number
}

type ProfileRow = {
  city: string | null
  dietary_preference: DietaryPreference | null
  allergens: string[] | null
  budget_inr: number | null
  preferred_spice_level: number | null
}

type DishJoinRow = {
  id: string
  name: string
  price_inr: number
  veg_type: 'veg' | 'egg' | 'nonveg'
  jain_friendly: boolean
  spice_level: number
  allergens: string[] | null
  allergens_complete: boolean
  prep_minutes: number
  is_published: boolean
  is_available: boolean
  restaurant: {
    id: string
    name: string
    city: string
    cuisine: string
    rating: number | null
    is_open: boolean
    is_published: boolean
  } | Array<{
    id: string
    name: string
    city: string
    cuisine: string
    rating: number | null
    is_open: boolean
    is_published: boolean
  }>
}

export async function loadCompassProfile(context: AuthenticatedUserContext): Promise<CompassProfile | null> {
  const { data, error } = await context.supabase
    .from('profiles')
    .select('city, dietary_preference, allergens, budget_inr, preferred_spice_level')
    .eq('id', context.user.id)
    .maybeSingle()
  if (error) {
    console.error('[compass] profile lookup failed', { code: error.code ?? 'unknown' })
    throw failure('SERVICE_UNAVAILABLE')
  }
  const row = data as ProfileRow | null
  if (!row) return null
  return {
    city: row.city,
    dietary_preference: row.dietary_preference,
    allergens: Array.isArray(row.allergens) ? row.allergens : [],
    budget_inr: typeof row.budget_inr === 'number' ? row.budget_inr : null,
    preferred_spice_level: typeof row.preferred_spice_level === 'number' ? row.preferred_spice_level : null,
  }
}

export async function getCompassPayload(context: AuthenticatedUserContext, now: Date = new Date()): Promise<CompassPayload> {
  const profile = await loadCompassProfile(context)
  const memory = await loadTasteMemory(context)
  const time = timeContextForCity(profile?.city ?? null, now)
  const base = {
    ok: true as const,
    generatedAt: now.toISOString(),
    formula: COMPASS_FORMULA_DOC,
    time,
    tasteMemory: {
      enabled: memory.enabled,
      orderCount: memory.summary?.orderCount ?? 0,
      summary: memory.summary,
      favorites: memory.favoriteDishNames,
    },
  }

  if (!profile) {
    return { ...base, ready: false, reason: 'Set your food profile before using Craving Compass.', collections: [], favourites: [], eligibleCount: 0 }
  }
  if (!profile.city) {
    return { ...base, ready: false, reason: 'Add your city to your food profile so only restaurants that deliver to you are ranked.', collections: [], favourites: [], eligibleCount: 0 }
  }
  if (!profile.dietary_preference) {
    return { ...base, ready: false, reason: 'Save your dietary preference so safety filtering runs before ranking.', collections: [], favourites: [], eligibleCount: 0 }
  }

  const { data, error } = await context.supabase
    .from('dishes')
    .select('id, name, price_inr, veg_type, jain_friendly, spice_level, allergens, allergens_complete, prep_minutes, is_published, is_available, restaurant:restaurants!inner(id, name, city, cuisine, rating, is_open, is_published)')
    .eq('is_published', true)
    .eq('is_available', true)
    .eq('restaurants.city', profile.city)
    .eq('restaurants.is_published', true)
    .eq('restaurants.is_open', true)
    .order('name', { ascending: true })
    .limit(600)
  if (error) {
    console.error('[compass] dish lookup failed', { code: error.code ?? 'unknown' })
    throw failure('SERVICE_UNAVAILABLE')
  }

  const dishes: CompassDish[] = []
  for (const row of (data ?? []) as unknown as DishJoinRow[]) {
    const restaurant = Array.isArray(row.restaurant) ? row.restaurant[0] : row.restaurant
    if (!restaurant) continue
    dishes.push({
      id: row.id,
      name: row.name,
      restaurant_id: restaurant.id,
      restaurant_name: restaurant.name,
      restaurant_city: restaurant.city,
      restaurant_cuisine: restaurant.cuisine,
      restaurant_rating: restaurant.rating,
      price_inr: row.price_inr,
      veg_type: row.veg_type,
      jain_friendly: row.jain_friendly,
      spice_level: row.spice_level,
      prep_minutes: row.prep_minutes,
      allergens: row.allergens,
      allergens_complete: row.allergens_complete,
      is_published: row.is_published,
      is_available: row.is_available,
      restaurant_is_open: restaurant.is_open,
      restaurant_is_published: restaurant.is_published,
    })
  }

  const compassContext: CompassContext = {
    profile,
    memory: memory.enabled ? memory.summary : null,
    favorites: memory.favoriteDishIds,
    time,
  }
  const collections = buildCompassCollections(dishes, compassContext)
  const ranked = rankCompassDishes(dishes, compassContext)
  const favourites = ranked.filter((dish) => dish.favourite)

  return {
    ...base,
    ready: true,
    collections,
    favourites,
    eligibleCount: ranked.length,
  }
}
