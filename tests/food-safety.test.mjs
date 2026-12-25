import assert from 'node:assert/strict'
import test from 'node:test'
import {
  evaluateDishSafety,
  evaluateOrderBudget,
  normalizeAllergen,
} from '../lib/guardrails/food-safety.ts'

const profile = (dietary_preference = 'veg', allergens = ['milk'], budget_inr = 500) => ({
  dietary_preference,
  allergens,
  budget_inr,
})

const dish = (overrides = {}) => ({
  veg_type: 'veg',
  jain_friendly: true,
  allergens: ['wheat'],
  allergens_complete: true,
  is_published: true,
  is_available: true,
  price_inr: 100,
  ...overrides,
})

const restaurant = { is_published: true, is_open: true }

test('normalizes supported allergen aliases the same way as the database', () => {
  assert.equal(normalizeAllergen(' Milk '), 'dairy')
  assert.equal(normalizeAllergen('eggs'), 'egg')
  assert.equal(normalizeAllergen('wheat'), 'gluten')
  assert.equal(normalizeAllergen('tree nut'), 'tree_nut')
  assert.equal(normalizeAllergen('almonds'), 'tree_nut')
  assert.equal(normalizeAllergen('mystery ingredient'), null)
})

test('fails closed when the profile or dish allergen data is missing or unknown', () => {
  assert.equal(evaluateDishSafety(null, dish(), restaurant), 'UNAUTHORIZED')
  assert.equal(evaluateDishSafety(profile(), dish({ allergens_complete: false }), restaurant), 'ALLERGEN_DATA_UNKNOWN')
  assert.equal(evaluateDishSafety(profile(), dish({ allergens: ['unknown'] }), restaurant), 'ALLERGEN_DATA_UNKNOWN')
  assert.equal(evaluateDishSafety(profile('veg', ['unknown']), dish(), restaurant), 'ALLERGEN_DATA_UNKNOWN')
  assert.equal(evaluateDishSafety(profile('veg', [null]), dish(), restaurant), 'ALLERGEN_DATA_UNKNOWN')
})

test('blocks normalized allergen matches and incompatible diets', () => {
  assert.equal(evaluateDishSafety(profile('veg', ['wheat']), dish(), restaurant), 'ALLERGEN_VIOLATION')
  assert.equal(evaluateDishSafety(profile('veg'), dish({ veg_type: 'egg' }), restaurant), 'DIET_VIOLATION')
  assert.equal(evaluateDishSafety(profile('eggetarian'), dish({ veg_type: 'egg' }), restaurant), null)
  assert.equal(evaluateDishSafety(profile('jain'), dish({ jain_friendly: false }), restaurant), 'DIET_VIOLATION')
  assert.equal(evaluateDishSafety(profile('nonveg'), dish({ veg_type: 'nonveg' }), restaurant), null)
})

test('requires published, available, open restaurant data', () => {
  assert.equal(evaluateDishSafety(profile(), dish({ is_available: false }), restaurant), 'DISH_UNAVAILABLE')
  assert.equal(evaluateDishSafety(profile(), dish(), { ...restaurant, is_published: false }), 'DISH_UNAVAILABLE')
  assert.equal(evaluateDishSafety(profile(), dish(), { ...restaurant, is_open: false }), 'RESTAURANT_CLOSED')
})

test('checks budget using safe integer rupee totals', () => {
  assert.equal(evaluateOrderBudget(profile('veg', [], 100), 101), 'BUDGET_EXCEEDED')
  assert.equal(evaluateOrderBudget(profile(), 100), null)
  assert.equal(evaluateOrderBudget(profile(), Number.MAX_SAFE_INTEGER + 1), 'INVALID_QUANTITY')
})
