import { createClient } from '@supabase/supabase-js'
import { loadDataset, sourceDiscrepancies } from './dataset.mjs'

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !serviceKey) {
  throw new Error('Set SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY before seeding.')
}

const { restaurants, dishes, source } = await loadDataset()
console.log(JSON.stringify({ sourceDataset: source }, null, 2))
const discrepancies = sourceDiscrepancies(source)
if (discrepancies.length) {
  console.error('Source data discrepancies:')
  for (const discrepancy of discrepancies) console.error(`- ${discrepancy}`)
  if (source.duplicateIdentifiers.restaurants.length || source.duplicateIdentifiers.dishes.length || source.orphanDishRestaurantIds.length || source.csvParity.restaurants.differing.length || source.csvParity.dishes.differing.length) {
    throw new Error('Seed stopped because source IDs, references, or CSV/JSON parity are inconsistent.')
  }
}

const supabase = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } })
async function upsertInBatches(table, rows, batchSize = 500) {
  for (let start = 0; start < rows.length; start += batchSize) {
    const { error } = await supabase.from(table).upsert(rows.slice(start, start + batchSize), { onConflict: 'source_id' })
    if (error) throw new Error(`Could not seed ${table} batch starting at ${start}: ${error.message}`)
    console.log(`Upserted ${table}: ${Math.min(start + batchSize, rows.length)}/${rows.length}`)
  }
}

const restaurantRows = restaurants.map((restaurant) => ({
  source_id: restaurant.id,
  name: restaurant.name,
  city: restaurant.city,
  cuisine: restaurant.cuisine,
  description: restaurant.description,
  latitude: restaurant.lat,
  longitude: restaurant.lng,
  rating: restaurant.rating,
  open_hours: restaurant.open_hours,
  is_open: restaurant.is_open,
  price_band: restaurant.price_band,
  is_published: true,
}))
await upsertInBatches('restaurants', restaurantRows, 100)

const { data: restaurantRowsBySource, error: restaurantLookupError } = await supabase
  .from('restaurants')
  .select('id, source_id')
  .in('source_id', restaurants.map((restaurant) => restaurant.id))
if (restaurantLookupError) throw new Error(`Could not map source restaurant IDs: ${restaurantLookupError.message}`)
const restaurantIdBySource = new Map((restaurantRowsBySource ?? []).map((row) => [row.source_id, row.id]))
const missingRestaurantMappings = restaurants.filter((restaurant) => !restaurantIdBySource.has(restaurant.id)).map((restaurant) => restaurant.id)
if (missingRestaurantMappings.length) throw new Error(`Restaurants missing after upsert: ${missingRestaurantMappings.join(', ')}`)

const dishRows = dishes.map((dish) => ({
  source_id: dish.id,
  restaurant_id: restaurantIdBySource.get(dish.restaurant_id),
  name: dish.name,
  veg_type: dish.veg_type,
  jain_friendly: dish.jain_friendly,
  spice_level: dish.spice_level,
  allergens: dish.allergens.map((allergen) => allergen.toLowerCase()),
  allergens_complete: true,
  price_inr: dish.price,
  prep_minutes: dish.prep_minutes,
  rating: dish.rating,
  is_available: true,
  is_published: true,
}))
await upsertInBatches('dishes', dishRows)

console.log(JSON.stringify({ seeded: { restaurants: restaurantRows.length, dishes: dishRows.length }, idsPreservedAsSourceId: true }, null, 2))
