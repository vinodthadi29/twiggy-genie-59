import { z } from 'zod'

export const cities = ['Bengaluru', 'Chennai', 'Delhi', 'Hyderabad', 'Mumbai', 'Pune'] as const
export const allergens = ['dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut'] as const

const allergenInput = z.string().trim().toLowerCase().transform((value) => value === 'peanuts' ? 'peanut' : value)
  .pipe(z.enum(allergens))

export const evaluationProfileSchema = z.object({
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']),
  allergens: z.array(allergenInput).max(7).default([]).transform((values) => [...new Set(values)]),
  city: z.enum(cities),
  budget: z.number().int().min(0).max(1_000_000).optional(),
}).strict()
