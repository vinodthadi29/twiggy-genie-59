import { z } from 'zod'

export const dietSchema = z.enum(['veg', 'jain', 'eggetarian', 'nonveg'])
export type Diet = z.infer<typeof dietSchema>

export const supportedCitySchema = z.enum([
  'Bengaluru',
  'Mumbai',
  'Delhi',
  'Hyderabad',
  'Chennai',
  'Pune',
])
export type SupportedCity = z.infer<typeof supportedCitySchema>

export const userProfileSchema = z.object({
  diet: dietSchema,
  allergens: z.array(z.string().trim().min(1).max(64)).max(32),
  city: supportedCitySchema,
  budget: z.number().int().positive().max(1_000_000).optional(),
})
export type UserProfile = z.infer<typeof userProfileSchema>

export const restaurantSchema = z.object({
  id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  city: supportedCitySchema,
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  rating: z.number().min(0).max(5),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
})
export type Restaurant = z.infer<typeof restaurantSchema>

export const dishSchema = z.object({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: restaurantSchema.shape.id,
  name: z.string().min(1),
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string().min(1).max(64)),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number().min(0).max(5),
})
export type Dish = z.infer<typeof dishSchema>

export const orderStatusSchema = z.enum([
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
])
export type OrderStatus = z.infer<typeof orderStatusSchema>

export type CartLine = {
  dishId: Dish['id']
  quantity: number
}

export type ApiErrorBody = {
  error: {
    code: string
    message: string
    requestId?: string
  }
}
