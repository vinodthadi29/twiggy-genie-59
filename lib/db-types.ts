export type ProfileRecord = {
  id: string
  display_name: string | null
  address: string | null
  city: string | null
  dietary_preference: 'veg' | 'jain' | 'eggetarian' | 'nonveg' | null
  allergens: string[]
  budget_inr: number | null
  preferred_spice_level?: number | null
}

export type RestaurantRecord = {
  id: string
  name: string
  city: string
  cuisine: string
  description: string
  address: string
  rating: number | null
  open_hours: string | null
  is_open: boolean
  is_published?: boolean
  price_band: number
}

export type DishRecord = {
  id: string
  restaurant_id: string
  name: string
  description: string
  veg_type: 'veg' | 'egg' | 'nonveg'
  jain_friendly: boolean
  spice_level: number
  allergens: string[]
  allergens_complete: boolean
  is_published?: boolean
  is_available?: boolean
  price_inr: number
  prep_minutes: number
}

export function formatRupees(amount: number) {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(amount)
}
