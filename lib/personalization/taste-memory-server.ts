import type { AuthenticatedUserContext } from '@/lib/auth/user-context'
import { failure, isUuid, rpcFailure } from '@/lib/commerce/shared'
import { computeTasteMemory, type TasteMemoryOrder, type TasteMemorySummary } from './taste-memory'

export type TasteMemorySettings = {
  enabled: boolean
  clearedBefore: string | null
}

export type TasteMemoryView = TasteMemorySettings & {
  summary: TasteMemorySummary | null
  favoriteDishIds: string[]
  favoriteDishNames: string[]
}

type SettingsRow = { enabled: boolean | null; cleared_before: string | null }
type OrderRow = {
  id: string
  created_at: string
  total_inr: number
  restaurant_id: string
  restaurant: { name: string | null; cuisine: string | null } | { name: string | null; cuisine: string | null }[] | null
  order_items: Array<{ dish_id: string | null; dish_name: string; quantity: number }> | null
}

async function loadSettings(context: AuthenticatedUserContext): Promise<TasteMemorySettings> {
  const { data, error } = await context.supabase
    .from('taste_memory_settings')
    .select('enabled, cleared_before')
    .eq('user_id', context.user.id)
    .maybeSingle()
  if (error) {
    console.error('[taste-memory] settings lookup failed', { code: error.code ?? 'unknown' })
    throw failure('SERVICE_UNAVAILABLE')
  }
  const row = data as SettingsRow | null
  return { enabled: row?.enabled !== false, clearedBefore: row?.cleared_before ?? null }
}

async function upsertSettings(context: AuthenticatedUserContext, patch: Partial<TasteMemorySettings>) {
  const current = await loadSettings(context)
  const next: TasteMemorySettings = {
    enabled: patch.enabled ?? current.enabled,
    clearedBefore: patch.clearedBefore !== undefined ? patch.clearedBefore : current.clearedBefore,
  }
  const { error } = await context.supabase
    .from('taste_memory_settings')
    .upsert(
      {
        user_id: context.user.id,
        enabled: next.enabled,
        cleared_before: next.clearedBefore,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' },
    )
  if (error) {
    console.error('[taste-memory] settings write failed', { code: error.code ?? 'unknown' })
    throw failure('SERVICE_UNAVAILABLE')
  }
  return next
}

export async function listFavoriteDishIds(context: AuthenticatedUserContext): Promise<string[]> {
  const { data, error } = await context.supabase
    .from('favorites')
    .select('dish_id')
    .eq('user_id', context.user.id)
    .order('created_at', { ascending: false })
    .limit(200)
  if (error) {
    console.error('[taste-memory] favorites lookup failed', { code: error.code ?? 'unknown' })
    throw failure('SERVICE_UNAVAILABLE')
  }
  return ((data ?? []) as Array<{ dish_id: string }>).map((row) => row.dish_id)
}

async function resolveFavoriteDishNames(context: AuthenticatedUserContext, ids: string[]): Promise<string[]> {
  if (!ids.length) return []
  const { data, error } = await context.supabase
    .from('dishes')
    .select('id, name')
    .in('id', ids.slice(0, 100))
  if (error) return []
  const nameById = new Map(((data ?? []) as Array<{ id: string; name: string }>).map((row) => [row.id, row.name]))
  return ids.map((id) => nameById.get(id)).filter((name): name is string => Boolean(name))
}

/**
 * Loads the person's Taste Memory view. Disabled memory returns `summary: null`
 * and never touches the order aggregation query.
 */
export async function loadTasteMemory(context: AuthenticatedUserContext): Promise<TasteMemoryView> {
  const settings = await loadSettings(context)
  const favoriteDishIds = await listFavoriteDishIds(context)
  const favoriteDishNames = await resolveFavoriteDishNames(context, favoriteDishIds)
  if (!settings.enabled) {
    return { ...settings, summary: null, favoriteDishIds, favoriteDishNames }
  }

  let request = context.supabase
    .from('orders')
    .select('id, created_at, total_inr, restaurant_id, restaurant:restaurants(name, cuisine), order_items(dish_id, dish_name, quantity)')
    .eq('user_id', context.user.id)
    .eq('status', 'DELIVERED')
    .order('created_at', { ascending: false })
    .limit(200)
  if (settings.clearedBefore) request = request.gt('created_at', settings.clearedBefore)
  const { data, error } = await request
  if (error) {
    console.error('[taste-memory] completed order lookup failed', { code: error.code ?? 'unknown' })
    throw failure('SERVICE_UNAVAILABLE')
  }
  const rows = (data ?? []) as unknown as OrderRow[]

  const dishIds = [...new Set(rows.flatMap((row) => (row.order_items ?? []).map((item) => item.dish_id).filter((id): id is string => Boolean(id))))]
  const spiceByDish = new Map<string, number>()
  if (dishIds.length) {
    const { data: dishRows } = await context.supabase
      .from('dishes')
      .select('id, spice_level')
      .in('id', dishIds.slice(0, 400))
    for (const dish of (dishRows ?? []) as Array<{ id: string; spice_level: number }>) {
      spiceByDish.set(dish.id, dish.spice_level)
    }
  }

  const orders: TasteMemoryOrder[] = rows.map((row) => {
    const restaurant = Array.isArray(row.restaurant) ? row.restaurant[0] : row.restaurant
    return {
      id: row.id,
      created_at: row.created_at,
      total_inr: row.total_inr,
      restaurant_id: row.restaurant_id,
      restaurant_name: restaurant?.name ?? 'Restaurant',
      cuisine: restaurant?.cuisine ?? null,
      items: (row.order_items ?? []).map((item) => ({
        dish_id: item.dish_id,
        dish_name: item.dish_name,
        quantity: item.quantity,
        spice_level: item.dish_id ? spiceByDish.get(item.dish_id) ?? null : null,
      })),
    }
  })

  return {
    ...settings,
    summary: computeTasteMemory(orders),
    favoriteDishIds,
    favoriteDishNames,
  }
}

export async function setTasteMemoryEnabled(context: AuthenticatedUserContext, enabled: boolean): Promise<TasteMemoryView> {
  await upsertSettings(context, { enabled })
  return loadTasteMemory(context)
}

export async function clearTasteMemory(context: AuthenticatedUserContext): Promise<TasteMemoryView> {
  await upsertSettings(context, { clearedBefore: new Date().toISOString() })
  return loadTasteMemory(context)
}

export async function setFavorite(context: AuthenticatedUserContext, input: { dishId: string; favorite?: boolean }) {
  if (!isUuid(input.dishId)) throw failure('DISH_UNAVAILABLE')
  const existing = await listFavoriteDishIds(context)
  const isFavorite = existing.includes(input.dishId)
  const shouldFavorite = input.favorite ?? !isFavorite

  if (shouldFavorite) {
    if (!isFavorite) {
      const { data: dish, error: dishError } = await context.supabase
        .from('dishes')
        .select('id, is_published, is_available')
        .eq('id', input.dishId)
        .maybeSingle()
      if (dishError) throw rpcFailure('favorites.dish_lookup', dishError)
      const row = dish as { id: string; is_published: boolean; is_available: boolean } | null
      if (!row || !row.is_published || !row.is_available) throw failure('DISH_UNAVAILABLE')
      const { error } = await context.supabase
        .from('favorites')
        .insert({ user_id: context.user.id, dish_id: input.dishId })
      if (error && error.code !== '23505') {
        console.error('[taste-memory] favorite insert failed', { code: error.code ?? 'unknown' })
        throw failure('SERVICE_UNAVAILABLE')
      }
    }
  } else if (isFavorite) {
    const { error } = await context.supabase
      .from('favorites')
      .delete()
      .eq('user_id', context.user.id)
      .eq('dish_id', input.dishId)
    if (error) {
      console.error('[taste-memory] favorite delete failed', { code: error.code ?? 'unknown' })
      throw failure('SERVICE_UNAVAILABLE')
    }
  }

  const favoriteDishIds = await listFavoriteDishIds(context)
  return { ok: true as const, favorite: favoriteDishIds.includes(input.dishId), favoriteDishIds }
}
