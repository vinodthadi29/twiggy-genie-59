import assert from 'node:assert/strict'
import test from 'node:test'
import { computeTasteMemory, describeTasteMemory, emptyTasteMemory } from '../lib/personalization/taste-memory.ts'
import {
  COMPASS_WEIGHTS,
  buildCompassCollections,
  evaluateCompassDish,
  isCompassEligible,
  rankCompassDishes,
  timeContextForCity,
} from '../lib/personalization/craving-compass.ts'
import { emptyConstraints, mergeConstraintsFromText } from '../lib/genie/state-machine.ts'

const order = (overrides = {}) => ({
  id: 'o1',
  created_at: '2026-12-01T10:00:00.000Z',
  total_inr: 300,
  restaurant_id: 'r1',
  restaurant_name: 'Dosa Depot',
  cuisine: 'South Indian',
  items: [
    { dish_id: 'd1', dish_name: 'Masala Dosa', quantity: 1, spice_level: 2 },
    { dish_id: 'd2', dish_name: 'Filter Coffee', quantity: 2, spice_level: 0 },
  ],
  ...overrides,
})

test('taste memory aggregates only food facts from completed orders', () => {
  const summary = computeTasteMemory([
    order(),
    order({
      id: 'o2',
      created_at: '2026-12-05T10:00:00.000Z',
      total_inr: 500,
      items: [{ dish_id: 'd1', dish_name: 'Masala Dosa', quantity: 2, spice_level: 2 }],
    }),
    order({
      id: 'o3',
      created_at: '2026-12-06T10:00:00.000Z',
      total_inr: 700,
      restaurant_id: 'r2',
      restaurant_name: 'Punjab Grill',
      cuisine: 'North Indian',
      items: [{ dish_id: 'd3', dish_name: 'Paneer Tikka', quantity: 1, spice_level: 4 }],
    }),
  ])
  assert.equal(summary.orderCount, 3)
  assert.equal(summary.topDishes[0].dish_id, 'd1')
  assert.equal(summary.topDishes[0].orders, 2)
  assert.equal(summary.topRestaurants[0].restaurant_id, 'r1')
  assert.equal(summary.topRestaurants[0].orders, 2)
  assert.equal(summary.cuisines[0].cuisine, 'South Indian')
  assert.equal(summary.cuisines[0].share, 0.667)
  // spice weighted by quantity: (2+0+0 + 2+2 + 4) / 6 = 1.67 → 1.5
  assert.equal(summary.preferredSpice, 1.5)
  assert.equal(summary.spiceLabel, 'mild')
  assert.equal(summary.typicalSpend.median_inr, 500)
  assert.equal(summary.typicalSpend.min_inr, 300)
  assert.equal(summary.typicalSpend.max_inr, 700)
  assert.equal(summary.lastOrderedAt, '2026-12-06T10:00:00.000Z')

  assert.deepEqual(computeTasteMemory([]), emptyTasteMemory())
  assert.ok(describeTasteMemory(summary, ['Masala Dosa']).some((line) => line.includes('Masala Dosa')))
  assert.ok(describeTasteMemory(null).some((line) => line.includes('no order history')))
})

const profile = (overrides = {}) => ({
  dietary_preference: 'veg',
  allergens: ['peanut'],
  budget_inr: 300,
  city: 'Bengaluru',
  preferred_spice_level: null,
  ...overrides,
})

const dish = (overrides = {}) => ({
  id: 'dish-1',
  name: 'Paneer Butter Masala',
  restaurant_id: 'rest-1',
  restaurant_name: 'Spice Route',
  restaurant_city: 'Bengaluru',
  restaurant_cuisine: 'North Indian',
  restaurant_rating: 4.6,
  price_inr: 240,
  veg_type: 'veg',
  jain_friendly: true,
  spice_level: 3,
  prep_minutes: 12,
  allergens: ['dairy'],
  allergens_complete: true,
  is_published: true,
  is_available: true,
  restaurant_is_open: true,
  restaurant_is_published: true,
  ...overrides,
})

const memory = computeTasteMemory([
  order({
    total_inr: 280,
    restaurant_id: 'rest-1',
    restaurant_name: 'Spice Route',
    cuisine: 'North Indian',
    items: [{ dish_id: 'dish-1', dish_name: 'Paneer Butter Masala', quantity: 2, spice_level: 3 }],
  }),
])

const context = (overrides = {}) => ({
  profile: profile(),
  memory,
  favorites: [],
  time: timeContextForCity('Bengaluru', new Date('2026-12-24T14:00:00.000Z')), // 19:30 IST → dinner
  ...overrides,
})

test('hard safety filters run before ranking and cannot be outweighed by a high score', () => {
  const ctx = context()
  // A previously ordered, perfectly rated dish that contains a saved allergen must be rejected.
  assert.equal(isCompassEligible(dish({ allergens: ['peanut', 'dairy'] }), ctx.profile), false)
  assert.equal(evaluateCompassDish(dish({ allergens: ['peanut', 'dairy'] }), ctx), null)
  // Incomplete allergen data fails closed.
  assert.equal(isCompassEligible(dish({ allergens_complete: false }), ctx.profile), false)
  // Diet, budget, city, availability and open state are all hard filters.
  assert.equal(isCompassEligible(dish({ veg_type: 'nonveg' }), ctx.profile), false)
  assert.equal(isCompassEligible(dish({ jain_friendly: false }), profile({ dietary_preference: 'jain' })), false)
  assert.equal(isCompassEligible(dish({ price_inr: 301 }), ctx.profile), false)
  assert.equal(isCompassEligible(dish({ restaurant_city: 'Mumbai' }), ctx.profile), false)
  assert.equal(isCompassEligible(dish({ is_available: false }), ctx.profile), false)
  assert.equal(isCompassEligible(dish({ restaurant_is_open: false }), ctx.profile), false)
  assert.equal(isCompassEligible(dish({ restaurant_is_published: false }), ctx.profile), false)

  // Personalized collections never contain an incompatible dish.
  const dishes = [
    dish({ id: 'bad-peanut', allergens: ['peanut'], restaurant_rating: 5 }),
    dish({ id: 'bad-nonveg', veg_type: 'nonveg', restaurant_rating: 5 }),
    dish({ id: 'good', spice_level: 3 }),
  ]
  const collections = buildCompassCollections(dishes, ctx)
  const ids = collections.flatMap((collection) => collection.dishes.map((item) => item.id))
  assert.ok(ids.includes('good'))
  assert.ok(!ids.includes('bad-peanut'))
  assert.ok(!ids.includes('bad-nonveg'))
})

test('craving compass ranking is deterministic, documented and fully explained from real data', () => {
  const ctx = context()
  const result = evaluateCompassDish(dish(), ctx)
  assert.ok(result)
  const factorSum = Object.values(result.factors).reduce((sum, value) => sum + value, 0)
  assert.equal(result.score, Math.round(factorSum * 10) / 10)
  assert.ok(result.score > 0 && result.score <= 100)
  const maxPossible = Object.values(COMPASS_WEIGHTS).reduce((sum, value) => sum + value, 0)
  assert.equal(maxPossible, 100)

  // Supported explanations only.
  assert.ok(result.explanations.includes('Matches your vegetarian preference'))
  assert.ok(result.explanations.includes('Within your ₹300 budget'))
  assert.ok(result.explanations.includes('Estimated delivery in 27 minutes'))
  assert.ok(result.explanations.includes('You have ordered this before'))
  assert.ok(result.factors.timeOfDay > 0)
  assert.ok(result.explanations.includes('No conflict with your saved allergens'))
  assert.ok(!result.explanations.some((line) => line.includes('favourites')))
  assert.ok(result.explanations.some((line) => line.includes('spice level'))) // memory spice 3 matches dish spice 3

  // No memory and no budget: no history or budget claims are invented.
  const bare = evaluateCompassDish(
    dish({ name: 'Veg Thali', price_inr: 260 }),
    context({ profile: profile({ budget_inr: null, allergens: [] }), memory: emptyTasteMemory(), time: timeContextForCity('Bengaluru', new Date('2026-12-24T08:30:00.000Z')) }),
  )
  assert.ok(bare)
  assert.ok(bare.explanations.includes('Suits your lunch right now'))
  assert.ok(!bare.explanations.some((line) => line.includes('budget')))
  assert.ok(!bare.explanations.some((line) => line.includes('ordered')))
  assert.ok(!bare.explanations.some((line) => line.includes('Similar to')))
  assert.ok(!bare.explanations.some((line) => line.includes('allergens')))
  assert.equal(bare.factors.previousPreference, 0)
  assert.equal(bare.factors.budgetFit, COMPASS_WEIGHTS.budgetFit / 2)

  // Same inputs, same order — ties resolve by ETA, rating, then id.
  const dishes = [
    dish({ id: 'b', prep_minutes: 20 }),
    dish({ id: 'a', prep_minutes: 20 }),
    dish({ id: 'fast', prep_minutes: 5, restaurant_rating: 4.2 }),
    dish({ id: 'slow', prep_minutes: 55 }),
  ]
  const first = rankCompassDishes(dishes, ctx).map((item) => item.id)
  const second = rankCompassDishes([...dishes].reverse(), ctx).map((item) => item.id)
  assert.deepEqual(first, second)
  assert.equal(first[0], 'fast')
})

test('craving compass collections cover the documented discovery sets and local time', () => {
  const time = timeContextForCity('Bengaluru', new Date('2026-12-24T02:00:00.000Z')) // 07:30 IST
  assert.equal(time.timezone, 'Asia/Kolkata')
  assert.equal(time.localTime, '07:30')
  assert.equal(time.mealPeriod, 'breakfast')
  assert.equal(time.mealLabel, 'breakfast')

  const dishes = [
    dish({ id: 'dosa', name: 'Masala Dosa', price_inr: 120, spice_level: 1, prep_minutes: 5, restaurant_cuisine: 'South Indian', restaurant_id: 'r-dosa', restaurant_name: 'Dosa Depot', restaurant_rating: 4.4 }),
    dish({ id: 'spicy', name: 'Chilli Paneer', price_inr: 280, spice_level: 4, prep_minutes: 25, restaurant_id: 'rest-1', restaurant_rating: 4.8 }),
    dish({ id: 'usual', name: 'Paneer Butter Masala', price_inr: 240, spice_level: 3, prep_minutes: 12 }),
    dish({ id: 'plain', name: 'Jeera Rice', price_inr: 180, spice_level: 0, prep_minutes: 40, restaurant_id: 'r-3', restaurant_name: 'Rice House', restaurant_cuisine: 'North Indian', restaurant_rating: 4.1 }),
  ]
  const collections = buildCompassCollections(dishes, context({ time, memory: computeTasteMemory([order({ restaurant_id: 'rest-1', restaurant_name: 'Spice Route', cuisine: 'North Indian', items: [{ dish_id: 'usual', dish_name: 'Paneer Butter Masala', quantity: 1, spice_level: 3 }] })]) }))
  const byId = new Map(collections.map((collection) => [collection.id, collection]))
  assert.ok(byId.has('for-now'))
  assert.ok(byId.has('quick-bites'))
  assert.ok(byId.has('budget-picks'))
  assert.ok(byId.has('spicy-cravings'))
  assert.ok(byId.has('your-usuals'))
  assert.ok(byId.has('top-rated'))

  assert.ok(byId.get('for-now').dishes.some((item) => item.id === 'dosa'))
  assert.equal(byId.get('quick-bites').dishes[0].id, 'dosa')
  assert.ok(byId.get('budget-picks').dishes.every((item) => item.price_inr <= 300))
  assert.ok(byId.get('spicy-cravings').dishes.every((item) => item.spice_level >= 3))
  assert.deepEqual(byId.get('your-usuals').dishes.map((item) => item.id).filter((id) => id === 'usual').length, 1)
  assert.equal(byId.get('top-rated').dishes[0].id, 'spicy')

  // Without history, "Your Usuals" is empty rather than invented.
  const noHistory = buildCompassCollections(dishes, context({ time, memory: emptyTasteMemory() }))
  assert.deepEqual(noHistory.find((collection) => collection.id === 'your-usuals').dishes, [])
})

test('Hinglish and Hindi constraints are extracted additively without weakening saved rules', () => {
  const spicyVeg = mergeConstraintsFromText('300 rupaye ke andar kuch spicy veg dikhao.', emptyConstraints())
  assert.equal(spicyVeg.budget_inr, 300)
  assert.equal(spicyVeg.dietary, 'veg')
  assert.equal(spicyVeg.spice_min, 3)

  const peanuts = mergeConstraintsFromText('Peanuts bilkul nahi.', emptyConstraints())
  assert.deepEqual(peanuts.extra_allergens, ['peanut'])

  const milder = mergeConstraintsFromText('Paneer ki jagah kuch kam spicy chahiye.', emptyConstraints())
  assert.equal(milder.spice_max, 2)
  assert.equal(milder.dish_query, 'paneer')

  const devanagari = mergeConstraintsFromText('500 रुपये के अंदर कम तीखा शाकाहारी खाना', emptyConstraints())
  assert.equal(devanagari.budget_inr, 500)
  assert.equal(devanagari.dietary, 'veg')
  assert.equal(devanagari.spice_max, 2)

  const quantityPhrase = mergeConstraintsFromText('Isko do kar do.', emptyConstraints())
  assert.equal(quantityPhrase.dietary, null)
  assert.equal(quantityPhrase.budget_inr, null)
  assert.deepEqual(quantityPhrase.extra_allergens, [])

  // A later message never removes an earlier stricter limit.
  const tightened = mergeConstraintsFromText('Peanuts bilkul nahi', emptyConstraints())
  tightened.budget_inr = 250
  const followUp = mergeConstraintsFromText('non veg bhi chalega', tightened)
  assert.equal(followUp.dietary, null)
  assert.deepEqual(followUp.extra_allergens, ['peanut'])
  assert.equal(followUp.budget_inr, 250)

  // Re-stating only the filters supersedes the earlier craving.
  const craving = mergeConstraintsFromText('Something spicy — a curry or biryani would be great', emptyConstraints())
  assert.equal(craving.dish_query, 'biryani')
  const restated = mergeConstraintsFromText('Actually make it mild, not spicy at all. Show me the options again with only mild dishes.', craving)
  assert.equal(restated.spice_max, 1)
  assert.equal(restated.spice_min, null)
  assert.equal(restated.dish_query, null)
})
