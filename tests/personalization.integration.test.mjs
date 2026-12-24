import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, test } from 'node:test'
import { createClient } from '@supabase/supabase-js'

const baseUrl = process.env.BASE_URL ?? 'http://localhost:3000'
const supabaseUrl = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
const service = supabaseUrl && serviceKey ? createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } }) : null

const createdUserIds = []

async function createSessionUser({ diet = 'veg', allergens = ['peanut'], budget = 300 } = {}) {
  assert.ok(service && supabaseUrl && anonKey, 'SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and the anon key are required')
  const email = `compass-${randomUUID()}@evaluation.invalid`
  const password = `Pw-${randomUUID()}`
  const { data: created, error } = await service.auth.admin.createUser({ email, password, email_confirm: true })
  assert.equal(error, null, error?.message)
  const userId = created.user.id
  createdUserIds.push(userId)
  const { error: profileError } = await service.from('profiles').upsert(
    { id: userId, dietary_preference: diet, allergens, city: 'Bengaluru', budget_inr: budget, address: '42 Test Residency, Bengaluru', display_name: 'Compass test' },
    { onConflict: 'id' },
  )
  assert.equal(profileError, null, profileError?.message)
  const anon = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data: signed, error: signError } = await anon.auth.signInWithPassword({ email, password })
  assert.equal(signError, null, signError?.message)
  return { userId, token: signed.session.access_token }
}

function api(token, path, init = {}) {
  return fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  })
}

after(async () => {
  if (!service) return
  for (const id of createdUserIds) {
    await service.auth.admin.deleteUser(id).catch(() => {})
  }
})

test('personalization APIs require authentication and same-origin mutations', { skip: !service }, async () => {
  const compass = await api(null, '/api/discover/compass')
  assert.equal(compass.status, 401)
  const memory = await api(null, '/api/taste-memory')
  assert.equal(memory.status, 401)
  const favorites = await api(null, '/api/favorites')
  assert.equal(favorites.status, 401)

  const user = await createSessionUser()
  const crossOrigin = await api(user.token, '/api/favorites', {
    method: 'POST',
    headers: { origin: 'https://evil.example' },
    body: JSON.stringify({ dishId: randomUUID() }),
  })
  assert.equal(crossOrigin.status, 403)
  const crossOriginPatch = await api(user.token, '/api/taste-memory', {
    method: 'PATCH',
    headers: { origin: 'https://evil.example' },
    body: JSON.stringify({ enabled: false }),
  })
  assert.equal(crossOriginPatch.status, 403)
})

test('Craving Compass returns tenable collections and never violates hard safety constraints', { skip: !service, timeout: 60_000 }, async () => {
  const user = await createSessionUser({ diet: 'veg', allergens: ['peanut'], budget: 300 })
  const response = await api(user.token, '/api/discover/compass')
  const payload = await response.json()
  assert.equal(response.status, 200, JSON.stringify(payload))
  assert.equal(payload.ok, true)
  assert.equal(payload.ready, true, payload.reason)
  assert.equal(payload.time.timezone, 'Asia/Kolkata')
  assert.match(payload.formula, /cuisine_share/)
  assert.ok(payload.eligibleCount > 0)
  assert.equal(payload.tasteMemory.enabled, true)
  assert.equal(payload.tasteMemory.orderCount, 0)

  const collectionIds = payload.collections.map((collection) => collection.id)
  for (const expected of ['quick-bites', 'budget-picks', 'spicy-cravings', 'your-usuals', 'top-rated']) {
    assert.ok(collectionIds.includes(expected), `missing collection ${expected}`)
  }
  assert.deepEqual(payload.collections.find((collection) => collection.id === 'your-usuals').dishes, [])

  const allDishes = payload.collections.flatMap((collection) => collection.dishes)
  assert.ok(allDishes.length > 0)
  for (const dish of allDishes) {
    assert.ok(dish.price_inr <= 300, `dish ${dish.name} exceeds the saved budget`)
    assert.equal(dish.veg_type, 'veg')
    assert.ok(dish.explanations.includes('Matches your vegetarian preference'))
    assert.ok(dish.explanations.includes('Within your ₹300 budget'))
    assert.ok(dish.explanations.includes('No conflict with your saved allergens'))
    assert.ok(dish.explanations.some((line) => line.startsWith('Estimated delivery in ')))
    assert.ok(typeof dish.score === 'number' && dish.score > 0 && dish.score <= 100)
    const factorSum = Object.values(dish.factors).reduce((sum, value) => sum + value, 0)
    assert.ok(Math.abs(dish.score - factorSum) < 0.11)
    assert.ok(!dish.explanations.some((line) => /weather/i.test(line)))
  }
  assert.ok(payload.collections.find((collection) => collection.id === 'spicy-cravings').dishes.every((dish) => dish.spice_level >= 3))
  assert.ok(payload.collections.find((collection) => collection.id === 'budget-picks').dishes.every((dish) => dish.price_inr <= 300))

  // Cross-check every returned dish against the catalogue for diet, allergen and city safety.
  const ids = [...new Set(allDishes.map((dish) => dish.id))]
  const { data: rows } = await service
    .from('dishes')
    .select('id, veg_type, allergens, allergens_complete, restaurant:restaurants(city, is_open, is_published)')
    .in('id', ids)
  assert.equal(rows.length, ids.length)
  for (const row of rows) {
    assert.equal(row.veg_type, 'veg')
    assert.equal(row.allergens_complete, true)
    assert.ok(!row.allergens.map((item) => item.toLowerCase()).includes('peanut'), `peanut dish leaked: ${row.id}`)
    const restaurant = Array.isArray(row.restaurant) ? row.restaurant[0] : row.restaurant
    assert.equal(restaurant.city, 'Bengaluru')
    assert.equal(restaurant.is_open, true)
    assert.equal(restaurant.is_published, true)
  }
})

test('favourites persist in the database and appear in Craving Compass', { skip: !service, timeout: 60_000 }, async () => {
  const user = await createSessionUser()
  const first = await (await api(user.token, '/api/discover/compass')).json()
  const dish = first.collections[0].dishes[0]
  assert.ok(dish && dish.favourite === false)

  const add = await api(user.token, '/api/favorites', { method: 'POST', body: JSON.stringify({ dishId: dish.id }) })
  const added = await add.json()
  assert.equal(add.status, 200, JSON.stringify(added))
  assert.equal(added.favorite, true)
  assert.ok(added.favoriteDishIds.includes(dish.id))

  const { data: stored } = await service.from('favorites').select('dish_id').eq('user_id', user.userId).eq('dish_id', dish.id)
  assert.equal(stored.length, 1)

  const favourites = await (await api(user.token, '/api/favorites')).json()
  assert.ok(favourites.favoriteDishIds.includes(dish.id))

  const second = await (await api(user.token, '/api/discover/compass')).json()
  assert.ok(second.favourites.some((item) => item.id === dish.id))
  const inCollection = second.collections.flatMap((collection) => collection.dishes).find((item) => item.id === dish.id)
  assert.ok(inCollection.favourite === true)
  assert.ok(inCollection.explanations.includes('In your favourites'))

  const remove = await api(user.token, '/api/favorites', { method: 'POST', body: JSON.stringify({ dishId: dish.id, favorite: false }) })
  const removed = await remove.json()
  assert.equal(removed.favorite, false)
  const { data: storedAfter } = await service.from('favorites').select('dish_id').eq('user_id', user.userId).eq('dish_id', dish.id)
  assert.equal(storedAfter.length, 0)

  const bogus = await api(user.token, '/api/favorites', { method: 'POST', body: JSON.stringify({ dishId: 'not-a-dish' }) })
  assert.equal(bogus.status, 422)

  // A second user's favourites stay separate.
  const other = await createSessionUser()
  const otherFavourites = await (await api(other.token, '/api/favorites')).json()
  assert.deepEqual(otherFavourites.favoriteDishIds, [])
})

test('Taste Memory can be inspected, disabled and cleared', { skip: !service, timeout: 60_000 }, async () => {
  const user = await createSessionUser()
  const initial = await (await api(user.token, '/api/taste-memory')).json()
  assert.equal(initial.ok, true)
  assert.equal(initial.enabled, true)
  assert.equal(initial.summary.orderCount, 0)
  assert.equal(initial.clearedBefore, null)

  const disabled = await api(user.token, '/api/taste-memory', { method: 'PATCH', body: JSON.stringify({ enabled: false }) })
  const disabledBody = await disabled.json()
  assert.equal(disabled.status, 200, JSON.stringify(disabledBody))
  assert.equal(disabledBody.enabled, false)
  assert.equal(disabledBody.summary, null)

  const compassWithMemoryOff = await (await api(user.token, '/api/discover/compass')).json()
  assert.equal(compassWithMemoryOff.tasteMemory.enabled, false)
  assert.equal(compassWithMemoryOff.tasteMemory.summary, null)

  const enabled = await api(user.token, '/api/taste-memory', { method: 'PATCH', body: JSON.stringify({ enabled: true }) })
  assert.equal((await enabled.json()).enabled, true)

  const cleared = await api(user.token, '/api/taste-memory', { method: 'DELETE' })
  const clearedBody = await cleared.json()
  assert.equal(cleared.status, 200, JSON.stringify(clearedBody))
  assert.equal(clearedBody.cleared, true)
  assert.ok(clearedBody.clearedBefore)

  const invalid = await api(user.token, '/api/taste-memory', { method: 'PATCH', body: JSON.stringify({ enabled: 'yes' }) })
  assert.equal(invalid.status, 400)
})
