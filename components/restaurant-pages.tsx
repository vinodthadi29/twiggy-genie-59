'use client'

import Link from 'next/link'
import { useState } from 'react'
import useSWR from 'swr'
import { ArrowRight, MapPin, Search, Star } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { AllergenWarning, DietaryBadge, EmptyState, EtaIndicator, SafetyShield } from '@/components/food-ui'
import { formatRupees, type DishRecord, type RestaurantRecord } from '@/lib/db-types'
import { evaluateDishSafety, type FoodProfile } from '@/lib/guardrails/food-safety'

const cities = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune']

export function DiscoveryPage() {
  const [city, setCity] = useState('')
  const [query, setQuery] = useState('')
  const { data, error, isLoading } = useSWR(['published-restaurants', city], async ([, selectedCity]) => {
    const supabase = createClient()
    let request = supabase.from('restaurants').select('id, name, city, cuisine, description, address, rating, open_hours, is_open, price_band').order('name').limit(36)
    if (selectedCity) request = request.eq('city', selectedCity)
    const { data: rows, error: fetchError } = await request
    if (fetchError) throw fetchError
    return (rows ?? []) as RestaurantRecord[]
  })
  const filtered = (data ?? []).filter((restaurant) => `${restaurant.name} ${restaurant.cuisine} ${restaurant.description}`.toLowerCase().includes(query.toLowerCase().trim()))

  return <section className="mx-auto max-w-6xl px-5 py-8 sm:px-8 sm:py-12">
    <div className="mb-8 flex flex-wrap items-end justify-between gap-5"><div><p className="font-mono text-[10px] uppercase tracking-[0.16em] text-primary">The real menu, not a guess</p><h1 className="mt-2 font-serif text-3xl font-semibold tracking-[-0.05em] sm:text-4xl">Discover something good.</h1><p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">Only published restaurants appear here. Availability and ingredients come from their connected menu.</p></div><label className="flex h-11 min-w-64 items-center gap-2 rounded-full border border-border bg-card px-4"><Search aria-hidden="true" className="size-4 text-muted-foreground" /><span className="sr-only">Search restaurants and cuisines</span><input value={query} onChange={(event) => setQuery(event.target.value)} className="min-w-0 flex-1 bg-transparent text-sm outline-none" placeholder="Search restaurant or cuisine" /></label></div>
    <div className="mb-7 flex flex-wrap items-center gap-2" aria-label="Filter restaurants by city">{['All cities', ...cities].map((item) => <button key={item} type="button" aria-pressed={(item === 'All cities' && !city) || item === city} onClick={() => setCity(item === 'All cities' ? '' : item)} className={`rounded-full border px-3 py-2 text-xs font-medium transition-colors ${(item === 'All cities' && !city) || item === city ? 'border-foreground bg-foreground text-background' : 'border-border hover:bg-secondary'}`}>{item}</button>)}</div>
    {isLoading ? <p role="status" className="py-16 text-center text-sm text-muted-foreground">Checking the connected restaurant catalog…</p> : error ? <p role="alert" className="rounded-xl border border-primary/30 bg-primary/5 p-4 text-sm">The restaurant catalog could not be loaded. Try again in a moment.</p> : filtered.length === 0 ? <EmptyState title={query || city ? 'No matching restaurants yet' : 'The table is waiting for a menu'} detail={query || city ? 'Try another search or city. Twiggy only shows restaurants that are currently published in the connected catalog.' : 'No partner restaurant catalog is connected yet. Twiggy will not invent menus or availability; published restaurants will appear here when the real catalog is ready.'} /> : <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{filtered.map((restaurant) => <Link key={restaurant.id} href={`/restaurants/${restaurant.id}`} className="group flex min-h-56 flex-col rounded-2xl border border-border bg-card p-5 transition-transform hover:-translate-y-1 hover:shadow-[var(--shadow-soft)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"><div className="flex items-start justify-between gap-3"><span className="rounded-full bg-secondary px-3 py-1 text-xs font-medium">{restaurant.cuisine}</span><span className={`rounded-full px-2.5 py-1 text-xs font-medium ${restaurant.is_open ? 'bg-[var(--success)]/10 text-[var(--success)]' : 'bg-secondary text-muted-foreground'}`}>{restaurant.is_open ? 'Open now' : 'Hours unavailable'}</span></div><h2 className="mt-5 font-serif text-xl font-semibold tracking-tight group-hover:text-primary">{restaurant.name}</h2><p className="mt-2 line-clamp-2 text-sm leading-relaxed text-muted-foreground">{restaurant.description || restaurant.address}</p><div className="mt-auto flex items-center justify-between gap-3 pt-5 text-xs text-muted-foreground"><span className="inline-flex items-center gap-1.5"><MapPin aria-hidden="true" className="size-3.5" />{restaurant.city}</span><span className="inline-flex items-center gap-1.5">{restaurant.rating !== null && <><Star aria-hidden="true" className="size-3.5 fill-current text-primary" />{restaurant.rating}</>}</span></div></Link>)}</div>}
  </section>
}

export function RestaurantPage({ restaurantId }: { restaurantId: string }) {
  const supabase = createClient()
  const { data: restaurant, isLoading } = useSWR(['restaurant', restaurantId], async ([, id]) => {
    const { data, error } = await createClient().from('restaurants').select('id, name, city, cuisine, description, address, rating, open_hours, is_open, is_published, price_band').eq('id', id).eq('is_published', true).maybeSingle()
    if (error) throw error
    return data as RestaurantRecord | null
  })
  const { data: dishes, error: dishError } = useSWR(restaurantId ? ['restaurant-dishes', restaurantId] : null, async ([, id]) => {
    const { data, error } = await supabase.from('dishes').select('id, restaurant_id, name, description, veg_type, jain_friendly, spice_level, allergens, allergens_complete, is_published, is_available, price_inr, prep_minutes').eq('restaurant_id', id).eq('is_published', true).eq('is_available', true).order('name')
    if (error) throw error
    return (data ?? []) as DishRecord[]
  })
  const { data: safetyProfile } = useSWR(['restaurant-safety-profile', restaurantId], async () => {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return null
    const { data, error } = await supabase.from('profiles').select('dietary_preference, allergens, budget_inr').eq('id', user.id).maybeSingle()
    if (error) throw error
    return data as FoodProfile | null
  })
  const [adding, setAdding] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const blockedItems = safetyProfile && dishes ? dishes.filter((dish) => Boolean(evaluateDishSafety(
    safetyProfile,
    { ...dish, is_published: true, is_available: true },
    { is_published: restaurant?.is_published === true, is_open: restaurant?.is_open ?? false },
  ))).length : 0

  async function addDish(dishId: string) {
    setAdding(dishId)
    setNotice('')
    const response = await fetch('/api/cart/items', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dishId, action: 'add' }) })
    const result = await response.json().catch(() => ({})) as { error?: string }
    setAdding(null)
    setNotice(response.ok ? 'Added to your cart.' : result.error ?? 'Could not add this dish. Check your food profile and try again.')
  }

  if (isLoading) return <p role="status" className="p-10 text-sm text-muted-foreground">Loading restaurant details…</p>
  if (!restaurant) return <EmptyState title="Restaurant not found" detail="This restaurant is not published in the connected catalog." />

  return <section className="mx-auto max-w-5xl px-5 py-8 sm:px-8 sm:py-12"><Link href="/discover" className="text-sm font-medium text-primary hover:underline">← Back to discovery</Link><div className="mt-6 flex flex-wrap items-start justify-between gap-5 rounded-3xl bg-foreground p-6 text-background sm:p-9"><div className="max-w-2xl"><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-background/65">{restaurant.cuisine} · {restaurant.city}</p><h1 className="mt-3 font-serif text-4xl font-semibold tracking-[-0.05em]">{restaurant.name}</h1><p className="mt-3 text-sm leading-relaxed text-background/75">{restaurant.description || restaurant.address}</p></div><div className="rounded-full border border-background/20 px-3 py-2 text-xs">{restaurant.is_open ? 'Open now' : 'Hours not verified'}</div></div>
    <div className="mt-8 flex flex-wrap items-end justify-between gap-3"><div><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary">Available dishes</p><h2 className="mt-1 font-serif text-2xl font-semibold tracking-tight">From the live menu</h2></div>{restaurant.open_hours && <p className="text-xs text-muted-foreground">Hours: {restaurant.open_hours}</p>}</div>
    {notice && <p role="status" className="mt-4 rounded-xl border border-border bg-secondary/60 px-4 py-3 text-sm">{notice}</p>}
    {dishError && <p role="alert" className="mt-4 text-sm text-primary">Menu unavailable. Please try again later.</p>}
    {!dishes?.length && !dishError ? <EmptyState title="No dishes are available right now" detail="The restaurant has not published available dishes in the connected catalog." /> : <div className="mt-5 grid gap-4 md:grid-cols-2">{dishes?.map((dish) => <article key={dish.id} className="flex flex-col rounded-2xl border border-border bg-card p-5"><div className="flex items-start justify-between gap-4"><div><h3 className="font-serif text-lg font-semibold">{dish.name}</h3><p className="mt-1 text-sm leading-relaxed text-muted-foreground">{dish.description}</p></div><p className="shrink-0 font-semibold">{formatRupees(dish.price_inr)}</p></div><div className="mt-4 flex flex-wrap items-center gap-2"><DietaryBadge type={dish.veg_type} jainFriendly={dish.jain_friendly} /><EtaIndicator minutes={dish.prep_minutes} /></div><div className="mt-3"><AllergenWarning allergens={dish.allergens} complete={dish.allergens_complete} /></div><button type="button" disabled={adding === dish.id} onClick={() => addDish(dish.id)} className="mt-5 h-10 rounded-full border border-foreground px-4 text-sm font-semibold transition-colors hover:bg-foreground hover:text-background disabled:opacity-60">{adding === dish.id ? 'Adding…' : 'Add to cart'}</button></article>)}</div>}
    <div className="mt-8"><SafetyShield profileReady={Boolean(safetyProfile?.dietary_preference && Array.isArray(safetyProfile.allergens))} blockedItems={blockedItems} /></div></section>
}
