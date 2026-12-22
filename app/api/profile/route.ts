import { z } from 'zod'
import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import { readLimitedJson, RequestBodyTooLargeError } from '@/lib/auth/read-limited-json'
import { cities, allergens } from '@/lib/auth/evaluation-schema'
import { createAdminClient } from '@/lib/supabase/admin'

const profileSchema = z.object({
  display_name: z.string().trim().min(1).max(80),
  address: z.string().trim().min(1).max(240),
  city: z.enum(cities),
  dietary_preference: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']),
  allergens: z.array(z.enum(allergens)).max(7).transform((values) => [...new Set(values)]),
  budget_inr: z.number().int().min(1).max(1_000_000).nullable(),
  preferred_spice_level: z.number().int().min(0).max(5).nullable(),
}).strict()

export async function PATCH(request: Request) {
  const origin = request.headers.get('origin')
  if (origin && origin !== new URL(request.url).origin) return Response.json({ error: 'This request could not be verified.' }, { status: 403 })
  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ error: 'Sign in to update your profile.' }, { status: 401 })

  let profile: z.infer<typeof profileSchema>
  try {
    profile = profileSchema.parse(await readLimitedJson(request, 8192))
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return Response.json({ error: 'Request is too large.' }, { status: 413 })
    return Response.json({ error: 'Check your name, address, city and food preferences.' }, { status: 400 })
  }

  const admin = createAdminClient()
  const { error } = await admin.from('profiles').upsert({
    id: context.user.id,
    ...profile,
  }, { onConflict: 'id' })
  if (error) return Response.json({ error: 'We could not save your profile.' }, { status: 500 })
  return Response.json({ ok: true })
}
