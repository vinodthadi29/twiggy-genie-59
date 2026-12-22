import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../data/seed')
export const expected = { restaurants: 120, dishes: 3000, cities: 6 }

const readJson = async (name) => JSON.parse(await readFile(resolve(root, name), 'utf8'))

function parseCsv(input) {
  const rows = []
  let row = []
  let field = ''
  let quoted = false
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i]
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') {
        field += '"'
        i += 1
      } else if (char === '"') {
        quoted = false
      } else {
        field += char
      }
    } else if (char === '"') {
      quoted = true
    } else if (char === ',') {
      row.push(field)
      field = ''
    } else if (char === '\n') {
      row.push(field.replace(/\r$/, ''))
      if (row.some((value) => value.length > 0)) rows.push(row)
      row = []
      field = ''
    } else {
      field += char
    }
  }
  if (field.length || row.length) {
    row.push(field.replace(/\r$/, ''))
    rows.push(row)
  }
  const [header, ...body] = rows
  if (!header) return []
  return body.map((values) => Object.fromEntries(header.map((key, index) => [key, values[index] ?? ''])))
}

const csvRows = async (name) => parseCsv(await readFile(resolve(root, name), 'utf8'))
const bool = (value) => value.toLowerCase() === 'true'
const number = (value) => Number(value)

function normalizeRestaurantCsv(row) {
  return {
    ...row,
    lat: number(row.lat),
    lng: number(row.lng),
    rating: number(row.rating),
    is_open: bool(row.is_open),
    price_band: number(row.price_band),
  }
}

function normalizeDishCsv(row) {
  return {
    ...row,
    jain_friendly: bool(row.jain_friendly),
    spice_level: number(row.spice_level),
    allergens: row.allergens ? row.allergens.split(';') : [],
    price: number(row.price),
    prep_minutes: number(row.prep_minutes),
    rating: number(row.rating),
  }
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]))
  }
  return value
}

function compareRows(jsonRows, csvRowsData, normalize) {
  const jsonById = new Map(jsonRows.map((row) => [row.id, canonical(row)]))
  const csvById = new Map(csvRowsData.map((row) => [row.id, canonical(normalize(row))]))
  const missingInCsv = [...jsonById.keys()].filter((id) => !csvById.has(id))
  const missingInJson = [...csvById.keys()].filter((id) => !jsonById.has(id))
  const differing = [...jsonById.keys()].filter((id) => csvById.has(id) && JSON.stringify(jsonById.get(id)) !== JSON.stringify(csvById.get(id)))
  return { jsonRows: jsonRows.length, csvRows: csvRowsData.length, missingInCsv, missingInJson, differing }
}

const countDuplicates = (rows, key) => {
  const counts = new Map()
  for (const row of rows) counts.set(row[key], (counts.get(row[key]) ?? 0) + 1)
  return [...counts].filter(([, count]) => count > 1).map(([id, count]) => ({ id, count }))
}
const missingFields = (rows, keys) => Object.fromEntries(keys.map((key) => [key, rows.filter((row) => row[key] === null || row[key] === undefined || row[key] === '').length]))

export async function loadDataset() {
  const [restaurants, dishes, intents, restaurantCsv, dishCsv] = await Promise.all([
    readJson('restaurants.json'),
    readJson('dishes.json'),
    readJson('intents.json'),
    csvRows('restaurants.csv'),
    csvRows('dishes.csv'),
  ])
  const restaurantFields = Object.keys(restaurants[0] ?? {})
  const dishFields = Object.keys(dishes[0] ?? {})
  const restaurantIds = new Set(restaurants.map((row) => row.id))
  const cities = Object.fromEntries([...new Set(restaurants.map((row) => row.city))].sort().map((city) => [city, restaurants.filter((row) => row.city === city).length]))
  const source = {
    actual: { restaurants: restaurants.length, dishes: dishes.length, intents: intents.length, cities: Object.keys(cities).length },
    expected,
    cityDistribution: cities,
    restaurantFields,
    dishFields,
    dietaryValues: [...new Set(dishes.map((row) => row.veg_type))].sort(),
    allergens: [...new Set(dishes.flatMap((row) => row.allergens ?? []))].sort(),
    spiceRange: dishes.length ? [Math.min(...dishes.map((row) => row.spice_level)), Math.max(...dishes.map((row) => row.spice_level))] : [],
    openingHours: [...new Set(restaurants.map((row) => row.open_hours))].sort(),
    missingFields: {
      restaurants: missingFields(restaurants, restaurantFields),
      dishes: missingFields(dishes, dishFields),
    },
    duplicateIdentifiers: {
      restaurants: countDuplicates(restaurants, 'id'),
      dishes: countDuplicates(dishes, 'id'),
    },
    orphanDishRestaurantIds: dishes.filter((row) => !restaurantIds.has(row.restaurant_id)).map((row) => ({ dish: row.id, restaurant: row.restaurant_id })),
    csvParity: {
      restaurants: compareRows(restaurants, restaurantCsv, normalizeRestaurantCsv),
      dishes: compareRows(dishes, dishCsv, normalizeDishCsv),
    },
  }
  return { restaurants, dishes, intents, source }
}

export function sourceDiscrepancies(source) {
  const discrepancies = []
  if (source.actual.restaurants !== expected.restaurants) discrepancies.push(`README expects ${expected.restaurants} restaurants; JSON contains ${source.actual.restaurants}.`)
  if (source.actual.dishes !== expected.dishes) discrepancies.push(`README expects ${expected.dishes} dishes; JSON contains ${source.actual.dishes}.`)
  if (source.actual.cities !== expected.cities) discrepancies.push(`README expects ${expected.cities} cities; JSON contains ${source.actual.cities}.`)
  if (source.actual.intents !== 40) discrepancies.push(`README expects 40 sample intents; JSON contains ${source.actual.intents}.`)
  for (const kind of ['restaurants', 'dishes']) {
    const parity = source.csvParity[kind]
    if (parity.jsonRows !== parity.csvRows || parity.missingInCsv.length || parity.missingInJson.length || parity.differing.length) {
      discrepancies.push(`${kind} CSV does not match its JSON source (row counts ${parity.csvRows}/${parity.jsonRows}; missing/different rows: ${parity.missingInCsv.length}/${parity.missingInJson.length}/${parity.differing.length}).`)
    }
  }
  if (source.duplicateIdentifiers.restaurants.length || source.duplicateIdentifiers.dishes.length) discrepancies.push('Source data contains duplicate restaurant or dish identifiers.')
  if (source.orphanDishRestaurantIds.length) discrepancies.push(`Source data contains ${source.orphanDishRestaurantIds.length} dishes referencing unknown restaurants.`)
  return discrepancies
}
