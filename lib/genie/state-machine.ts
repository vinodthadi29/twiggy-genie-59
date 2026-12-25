import type {
  ConversationConstraints,
  DietaryPreference,
  GenieState,
  GenieStateData,
  ProfileFacts,
  SafetyCheck,
} from './types'

const DIETARY_RANK: Record<DietaryPreference, number> = {
  nonveg: 1,
  eggetarian: 2,
  veg: 3,
  jain: 4,
}

const ALLERGEN_ALIASES: Record<string, string> = {
  milk: 'dairy',
  dairy: 'dairy',
  egg: 'egg',
  eggs: 'egg',
  wheat: 'gluten',
  gluten: 'gluten',
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  crab: 'shellfish',
  lobster: 'shellfish',
  soy: 'soy',
  soya: 'soy',
  soybean: 'soy',
  soybeans: 'soy',
  treenut: 'tree_nut',
  almond: 'tree_nut',
  almonds: 'tree_nut',
  cashew: 'tree_nut',
  cashews: 'tree_nut',
  walnut: 'tree_nut',
  walnuts: 'tree_nut',
  pistachio: 'tree_nut',
  pistachios: 'tree_nut',
}

// English, Hinglish (Latin) and Devanagari food words people actually say.
const ALLERGEN_TOKENS: Array<[RegExp, string]> = [
  [/\bpeanuts?\b|\bgroundnuts?\b|\bmoong?f?ali\b|\bmoongphali\b|मूंगफली/, 'peanut'],
  [/\bshellfish\b|\bprawns?\b|\bshrimps?\b|\bcrab\b|\blobster\b|\bjhinga\b|झींगा/, 'shellfish'],
  [/\btree[\s-]?nuts?\b|\balmonds?\b|\bcashews?\b|\bwalnuts?\b|\bpistachios?\b|\bbadam\b|\bkaju\b|\bakhrot\b|\bpista\b|बादाम|काजू|अखरोट|पिस्ता/, 'tree_nut'],
  [/\bdairy\b|\bmilk\b|\bdoodh\b|\bdudh\b|दूध/, 'dairy'],
  [/\beggs?\b|\banda\b|\bande\b|अंडा|अंडे/, 'egg'],
  [/\bgluten\b|\bwheat\b|\bgehun\b|\bgehu\b|\batta\b|\bmaida\b|गेहूं|गेहूँ|आटा|मैदा/, 'gluten'],
  [/\bsoy(?:a|beans?)?\b/, 'soy'],
]

const CUISINE_TOKENS: Array<[RegExp, string]> = [
  [/\bsouth[\s-]?indian\b|\budupi\b|\bdosa\b|\bidli\b|\bvada\b/, 'South Indian'],
  [/\bnorth[\s-]?indian\b|\bmughlai\b|\btandoori\b|\bpaneer\b/, 'North Indian'],
  [/\bchinese\b|\bindo[\s-]?chinese\b|\bnoodles?\b|\bmanchurian\b|\bmomos?\b/, 'Chinese'],
  [/\bbiryani\b/, 'Biryani'],
  [/\bstreet[\s-]?food\b|\bchaat\b|\bsamosa\b|\bpav\b/, 'Street Food'],
  [/\bhealthy\b|\bsalad\b|\bbowl\b/, 'Healthy'],
  [/\bdesserts?\b|\bsweets?\b|\bdessert\b|\bhalwa\b|\bjamun\b|\brasmalai\b/, 'Desserts'],
  [/\bseafood\b|\bfish\b/, 'Seafood'],
]

const DISH_QUERY_TOKENS = [
  'dosa', 'idli', 'vada', 'uttapam', 'upma', 'poha', 'paneer', 'biryani', 'pizza', 'pasta', 'burger',
  'noodles', 'manchurian', 'dal', 'thali', 'chaat', 'samosa', 'curry', 'rice', 'roti', 'naan', 'sandwich',
  'momos', 'roll', 'kebab', 'tandoori', 'rasmalai', 'gulab jamun', 'soup', 'salad', 'shake', 'coffee', 'chai',
  'butter chicken', 'chole', 'rajma', 'khichdi', 'pav bhaji', 'misal', 'dhokla', 'kulfi', 'lassi',
]

export function emptyConstraints(): ConversationConstraints {
  return {
    dietary: null,
    extra_allergens: [],
    budget_inr: null,
    spice_max: null,
    spice_min: null,
    eta_minutes: null,
    cuisine: null,
    dish_query: null,
  }
}

export function normalizeConstraintAllergen(value: string): string | null {
  const key = value.trim().toLowerCase().replace(/[^a-z0-9]/g, '')
  if (key === 'treenut' || key === 'treenuts') return 'tree_nut'
  return ALLERGEN_ALIASES[key] ?? null
}

export function coerceConstraints(value: unknown): ConversationConstraints {
  const base = emptyConstraints()
  if (!value || typeof value !== 'object') return base
  const raw = value as Partial<ConversationConstraints>
  const dietary = raw.dietary && raw.dietary in DIETARY_RANK ? raw.dietary : null
  const allergens = Array.isArray(raw.extra_allergens)
    ? [...new Set(raw.extra_allergens.map((item) => (typeof item === 'string' ? normalizeConstraintAllergen(item) : null)).filter((item): item is string => Boolean(item)))]
    : []
  const intOrNull = (input: unknown, min: number, max: number) => {
    if (typeof input !== 'number' || !Number.isFinite(input)) return null
    const rounded = Math.round(input)
    return rounded < min || rounded > max ? null : rounded
  }
  return {
    dietary,
    extra_allergens: allergens,
    budget_inr: intOrNull(raw.budget_inr, 20, 200_000),
    spice_max: intOrNull(raw.spice_max, 0, 5),
    spice_min: intOrNull(raw.spice_min, 0, 5),
    eta_minutes: intOrNull(raw.eta_minutes, 15, 240),
    cuisine: typeof raw.cuisine === 'string' && raw.cuisine.trim() ? raw.cuisine.trim().slice(0, 60) : null,
    dish_query: typeof raw.dish_query === 'string' && raw.dish_query.trim() ? raw.dish_query.trim().slice(0, 60) : null,
  }
}

export function coerceStateData(value: unknown, fallbackOrderId: string | null = null): GenieStateData {
  const raw = value && typeof value === 'object' ? (value as Partial<GenieStateData>) : {}
  return {
    constraints: coerceConstraints(raw.constraints),
    pending_question: typeof raw.pending_question === 'string' ? raw.pending_question.slice(0, 300) : null,
    last_action_id: typeof raw.last_action_id === 'string' ? raw.last_action_id : null,
    last_order_id: typeof raw.last_order_id === 'string' && raw.last_order_id ? raw.last_order_id : fallbackOrderId,
    last_turn_at: typeof raw.last_turn_at === 'string' ? raw.last_turn_at : null,
  }
}

export function stricterDietary(current: DietaryPreference | null, next: DietaryPreference | null): DietaryPreference | null {
  if (!next) return current
  if (!current) return next
  return DIETARY_RANK[next] > DIETARY_RANK[current] ? next : current
}

/**
 * Deterministic, additive-only extraction of conversational constraints.
 * Profile restrictions are never accepted from chat text, so nothing here can
 * weaken what the saved profile requires.
 */
export function mergeConstraintsFromText(text: string, current: ConversationConstraints): ConversationConstraints {
  const lower = text.toLowerCase().replace(/\s+/g, ' ').trim()
  const next: ConversationConstraints = { ...current, extra_allergens: [...current.extra_allergens] }

  const isNonVegMention = /\bnon[\s-]?veg\b/.test(lower)
  const wantsVeg = /\b(vegan|vegetarian|veg only|pure veg|sirf veg|veg chahiye|shudh shakahari|shakahari|no eggs?|no meat|no non[\s-]?veg)\b|शाकाहारी|सिर्फ ?वेज|शुद्ध शाकाहारी/.test(lower)
    || (/\bveg\b/.test(lower) && !isNonVegMention)

  if (/\b(jain)\b|जैन/.test(lower)) next.dietary = stricterDietary(next.dietary, 'jain')
  else if (wantsVeg) next.dietary = stricterDietary(next.dietary, 'veg')
  else if (/\b(eggetarian)\b/.test(lower)) next.dietary = stricterDietary(next.dietary, 'eggetarian')

  // "peanuts bilkul nahi", "mujhe doodh nahi chahiye", "no peanuts", "peanut se allergy"
  const hasExclusionContext = /\b(no|without|avoid|free|allergic to|allergy to|can'?t have|cannot have|do not eat|don'?t eat|don'?t want|bilkul nahi|nahi chahiye|nai chahiye|mat dena|na daalo|na dalna|nahi khana|nahi khata|nahi khati|se allergy|se problem|allergy hai)\b|मत देना|नहीं चाहिए|बिल्कुल नहीं|एलर्जी/.test(lower)
  if (hasExclusionContext) {
    for (const [pattern, canonical] of ALLERGEN_TOKENS) {
      if (pattern.test(lower) && !next.extra_allergens.includes(canonical)) next.extra_allergens.push(canonical)
    }
  }

  if (/\b(no budget|any budget|forget (the )?budget|budget doesn'?t matter|any price|whatever the price|price doesn'?t matter)\b/.test(lower)) {
    next.budget_inr = null
  } else {
    const budgetMatches = [
      /(?:under|below|less than|within|up to|max(?:imum)?|budget(?: is| of)?|spend(?: up to)?)\s*(?:₹|rs\.?|inr)?\s*(\d{2,6})(?!\s*(?:min|mins|minutes|minute|km|kms|%|stars?))/.exec(lower),
      /(?:₹|rs\.?|inr)\s*(\d{2,6})/.exec(lower),
      /(\d{2,6})\s*(?:rupees|rupee|rupaye|rupay|rupye|inr|rs)\b/.exec(lower),
      // Hinglish: "300 rupaye ke andar", "500 tak", "400 se kam", "300 me"
      /(\d{2,6})\s*(?:rupaye|rupay|rupye|rupees|rupee|rs|₹)?\s*(?:ke andar|ke andhar|ke andar me|ke andar mein|tak|se kam|se niche|se neeche)\b/.exec(lower),
      /(\d{2,6})\s*(?:me|mein|budget me|me budget)\b/.exec(lower.replace(/(\d)me\b/g, '$1 me')),
      // Hindi (Devanagari): "300 रुपये के अंदर", "500 तक", "रु 300"
      /(?:₹|रु\.?|रुपये?|रुपए)?\s*(\d{2,6})\s*(?:रुपये|रुपए|के अंदर|तक|से कम)/.exec(lower),
      /(?:₹|रु\.?)\s*(\d{2,6})/.exec(lower),
    ]
    for (const match of budgetMatches) {
      if (!match) continue
      const amount = Number(match[1])
      if (Number.isInteger(amount) && amount >= 20 && amount <= 200_000) {
        next.budget_inr = amount
        break
      }
    }
  }

  if (/\b(no rush|anytime|whenever|eta doesn'?t matter|doesn'?t matter how long|no time limit|jaldi nahi|koi jaldi nahi)\b/.test(lower)) {
    next.eta_minutes = null
  } else {
    const eta = /(?:within|in|under|by|less than)\s*(\d{1,3})\s*(?:min|mins|minutes|minute)\b|\b(\d{1,3})\s*(?:min|mins|minutes|minute)\s*(?:ke andar|me|mein|tak)\b/.exec(lower)
    if (eta) {
      const minutes = Number(eta[1] ?? eta[2])
      if (Number.isInteger(minutes) && minutes >= 15 && minutes <= 240) next.eta_minutes = minutes
    } else if (/\b(quick|quickly|asap|fast|soon|fastest|jaldi|turant)\b/.test(lower)) {
      next.eta_minutes = next.eta_minutes ?? 35
    }
  }

  if (/\b(any spice|spice doesn'?t matter|doesn'?t matter how spicy|any level of spice)\b|कोई भी तीखा/.test(lower)) {
    next.spice_max = null
    next.spice_min = null
  } else {
    if (/\b(not spicy|no spice|not at all spicy|zero spice|bilkul spicy nahi|bilkul teekha nahi|spicy nahi|teekha nahi|teekha mat|ekdum spicy nahi)\b|बिल्कुल तीखा नहीं|तीखा नहीं/.test(lower)) {
      next.spice_max = 1
      next.spice_min = null
    } else if (/\b(mild|less spicy|low spice|mildly spicy|not too spicy|low on spice|kam spicy|kam teekha|kam mirchi|halka spicy|halka teekha)\b|कम तीखा|कम मिर्च/.test(lower)) {
      next.spice_max = 2
      next.spice_min = null
    } else if (/\b(spicy|hot|fiery|extra spicy|very spicy|teekha|tez spicy|mirchi wala)\b|तीखा|तेज़/.test(lower)) {
      next.spice_min = 3
      next.spice_max = null
    }
  }

  for (const [pattern, cuisine] of CUISINE_TOKENS) {
    if (pattern.test(lower)) {
      next.cuisine = cuisine
      break
    }
  }

  let mentionsDish = false
  for (const token of DISH_QUERY_TOKENS) {
    if (new RegExp(`\\b${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(lower)) {
      next.dish_query = token
      mentionsDish = true
      break
    }
  }

  // A follow-up that only re-states filters ("show the options again, only mild dishes") replaces
  // the earlier craving; keeping it could narrow the new list to nothing when no mild dish matches.
  if (!mentionsDish && /\b(show (me )?(the )?(options?|dishes?|menu) again|options? again|start over|reset|surprise me|anything|whatever|koi bhi|kuch bhi|jo bhi|phir se dikhao|dikhao phir se)\b/.test(lower)) {
    next.dish_query = null
  }

  return next
}

export type EffectiveRestrictions = {
  dietary: DietaryPreference | null
  allergens: string[]
  budgetInr: number | null
  spiceMax: number | null
  spiceMin: number | null
  etaMinutes: number | null
  cuisine: string | null
  dishQuery: string | null
}

export function profileAllergens(profile: ProfileFacts | null): string[] {
  const normalized = (profile?.allergens ?? [])
    .map((item) => normalizeConstraintAllergen(item))
    .filter((item): item is string => Boolean(item))
  return [...new Set(normalized)]
}

export function effectiveRestrictions(profile: ProfileFacts | null, constraints: ConversationConstraints): EffectiveRestrictions {
  const budgetValues = [profile?.budget_inr ?? null, constraints.budget_inr].filter((value): value is number => typeof value === 'number')
  const allergens = [...new Set([...profileAllergens(profile), ...constraints.extra_allergens])]
  const dietary = stricterDietary(profile?.dietary_preference ?? null, constraints.dietary)
  return {
    dietary,
    allergens,
    budgetInr: budgetValues.length ? Math.min(...budgetValues) : null,
    spiceMax: constraints.spice_max,
    spiceMin: constraints.spice_min,
    etaMinutes: constraints.eta_minutes,
    cuisine: constraints.cuisine,
    dishQuery: constraints.dish_query,
  }
}

export function describeRestrictions(profile: ProfileFacts | null, constraints: ConversationConstraints): string[] {
  const effective = effectiveRestrictions(profile, constraints)
  const notes: string[] = []
  if (effective.dietary) notes.push(`dietary: ${effective.dietary}`)
  if (effective.allergens.length) notes.push(`excluded allergens: ${effective.allergens.join(', ')}`)
  if (effective.budgetInr != null) notes.push(`budget: up to ₹${effective.budgetInr}`)
  if (effective.spiceMax != null) notes.push(`spice ≤ ${effective.spiceMax}/5`)
  if (effective.spiceMin != null) notes.push(`spice ≥ ${effective.spiceMin}/5`)
  if (effective.etaMinutes != null) notes.push(`ETA within ${effective.etaMinutes} min`)
  if (effective.cuisine) notes.push(`cuisine: ${effective.cuisine}`)
  if (effective.dishQuery) notes.push(`craving: ${effective.dishQuery}`)
  return notes
}

type DishLike = {
  id: string
  name: string
  price_inr: number
  veg_type: string
  jain_friendly: boolean
  allergens: string[]
  allergens_complete: boolean
  spice_level: number
  prep_minutes: number
}

function dishMatchesDietary(dish: DishLike, dietary: DietaryPreference): boolean {
  switch (dietary) {
    case 'jain':
      return dish.veg_type === 'veg' && dish.jain_friendly
    case 'veg':
      return dish.veg_type === 'veg'
    case 'eggetarian':
      return dish.veg_type === 'veg' || dish.veg_type === 'egg'
    case 'nonveg':
      return true
    default:
      return false
  }
}

export function filterDishesForRestrictions<T extends DishLike>(
  dishes: T[],
  profile: ProfileFacts | null,
  constraints: ConversationConstraints,
): { kept: T[]; excluded: number; applied: string[] } {
  const effective = effectiveRestrictions(profile, constraints)
  const applied: string[] = []
  const hasDietary = Boolean(effective.dietary)
  const hasAllergens = effective.allergens.length > 0
  const hasBudget = effective.budgetInr != null
  const hasEta = effective.etaMinutes != null

  if (hasDietary) applied.push(`${effective.dietary} only`)
  if (hasAllergens) applied.push(`no ${effective.allergens.join(', no ')}`)
  if (hasBudget) applied.push(`budget ≤ ₹${effective.budgetInr}`)
  if (effective.spiceMax != null) applied.push(`spice ≤ ${effective.spiceMax}/5`)
  if (effective.spiceMin != null) applied.push(`spice ≥ ${effective.spiceMin}/5`)
  if (hasEta) applied.push(`ETA ≤ ${effective.etaMinutes} min`)

  const kept: T[] = []
  let excluded = 0
  for (const dish of dishes) {
    let safe = true
    if (hasDietary && effective.dietary && !dishMatchesDietary(dish, effective.dietary)) safe = false
    if (safe && hasAllergens) {
      if (!dish.allergens_complete || !Array.isArray(dish.allergens)) {
        safe = false
      } else {
        const normalized = dish.allergens.map((item) => normalizeConstraintAllergen(String(item)))
        if (normalized.some((item) => item === null || effective.allergens.includes(item))) safe = false
      }
    }
    if (safe && hasBudget && effective.budgetInr != null && dish.price_inr > effective.budgetInr) safe = false
    if (safe && effective.spiceMax != null && dish.spice_level > effective.spiceMax) safe = false
    if (safe && effective.spiceMin != null && dish.spice_level < effective.spiceMin) safe = false
    if (safe && hasEta && effective.etaMinutes != null && Math.max(25, dish.prep_minutes + 15) > effective.etaMinutes) safe = false
    if (safe) kept.push(dish)
    else excluded += 1
  }
  return { kept, excluded, applied }
}

export type TurnSignals = {
  previousState: GenieState
  pendingActionStatus: 'AWAITING_CONFIRMATION' | 'AWAITING_ADDITIONAL_APPROVAL' | null
  previewCreated: boolean
  cartChanged: boolean
  cartItemCount: number | null
  orderTracked: boolean
  orderCancelled: boolean
  assistantEndedWithQuestion: boolean
  hasPlacedOrder: boolean
}

/** Deterministic conversation state transition after a completed assistant turn. */
export function resolveConversationState(signals: TurnSignals): GenieState {
  if (signals.pendingActionStatus === 'AWAITING_ADDITIONAL_APPROVAL') return 'AWAITING_ADDITIONAL_APPROVAL'
  if (signals.pendingActionStatus === 'AWAITING_CONFIRMATION' || signals.previewCreated) return 'AWAITING_CONFIRMATION'
  if (signals.cartChanged) return 'CART_EDITING'
  if (signals.orderTracked || signals.orderCancelled) return 'TRACKING'
  if (signals.assistantEndedWithQuestion) return 'CLARIFICATION'
  if (signals.cartItemCount != null && signals.cartItemCount > 0) return 'CART_EDITING'
  if (signals.previousState === 'ORDER_PLACED' || signals.previousState === 'TRACKING') {
    return signals.hasPlacedOrder ? 'TRACKING' : signals.previousState
  }
  return 'DISCOVERY'
}

/** The single focused question that ends an assistant reply, if any. */
export function extractTrailingQuestion(text: string): string | null {
  const trimmed = text.trim()
  if (!trimmed.endsWith('?')) return null
  const sentences = trimmed.split(/(?<=[.!?])\s+/).map((item) => item.trim()).filter(Boolean)
  const last = sentences.at(-1) ?? ''
  if (!last.endsWith('?')) return null
  return last.slice(0, 300)
}

export function stateLabel(state: GenieState): string {
  switch (state) {
    case 'DISCOVERY':
      return 'Finding dishes'
    case 'CLARIFICATION':
      return 'Needs one detail'
    case 'CART_EDITING':
      return 'Editing basket'
    case 'AWAITING_CONFIRMATION':
      return 'Awaiting your confirmation'
    case 'AWAITING_ADDITIONAL_APPROVAL':
      return 'Awaiting extra approval'
    case 'ORDER_PLACED':
      return 'Order placed'
    case 'TRACKING':
      return 'Tracking order'
  }
}

export function safetyCheck(rule: string, outcome: SafetyCheck['outcome'], detail: string): SafetyCheck {
  return { rule, outcome, detail }
}
