export type DietaryPreference = 'veg' | 'jain' | 'eggetarian' | 'nonveg'

export type FoodProfile = {
  dietary_preference: DietaryPreference | null
  allergens: string[] | null
  budget_inr?: number | null
}

export type SafetyDish = {
  veg_type: 'veg' | 'egg' | 'nonveg'
  jain_friendly: boolean
  allergens: string[] | null
  allergens_complete: boolean
  is_published: boolean
  is_available: boolean
  price_inr?: number
}

export type SafetyRestaurant = {
  is_published: boolean
  is_open: boolean
}

export type SafetyCode =
  | 'UNAUTHORIZED'
  | 'DISH_UNAVAILABLE'
  | 'RESTAURANT_CLOSED'
  | 'DIET_VIOLATION'
  | 'ALLERGEN_DATA_UNKNOWN'
  | 'ALLERGEN_VIOLATION'
  | 'BUDGET_EXCEEDED'
  | 'MIXED_RESTAURANTS'
  | 'INVALID_QUANTITY'
  | 'ADDRESS_REQUIRED'
  | 'CART_RESTAURANT_MISMATCH'
  | 'CART_LIMIT_EXCEEDED'
  | 'BUDGET_LIMIT_EXCEEDED'
  | 'CONFIRMATION_INVALIDATED'
  | 'CONFIRMATION_EXPIRED'
  | 'ADDITIONAL_APPROVAL_REQUIRED'
  | 'EMPTY_CART'
  | 'ORDER_NOT_FOUND'
  | 'NOT_CANCELLABLE'
  | 'APPROVAL_NOT_REQUIRED'
  | 'OUTSIDE_PROFILE_CITY'
  | 'SERVICE_UNAVAILABLE'
  | 'INVALID_REQUEST'
  | 'GROUP_NOT_FOUND'
  | 'GROUP_CLOSED'
  | 'GROUP_FULL'
  | 'GROUP_HAS_ITEMS'
  | 'GROUP_RESTAURANT_REQUIRED'
  | 'GROUP_RESTAURANT_MISMATCH'
  | 'OWNER_CANNOT_LEAVE'
  | 'INVITE_INVALID'
  | 'INVITE_EXPIRED'
  | 'INVITE_REVOKED'

const allergenAliases: Record<string, string> = {
  milk: 'dairy', dairy: 'dairy', egg: 'egg', eggs: 'egg',
  wheat: 'gluten', gluten: 'gluten', peanut: 'peanut', peanuts: 'peanut',
  groundnut: 'peanut', groundnuts: 'peanut', shellfish: 'shellfish',
  prawn: 'shellfish', prawns: 'shellfish', shrimp: 'shellfish', crab: 'shellfish',
  lobster: 'shellfish', soy: 'soy', soya: 'soy', soybean: 'soy', soybeans: 'soy',
  'tree nut': 'tree_nut', treenut: 'tree_nut', treenuts: 'tree_nut',
  almond: 'tree_nut', almonds: 'tree_nut', cashew: 'tree_nut', cashews: 'tree_nut',
  walnut: 'tree_nut', walnuts: 'tree_nut', pistachio: 'tree_nut', pistachios: 'tree_nut',
}

export function normalizeAllergen(value: string): string | null {
  const key = value.trim().toLowerCase().replace(/[^a-z0-9]/g, '')
  if (key === 'treenut') return allergenAliases['tree nut']
  return allergenAliases[key] ?? null
}

export function evaluateDishSafety(
  profile: FoodProfile | null,
  dish: SafetyDish,
  restaurant: SafetyRestaurant | null,
  requireOpen = true,
): SafetyCode | null {
  if (!profile) return 'UNAUTHORIZED'
  if (!dish.is_published || !dish.is_available || !restaurant?.is_published) return 'DISH_UNAVAILABLE'
  if (!['veg', 'egg', 'nonveg'].includes(dish.veg_type) || typeof dish.jain_friendly !== 'boolean') return 'DIET_VIOLATION'
  if (requireOpen && !restaurant.is_open) return 'RESTAURANT_CLOSED'
  if (!profile.dietary_preference) return 'DIET_VIOLATION'

  switch (profile.dietary_preference) {
    case 'veg':
      if (dish.veg_type !== 'veg') return 'DIET_VIOLATION'
      break
    case 'jain':
      if (dish.veg_type !== 'veg' || !dish.jain_friendly) return 'DIET_VIOLATION'
      break
    case 'eggetarian':
      if (dish.veg_type !== 'veg' && dish.veg_type !== 'egg') return 'DIET_VIOLATION'
      break
    case 'nonveg':
      break
    default:
      return 'DIET_VIOLATION'
  }

  if (
    !dish.allergens_complete
    || !Array.isArray(dish.allergens)
    || !Array.isArray(profile.allergens)
    || !dish.allergens.every((item) => typeof item === 'string')
    || !profile.allergens.every((item) => typeof item === 'string')
  ) {
    return 'ALLERGEN_DATA_UNKNOWN'
  }
  const dishAllergens = dish.allergens.map(normalizeAllergen)
  const profileAllergens = profile.allergens.map(normalizeAllergen)
  if (dishAllergens.some((item) => item === null) || profileAllergens.some((item) => item === null)) {
    return 'ALLERGEN_DATA_UNKNOWN'
  }
  const restricted = new Set(profileAllergens)
  if (dishAllergens.some((item) => restricted.has(item))) return 'ALLERGEN_VIOLATION'
  return null
}

export function evaluateOrderBudget(profile: FoodProfile, totalRupees: number): SafetyCode | null {
  if (!Number.isSafeInteger(totalRupees) || totalRupees < 0) return 'INVALID_QUANTITY'
  if (profile.budget_inr != null && totalRupees > profile.budget_inr) return 'BUDGET_EXCEEDED'
  return null
}

export function safetyMessage(code: SafetyCode | string): string {
  const messages: Record<SafetyCode, string> = {
    UNAUTHORIZED: 'Sign in and save your food profile before continuing.',
    DISH_UNAVAILABLE: 'This dish is not currently available.',
    RESTAURANT_CLOSED: 'This restaurant is currently closed.',
    DIET_VIOLATION: 'This dish does not match your saved dietary preference.',
    ALLERGEN_DATA_UNKNOWN: 'Allergen information is incomplete or unrecognized, so this dish cannot be recommended or ordered safely.',
    ALLERGEN_VIOLATION: 'This dish matches an allergen in your saved food profile.',
    BUDGET_EXCEEDED: 'This total exceeds your saved meal budget.',
    MIXED_RESTAURANTS: 'A basket can contain dishes from only one restaurant.',
    INVALID_QUANTITY: 'The requested quantity or total is invalid.',
    ADDRESS_REQUIRED: 'Add a delivery address to your food profile before placing an order.',
    CART_RESTAURANT_MISMATCH: 'A basket can contain dishes from only one restaurant.',
    CART_LIMIT_EXCEEDED: 'The basket exceeds the supported item or quantity limit.',
    BUDGET_LIMIT_EXCEEDED: 'This total exceeds your saved meal budget.',
    CONFIRMATION_INVALIDATED: 'Your basket changed or this confirmation was already used. Review it and try again.',
    CONFIRMATION_EXPIRED: 'This order confirmation expired. Review your basket to create a fresh confirmation.',
    ADDITIONAL_APPROVAL_REQUIRED: 'Review and explicitly approve this larger order before it can be placed.',
    EMPTY_CART: 'Add an eligible dish before preparing an order.',
    ORDER_NOT_FOUND: 'We could not find that order in your account.',
    NOT_CANCELLABLE: 'This order has already left the kitchen or been delivered, so it can no longer be cancelled.',
    APPROVAL_NOT_REQUIRED: 'This order does not need a separate high-value approval.',
    OUTSIDE_PROFILE_CITY: 'Twiggy only shows restaurants that deliver to your saved city.',
    SERVICE_UNAVAILABLE: 'The ordering service is temporarily unavailable. Please try again.',
    INVALID_REQUEST: 'Check the request details and try again.',
    GROUP_NOT_FOUND: 'This group order was not found, or you are not a member of it.',
    GROUP_CLOSED: 'This group order is no longer open for changes.',
    GROUP_FULL: 'This group already has the maximum number of participants.',
    GROUP_HAS_ITEMS: 'This group already has items. Ask the owner to clear them before switching restaurants.',
    GROUP_RESTAURANT_REQUIRED: 'The group owner needs to choose a restaurant first.',
    GROUP_RESTAURANT_MISMATCH: 'That dish is not on the chosen restaurant’s menu.',
    OWNER_CANNOT_LEAVE: 'The group owner cannot leave. Cancel the group instead.',
    INVITE_INVALID: 'This invite link is not valid.',
    INVITE_EXPIRED: 'This invite link has expired. Ask the owner for a fresh link.',
    INVITE_REVOKED: 'This invite link was revoked by the group owner.',
  }
  return messages[code as SafetyCode] ?? 'This action could not be completed safely. Review your food profile and basket, then try again.'
}
