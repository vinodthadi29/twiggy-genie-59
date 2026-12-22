import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { z } from 'zod'
import { POST as updateCartItem } from '@/app/api/cart/items/route'
import { getAuthenticatedUserContext } from '@/lib/auth/user-context'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function result(value: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value) }] }
}

async function handle(request: Request) {
  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ error: 'A valid Supabase bearer token is required.' }, { status: 401, headers: { 'WWW-Authenticate': 'Bearer' } })

  const server = new McpServer({ name: 'twiggy-genie', version: '1.0.0' }, { maxToolInputElements: 32 })

  server.registerTool('get_profile', {
    description: 'Read the authenticated user’s food profile and safety preferences.',
    inputSchema: {},
  }, async () => {
    const { data, error } = await context.supabase.from('profiles')
      .select('display_name, city, dietary_preference, allergens, budget_inr, preferred_spice_level')
      .eq('id', context.user.id).maybeSingle()
    if (error) return { ...result({ error: 'Profile lookup failed.' }), isError: true }
    return result(data)
  })

  server.registerTool('search_restaurants', {
    description: 'Search currently open restaurants, optionally limited to the authenticated user’s saved city.',
    inputSchema: { query: z.string().trim().max(80).optional(), cuisine: z.string().trim().max(80).optional(), use_saved_city: z.boolean().default(true) },
  }, async ({ query, cuisine, use_saved_city }) => {
    const [{ data: profile }, { data: restaurants, error }] = await Promise.all([
      context.supabase.from('profiles').select('city').eq('id', context.user.id).maybeSingle(),
      context.supabase.from('restaurants').select('id, name, city, cuisine, rating, is_open').eq('is_open', true).eq('is_published', true).order('name').limit(100),
    ])
    if (error) return { ...result({ error: 'Restaurant lookup failed.' }), isError: true }
    const normalizedQuery = query?.toLocaleLowerCase('en-IN')
    const normalizedCuisine = cuisine?.toLocaleLowerCase('en-IN')
    const filtered = (restaurants ?? []).filter((item) => {
      if (use_saved_city && profile?.city && item.city !== profile.city) return false
      if (normalizedQuery && !item.name.toLocaleLowerCase('en-IN').includes(normalizedQuery)) return false
      if (normalizedCuisine && !item.cuisine.toLocaleLowerCase('en-IN').includes(normalizedCuisine)) return false
      return true
    })
    return result(filtered)
  })

  server.registerTool('get_menu', {
    description: 'Find available dishes that satisfy the authenticated user’s saved dietary and allergen safety filters.',
    inputSchema: { restaurant_id: z.string().uuid().optional(), limit: z.number().int().min(1).max(50).default(20) },
  }, async ({ restaurant_id, limit }) => {
    const [{ data: profile, error: profileError }, dishesResult] = await Promise.all([
      context.supabase.from('profiles').select('dietary_preference, allergens, city, budget_inr').eq('id', context.user.id).maybeSingle(),
      context.supabase.from('dishes').select('id, restaurant_id, name, price_inr, veg_type, jain_friendly, spice_level, allergens, restaurants!inner(name, city, is_open)')
        .eq('is_published', true).eq('is_available', true).limit(200),
    ])
    if (profileError || dishesResult.error) return { ...result({ error: 'Menu lookup failed.' }), isError: true }
    if (!profile) return result({ error: 'Complete your food profile before searching the menu.' })

    const safeDishes = (dishesResult.data ?? []).filter((dish) => {
      if (restaurant_id && dish.restaurant_id !== restaurant_id) return false
      const restaurant = Array.isArray(dish.restaurants) ? dish.restaurants[0] : dish.restaurants
      if (restaurant?.is_open === false) return false
      if (profile.city && restaurant?.city !== profile.city) return false
      if (profile.budget_inr !== null && profile.budget_inr !== undefined && dish.price_inr > profile.budget_inr) return false
      if ((dish.allergens ?? []).some((allergen: string) => (profile.allergens ?? []).includes(allergen))) return false
      if (profile.dietary_preference === 'veg' && dish.veg_type !== 'veg') return false
      if (profile.dietary_preference === 'jain' && (dish.veg_type !== 'veg' || !dish.jain_friendly)) return false
      if (profile.dietary_preference === 'eggetarian' && !['veg', 'egg'].includes(dish.veg_type)) return false
      return true
    }).slice(0, limit)
    return result(safeDishes)
  })

  server.registerTool('view_cart', {
    description: 'View the authenticated user’s saved cart. Totals are recomputed from current dish prices.',
    inputSchema: {},
  }, async () => {
    const { data, error } = await context.supabase.from('cart_items')
      .select('id, dish_id, quantity, dishes!inner(id, name, price_inr, is_published, is_available, restaurants!inner(id, name, city, is_open))')
      .eq('user_id', context.user.id).order('created_at', { ascending: true }).limit(100)
    if (error) return { ...result({ error: 'Cart lookup failed.' }), isError: true }
    const items = (data ?? []).map((item: any) => {
      const dish = Array.isArray(item.dishes) ? item.dishes[0] : item.dishes
      const restaurant = Array.isArray(dish?.restaurants) ? dish.restaurants[0] : dish?.restaurants
      return {
        id: item.id,
        dish_id: item.dish_id,
        name: dish?.name,
        restaurant: restaurant?.name,
        quantity: item.quantity,
        unit_price_inr: dish?.price_inr,
        line_total_inr: (dish?.price_inr ?? 0) * item.quantity,
        available: Boolean(dish?.is_published && dish?.is_available && restaurant?.is_open),
      }
    })
    return result({ items, subtotal_inr: items.reduce((sum, item) => sum + item.line_total_inr, 0) })
  })

  server.registerTool('add_to_cart', {
    description: 'Add one available dish to the authenticated user’s cart after applying the same server and RLS safety checks as the web cart.',
    inputSchema: { dish_id: z.string().uuid() },
  }, async ({ dish_id }) => {
    const authorization = request.headers.get('authorization')
    if (!authorization) return { ...result({ error: 'A bearer token is required.' }), isError: true }
    const cartRequest = new Request(new URL('/api/cart/items', request.url), {
      method: 'POST',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify({ dishId: dish_id, action: 'add' }),
    })
    const cartResponse = await updateCartItem(cartRequest)
    const body = await cartResponse.json()
    return { ...result(body), ...(cartResponse.ok ? {} : { isError: true }) }
  })

  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true, maxRequestBodySize: 64_000 })
  await server.connect(transport)
  return transport.handleRequest(request)
}

export const GET = handle
export const POST = handle
export const DELETE = handle
