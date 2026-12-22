import { z } from 'zod'
import { getAuthenticatedUserContext } from '@/lib/auth/user-context'

const requestSchema = z.object({ dishId: z.string().uuid(), action: z.enum(['add', 'remove']) }).strict()

export async function POST(request: Request) {
  const origin = request.headers.get('origin')
  if (origin && origin !== new URL(request.url).origin) return Response.json({ error: 'This request could not be verified.' }, { status: 403 })
  let input: z.infer<typeof requestSchema>
  try { input = requestSchema.parse(await request.json()) } catch { return Response.json({ error: 'Choose a valid menu item.' }, { status: 400 }) }

  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ error: 'Sign in before adding a dish.' }, { status: 401 })
  const { user, supabase } = context
  const [{ data: profile }, { data: dish }] = await Promise.all([
    supabase.from('profiles').select('dietary_preference, allergens').eq('id', user.id).maybeSingle(),
    supabase.from('dishes').select('id, veg_type, jain_friendly, allergens').eq('id', input.dishId).eq('is_published', true).eq('is_available', true).maybeSingle(),
  ])
  if (!profile) return Response.json({ error: 'Save your food preferences before adding dishes.' }, { status: 409 })
  if (!dish) return Response.json({ error: 'This dish is not currently available.' }, { status: 404 })

  const preference = profile.dietary_preference
  const compatible = preference === 'jain'
    ? dish.veg_type === 'veg' && dish.jain_friendly
    : preference === 'veg'
      ? dish.veg_type === 'veg'
      : preference === 'eggetarian'
        ? dish.veg_type !== 'nonveg'
        : true
  const allergyConflict = (dish.allergens ?? []).some((allergen: string) => (profile.allergens ?? []).includes(allergen.toLowerCase()))
  if (!compatible || allergyConflict) return Response.json({ error: 'This dish conflicts with your saved food preferences or allergens.' }, { status: 422 })

  const { data: current } = await supabase.from('cart_items').select('id, quantity').eq('user_id', user.id).eq('dish_id', input.dishId).maybeSingle()
  if (input.action === 'remove') {
    if (!current) return Response.json({ ok: true })
    if (current.quantity <= 1) {
      const { error } = await supabase.from('cart_items').delete().eq('id', current.id)
      if (error) return Response.json({ error: 'Could not update your basket.' }, { status: 500 })
    } else {
      const { error } = await supabase.from('cart_items').update({ quantity: current.quantity - 1, updated_at: new Date().toISOString() }).eq('id', current.id)
      if (error) return Response.json({ error: 'Could not update your basket.' }, { status: 500 })
    }
    return Response.json({ ok: true })
  }

  if (current?.quantity >= 10) return Response.json({ error: 'The per-dish basket limit is 10.' }, { status: 422 })
  const { error } = current
    ? await supabase.from('cart_items').update({ quantity: current.quantity + 1, updated_at: new Date().toISOString() }).eq('id', current.id)
    : await supabase.from('cart_items').insert({ user_id: user.id, dish_id: input.dishId, quantity: 1 })
  if (error) return Response.json({ error: 'Could not update your basket.' }, { status: 500 })
  return Response.json({ ok: true })
}
