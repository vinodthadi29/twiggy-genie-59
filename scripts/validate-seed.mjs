import { createClient } from '@supabase/supabase-js'
import { loadDataset, sourceDiscrepancies } from './dataset.mjs'

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !serviceKey) {
  throw new Error('Set SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY before database validation.')
}

const { restaurants: sourceRestaurants, dishes: sourceDishes, source } = await loadDataset()
const supabase = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } })

async function fetchAll(table, columns) {
  const rows = []
  const pageSize = 1000
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase.from(table).select(columns).range(offset, offset + pageSize - 1)
    if (error) throw new Error(`Could not read ${table} for validation: ${error.message}`)
    rows.push(...(data ?? []))
    if (!data || data.length < pageSize) return rows
  }
}

const [restaurantRows, dishRows] = await Promise.all([
  fetchAll('restaurants', 'id,source_id,name,city,cuisine,description,latitude,longitude,rating,open_hours,is_open,price_band'),
  fetchAll('dishes', 'id,source_id,restaurant_id,name,veg_type,jain_friendly,spice_level,allergens,price_inr,price_paise,prep_minutes,rating'),
])
const restaurantSourceIds = new Set(restaurantRows.map((row) => row.source_id))
const restaurantUuids = new Set(restaurantRows.map((row) => row.id))
const duplicates = (rows) => {
  const counts = new Map()
  for (const row of rows) if (row.source_id) counts.set(row.source_id, (counts.get(row.source_id) ?? 0) + 1)
  return [...counts].filter(([, count]) => count > 1).map(([id, count]) => ({ id, count }))
}
const missing = (rows, fields) => Object.fromEntries(fields.map((field) => [field, rows.filter((row) => row[field] === null || row[field] === undefined).length]))
const cityDistribution = Object.fromEntries([...new Set(restaurantRows.map((row) => row.city))].sort().map((city) => [city, restaurantRows.filter((row) => row.city === city).length]))
const missingSourceRestaurants = sourceRestaurants.filter((row) => !restaurantSourceIds.has(row.id)).map((row) => row.id)
const missingSourceDishes = new Set(dishRows.map((row) => row.source_id))
const missingDishes = sourceDishes.filter((row) => !missingSourceDishes.has(row.id)).map((row) => row.id)
const extraRestaurants = restaurantRows.filter((row) => row.source_id && !sourceRestaurants.some((sourceRow) => sourceRow.id === row.source_id)).map((row) => row.source_id)
const extraDishes = dishRows.filter((row) => row.source_id && !sourceDishes.some((sourceRow) => sourceRow.id === row.source_id)).map((row) => row.source_id)
const orphanReferences = dishRows.filter((row) => !restaurantUuids.has(row.restaurant_id)).map((row) => ({ dish: row.source_id, restaurant_uuid: row.restaurant_id }))
const report = {
  expectedFromDatasetReadme: source.expected,
  source: {
    actualCounts: source.actual,
    cityDistribution: source.cityDistribution,
    duplicateIdentifiers: source.duplicateIdentifiers,
    orphanDishRestaurantIds: source.orphanDishRestaurantIds,
    missingFields: source.missingFields,
    csvParity: source.csvParity,
  },
  database: {
    restaurantCount: restaurantRows.length,
    dishCount: dishRows.length,
    cityDistribution,
    missingFields: {
      restaurants: missing(restaurantRows, ['source_id','name','city','cuisine','description','latitude','longitude','open_hours','is_open','price_band']),
      dishes: missing(dishRows, ['source_id','restaurant_id','name','veg_type','jain_friendly','spice_level','allergens','price_inr','price_paise','prep_minutes','rating']),
    },
    duplicateIdentifiers: { restaurants: duplicates(restaurantRows), dishes: duplicates(dishRows) },
    orphanRestaurantReferences: orphanReferences,
    missingSourceIds: { restaurants: missingSourceRestaurants, dishes: missingDishes },
    extraSourceIds: { restaurants: extraRestaurants, dishes: extraDishes },
  },
  discrepancies: sourceDiscrepancies(source),
}
console.log(JSON.stringify(report, null, 2))
const hasImportProblems = missingSourceRestaurants.length || missingDishes.length || extraRestaurants.length || extraDishes.length || orphanReferences.length || duplicates(restaurantRows).length || duplicates(dishRows).length
if (hasImportProblems) process.exitCode = 1
