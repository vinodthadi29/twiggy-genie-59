import { evaluateDishSafety, type FoodProfile } from '../guardrails/food-safety.ts'
import type { TasteMemorySummary } from './taste-memory.ts'

/**
 * Craving Compass — documented, deterministic ranking.
 *
 * Stage 1 (hard safety filter, never scored):
 *   - the saved dietary preference and every saved/conversation-level allergen
 *     must pass `evaluateDishSafety` (incomplete allergen data fails closed),
 *   - the dish and restaurant must be published and the restaurant open,
 *   - the dish must be in the person's saved city,
 *   - the dish price must not exceed the saved meal budget.
 *   A dish that fails any hard check is removed before scoring, so a high
 *   score can never make an incompatible dish eligible.
 *
 * Stage 2 (score, 0–100, all terms rounded to one decimal):
 *   cuisine_relevance      0–18  share of completed orders (or none) in the dish's cuisine
 *   spice_preference       0–14  closeness to profile preferred spice, else Taste Memory spice, else neutral 7
 *   budget_fit             0–14  value within the saved budget (best around 85% utilisation); neutral 7 when no budget is saved
 *   delivery_eta           0–12  eta = max(25, prep_minutes + 15); linear from 25 min (12) to 85 min (0)
 *   restaurant_rating      0–14  restaurant.rating / 5
 *   previous_preference    0–18  ordered before 12–18, else previously ordered restaurant, else same cuisine as order history
 *   time_of_day            0–10  local-time meal affinity from dish name/cuisine keywords (city timezone)
 *
 * Ties break by faster ETA, then higher restaurant rating, then dish id — so
 * the same inputs always produce the same order.
 */

export const COMPASS_WEIGHTS = {
  cuisineRelevance: 18,
  spicePreference: 14,
  budgetFit: 14,
  deliveryEta: 12,
  restaurantRating: 14,
  previousPreference: 18,
  timeOfDay: 10,
} as const

export const COMPASS_FORMULA_DOC =
  'score = 18×cuisine_share + 14×spice_closeness + 14×budget_fit + 12×eta_urgency + 14×(rating/5) + 18×previous_preference + 10×meal_affinity (each weighted, 0–100)'

export type CompassDish = {
  id: string
  name: string
  restaurant_id: string
  restaurant_name: string
  restaurant_city: string
  restaurant_cuisine: string
  restaurant_rating: number | null
  price_inr: number
  veg_type: 'veg' | 'egg' | 'nonveg'
  jain_friendly: boolean
  spice_level: number
  prep_minutes: number
  allergens: string[] | null
  allergens_complete: boolean
  is_published: boolean
  is_available: boolean
  restaurant_is_open: boolean
  restaurant_is_published: boolean
}

export type CompassProfile = FoodProfile & {
  city: string | null
  preferred_spice_level?: number | null
}

export type MealPeriod = 'breakfast' | 'lunch' | 'snacks' | 'dinner' | 'late_night'

export type TimeContext = {
  city: string | null
  timezone: string
  utcOffsetMinutes: number
  localHour: number
  localTime: string
  mealPeriod: MealPeriod
  mealLabel: string
}

export type CompassContext = {
  profile: CompassProfile
  memory: TasteMemorySummary | null
  favorites: string[]
  time: TimeContext
}

export type CompassFactors = {
  cuisineRelevance: number
  spicePreference: number
  budgetFit: number
  deliveryEta: number
  restaurantRating: number
  previousPreference: number
  timeOfDay: number
}

export type CompassDishResult = {
  id: string
  name: string
  restaurant: { id: string; name: string; cuisine: string; city: string; rating: number | null }
  price_inr: number
  veg_type: string
  jain_friendly: boolean
  spice_level: number
  prep_minutes: number
  eta_minutes: number
  score: number
  factors: CompassFactors
  explanations: string[]
  favourite: boolean
}

export type CompassCollectionId = 'for-now' | 'quick-bites' | 'budget-picks' | 'spicy-cravings' | 'your-usuals' | 'top-rated'

export type CompassCollection = {
  id: CompassCollectionId
  title: string
  subtitle: string
  dishes: CompassDishResult[]
}

const CITY_TIMEZONES: Record<string, string> = {
  Bengaluru: 'Asia/Kolkata',
  Mumbai: 'Asia/Kolkata',
  Delhi: 'Asia/Kolkata',
  Hyderabad: 'Asia/Kolkata',
  Chennai: 'Asia/Kolkata',
  Pune: 'Asia/Kolkata',
}

export const MEAL_LABELS: Record<MealPeriod, string> = {
  breakfast: 'breakfast',
  lunch: 'lunch',
  snacks: 'evening snack',
  dinner: 'dinner',
  late_night: 'late-night craving',
}

export function cityTimezone(city: string | null | undefined): string {
  return (city && CITY_TIMEZONES[city]) || 'Asia/Kolkata'
}

export function timeContextForCity(city: string | null | undefined, now: Date = new Date()): TimeContext {
  const timezone = cityTimezone(city)
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now)
  const hourPart = Number(parts.find((part) => part.type === 'hour')?.value ?? '0')
  const minutePart = parts.find((part) => part.type === 'minute')?.value ?? '00'
  const localHour = ((Number.isFinite(hourPart) ? hourPart : 0) % 24 + 24) % 24
  let mealPeriod: MealPeriod
  if (localHour >= 5 && localHour <= 10) mealPeriod = 'breakfast'
  else if (localHour >= 11 && localHour <= 15) mealPeriod = 'lunch'
  else if (localHour >= 16 && localHour <= 18) mealPeriod = 'snacks'
  else if (localHour >= 19 && localHour <= 22) mealPeriod = 'dinner'
  else mealPeriod = 'late_night'
  return {
    city: city ?? null,
    timezone,
    utcOffsetMinutes: 330,
    localHour,
    localTime: `${String(localHour).padStart(2, '0')}:${minutePart}`,
    mealPeriod,
    mealLabel: MEAL_LABELS[mealPeriod],
  }
}

const MEAL_KEYWORDS: Record<MealPeriod, string[]> = {
  breakfast: ['dosa', 'idli', 'vada', 'uttapam', 'upma', 'poha', 'paratha', 'parantha', 'puri', 'poori', 'pongal', 'chai', 'coffee', 'omelette', 'thepla', 'dhokla', 'sandwich'],
  lunch: ['thali', 'biryani', 'rice', 'dal', 'daal', 'curry', 'roti', 'naan', 'pulao', 'rajma', 'chole', 'chana', 'kebab', 'meals'],
  snacks: ['chaat', 'samosa', 'pav bhaji', 'pav', 'momos', 'roll', 'sandwich', 'pakora', 'bhel', 'maggi', 'fries', 'cutlet', 'tikki', 'tikka'],
  dinner: ['curry', 'biryani', 'paneer', 'butter chicken', 'tandoori', 'naan', 'roti', 'kebab', 'thali', 'dal', 'pasta', 'pizza', 'noodles', 'manchurian', 'rice'],
  late_night: ['maggi', 'momos', 'roll', 'sandwich', 'pizza', 'burger', 'noodles', 'fries', 'paratha', 'egg', 'kebab', 'chaat', 'biryani'],
}

export function mealAffinity(dish: Pick<CompassDish, 'name' | 'restaurant_cuisine'>, mealPeriod: MealPeriod): number {
  const name = dish.name.toLowerCase()
  const cuisine = dish.restaurant_cuisine.toLowerCase()
  const text = `${name} ${cuisine}`
  const keywords = MEAL_KEYWORDS[mealPeriod]
  for (const keyword of keywords) {
    if (text.includes(keyword)) return 1
  }
  return 0
}

/** Hard safety filter. Returns true only when every non-negotiable rule passes. */
export function isCompassEligible(dish: CompassDish, profile: CompassProfile): boolean {
  if (!profile.dietary_preference) return false
  if (profile.city && dish.restaurant_city !== profile.city) return false
  const safety = evaluateDishSafety(
    profile,
    {
      veg_type: dish.veg_type,
      jain_friendly: dish.jain_friendly,
      allergens: dish.allergens,
      allergens_complete: dish.allergens_complete,
      is_published: dish.is_published,
      is_available: dish.is_available,
      price_inr: dish.price_inr,
    },
    { is_published: dish.restaurant_is_published, is_open: dish.restaurant_is_open },
    true,
  )
  if (safety !== null) return false
  if (profile.budget_inr != null && (!Number.isFinite(profile.budget_inr) || dish.price_inr > profile.budget_inr)) return false
  return true
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

function rupees(value: number): string {
  return `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(value)}`
}

function dietExplanation(diet: CompassProfile['dietary_preference']): string | null {
  switch (diet) {
    case 'veg':
      return 'Matches your vegetarian preference'
    case 'jain':
      return 'Matches your Jain preference'
    case 'eggetarian':
      return 'Matches your eggetarian preference'
    default:
      return null
  }
}

export function dishEtaMinutes(dish: Pick<CompassDish, 'prep_minutes'>): number {
  return Math.max(25, dish.prep_minutes + 15)
}

/** Scores one eligible dish. Returns null when the hard filter rejects it. */
export function evaluateCompassDish(dish: CompassDish, context: CompassContext): CompassDishResult | null {
  const { profile, memory, favorites, time } = context
  if (!isCompassEligible(dish, profile)) return null

  const explanations: string[] = []
  const dietNote = dietExplanation(profile.dietary_preference)
  if (dietNote) explanations.push(dietNote)
  if ((profile.allergens?.length ?? 0) > 0) explanations.push('No conflict with your saved allergens')

  const memoryActive = Boolean(memory && memory.orderCount > 0)
  const eta = dishEtaMinutes(dish)

  // 1. Cuisine relevance from completed-order cuisine mix.
  const cuisineEntry = memoryActive ? memory!.cuisines.find((entry) => entry.cuisine.toLowerCase() === dish.restaurant_cuisine.toLowerCase()) : undefined
  const cuisineShare = cuisineEntry?.share ?? 0
  const cuisineRelevance = COMPASS_WEIGHTS.cuisineRelevance * clamp(cuisineShare, 0, 1)
  if (cuisineEntry && cuisineEntry.share >= 0.2) explanations.push(`Matches your ${cuisineEntry.cuisine} orders`)

  // 2. Spice preference: saved profile spice first, then learned spice; neutral when unknown.
  const learnedSpice = memoryActive ? memory!.preferredSpice : null
  const savedSpice = typeof profile.preferred_spice_level === 'number' && Number.isFinite(profile.preferred_spice_level) ? profile.preferred_spice_level : null
  const spiceTarget = savedSpice ?? learnedSpice
  let spicePreference: number
  if (spiceTarget == null) {
    spicePreference = COMPASS_WEIGHTS.spicePreference / 2
  } else {
    const closeness = clamp(1 - Math.abs(dish.spice_level - spiceTarget) / 3, 0, 1)
    spicePreference = COMPASS_WEIGHTS.spicePreference * closeness
    if (closeness >= 0.85) {
      explanations.push(savedSpice != null && savedSpice === spiceTarget ? 'Matches your preferred spice level' : 'Fits your usual spice level')
    }
  }

  // 3. Budget fit within the saved budget; neutral when no budget is saved.
  let budgetFit: number
  if (profile.budget_inr != null && profile.budget_inr > 0) {
    const ratio = dish.price_inr / profile.budget_inr
    const fit = ratio <= 0.85 ? 0.55 + 0.45 * (ratio / 0.85) : 1
    budgetFit = COMPASS_WEIGHTS.budgetFit * clamp(fit, 0, 1)
    explanations.push(`Within your ${rupees(profile.budget_inr)} budget`)
  } else {
    budgetFit = COMPASS_WEIGHTS.budgetFit / 2
  }

  // 4. Delivery ETA from the documented prep + travel model.
  const deliveryEta = COMPASS_WEIGHTS.deliveryEta * clamp((85 - eta) / 60, 0, 1)
  explanations.push(`Estimated delivery in ${eta} minutes`)

  // 5. Restaurant rating.
  const rating = dish.restaurant_rating ?? 0
  const restaurantRating = COMPASS_WEIGHTS.restaurantRating * clamp(rating / 5, 0, 1)
  if (rating >= 4) explanations.push(`Rated ${rating.toFixed(1)} by diners`)

  // 6. Previous order preference.
  let previousPreference = 0
  if (memoryActive) {
    const historyEntry = memory!.dishHistory.find((entry) =>
      (entry.dish_id && entry.dish_id === dish.id) || entry.dish_name.toLowerCase() === dish.name.toLowerCase(),
    )
    if (historyEntry) {
      previousPreference = 12 + 6 * Math.min(1, historyEntry.orders / 3)
      explanations.push(historyEntry.orders > 1 ? `You have ordered this ${historyEntry.orders} times before` : 'You have ordered this before')
    } else {
      const restaurantEntry = memory!.topRestaurants.find((entry) => entry.restaurant_id === dish.restaurant_id)
      if (restaurantEntry) {
        const share = restaurantEntry.orders / Math.max(1, memory!.orderCount)
        previousPreference = COMPASS_WEIGHTS.previousPreference * 0.5 * Math.min(1, share * 2)
        explanations.push('From a restaurant you have ordered from before')
      } else if (cuisineEntry && cuisineEntry.share > 0) {
        previousPreference = COMPASS_WEIGHTS.previousPreference * 0.35 * Math.min(1, cuisineEntry.share * 2)
        explanations.push('Similar to a dish you previously ordered')
      }
    }
  }

  // 7. Time-of-day affinity using the person's city timezone.
  const affinity = mealAffinity(dish, time.mealPeriod)
  const timeOfDay = COMPASS_WEIGHTS.timeOfDay * affinity
  if (affinity > 0) explanations.push(`Suits your ${time.mealLabel} right now`)

  if (favorites.includes(dish.id)) explanations.push('In your favourites')

  const factors: CompassFactors = {
    cuisineRelevance: round1(cuisineRelevance),
    spicePreference: round1(spicePreference),
    budgetFit: round1(budgetFit),
    deliveryEta: round1(deliveryEta),
    restaurantRating: round1(restaurantRating),
    previousPreference: round1(previousPreference),
    timeOfDay: round1(timeOfDay),
  }
  const score = round1(
    factors.cuisineRelevance
    + factors.spicePreference
    + factors.budgetFit
    + factors.deliveryEta
    + factors.restaurantRating
    + factors.previousPreference
    + factors.timeOfDay,
  )

  // Keep the most decision-relevant reasons first; UI shows the top four.
  const EXPLANATION_PRIORITY: RegExp[] = [
    /^Matches your (vegetarian|Jain|eggetarian)/,
    /^No conflict with your saved allergens/,
    /^You have ordered this/,
    /^From a restaurant you have ordered/,
    /^Similar to a dish/,
    /orders$/,
    /spice level/,
    /^Within your/,
    /^Estimated delivery/,
    /^Rated/,
    /^Suits your/,
    /^In your favourites/,
  ]
  const rankExplanation = (text: string) => {
    const index = EXPLANATION_PRIORITY.findIndex((pattern) => pattern.test(text))
    return index === -1 ? EXPLANATION_PRIORITY.length : index
  }
  const orderedExplanations = [...new Set(explanations)]
    .map((text, index) => ({ text, index }))
    .sort((a, b) => rankExplanation(a.text) - rankExplanation(b.text) || a.index - b.index)
    .map((item) => item.text)
    .slice(0, 8)

  return {
    id: dish.id,
    name: dish.name,
    restaurant: {
      id: dish.restaurant_id,
      name: dish.restaurant_name,
      cuisine: dish.restaurant_cuisine,
      city: dish.restaurant_city,
      rating: dish.restaurant_rating,
    },
    price_inr: dish.price_inr,
    veg_type: dish.veg_type,
    jain_friendly: dish.jain_friendly,
    spice_level: dish.spice_level,
    prep_minutes: dish.prep_minutes,
    eta_minutes: eta,
    score,
    factors,
    explanations: orderedExplanations,
    favourite: favorites.includes(dish.id),
  }
}

function byRank(a: CompassDishResult, b: CompassDishResult): number {
  return b.score - a.score
    || a.eta_minutes - b.eta_minutes
    || (b.restaurant.rating ?? 0) - (a.restaurant.rating ?? 0)
    || a.id.localeCompare(b.id)
}

export function rankCompassDishes(dishes: CompassDish[], context: CompassContext): CompassDishResult[] {
  const results: CompassDishResult[] = []
  for (const dish of dishes) {
    const result = evaluateCompassDish(dish, context)
    if (result) results.push(result)
  }
  return results.sort(byRank)
}

/** Keeps collections varied: at most two dishes per restaurant before filling the remainder. */
function diversify(list: CompassDishResult[], limit: number, maxPerRestaurant = 2): CompassDishResult[] {
  const picked: CompassDishResult[] = []
  const overflow: CompassDishResult[] = []
  const counts = new Map<string, number>()
  for (const dish of list) {
    const count = counts.get(dish.restaurant.id) ?? 0
    if (count < maxPerRestaurant && picked.length < limit) {
      picked.push(dish)
      counts.set(dish.restaurant.id, count + 1)
    } else {
      overflow.push(dish)
    }
  }
  for (const dish of overflow) {
    if (picked.length >= limit) break
    picked.push(dish)
  }
  return picked
}

export function buildCompassCollections(
  dishes: CompassDish[],
  context: CompassContext,
  limitPerCollection = 8,
): CompassCollection[] {
  const ranked = rankCompassDishes(dishes, context)
  const { profile, memory, time } = context
  const take = (list: CompassDishResult[]) => diversify(list, limitPerCollection)

  const forNow = take([...ranked].filter((dish) => dish.factors.timeOfDay > 0).sort((a, b) => b.factors.timeOfDay - a.factors.timeOfDay || byRank(a, b)))
  const quick = take([...ranked].sort((a, b) => a.eta_minutes - b.eta_minutes || byRank(a, b)).filter((dish) => dish.eta_minutes <= 40))
  const quickBites = quick.length ? quick : take([...ranked].sort((a, b) => a.eta_minutes - b.eta_minutes || byRank(a, b)))
  const budgetCeiling = profile.budget_inr != null ? Math.min(profile.budget_inr, 300) : 300
  const budgetPicks = take([...ranked].filter((dish) => dish.price_inr <= budgetCeiling).sort((a, b) => a.price_inr - b.price_inr || byRank(a, b)))
  const spicyCravings = take([...ranked].filter((dish) => dish.spice_level >= 3).sort((a, b) => b.spice_level - a.spice_level || byRank(a, b)))
  const memoryActive = Boolean(memory && memory.orderCount > 0)
  const yourUsuals = memoryActive
    ? take([...ranked].filter((dish) => dish.factors.previousPreference > 0).sort((a, b) => b.factors.previousPreference - a.factors.previousPreference || byRank(a, b)))
    : []
  const topRated = take([...ranked].sort((a, b) => (b.restaurant.rating ?? 0) - (a.restaurant.rating ?? 0) || byRank(a, b)))

  const collections: CompassCollection[] = []
  if (forNow.length) {
    collections.push({
      id: 'for-now',
      title: `Best for ${time.mealLabel}`,
      subtitle: `Your local time in ${time.city ?? 'your city'} is ${time.localTime} (${time.timezone})`,
      dishes: forNow,
    })
  }
  collections.push(
    { id: 'quick-bites', title: 'Quick Bites', subtitle: 'Fastest realistic ETAs first', dishes: quickBites },
    { id: 'budget-picks', title: 'Budget Picks', subtitle: `At or under ${rupees(budgetCeiling)}`, dishes: budgetPicks },
    { id: 'spicy-cravings', title: 'Spicy Cravings', subtitle: 'Spice level 3 and above on the 0–5 scale', dishes: spicyCravings },
    {
      id: 'your-usuals',
      title: 'Your Usuals',
      subtitle: memoryActive ? 'Dishes and restaurants from your completed orders' : 'Order once and the dishes you enjoyed will appear here',
      dishes: yourUsuals,
    },
    { id: 'top-rated', title: 'Top Rated', subtitle: 'Highest-rated restaurants that can deliver now', dishes: topRated },
  )
  return collections
}
