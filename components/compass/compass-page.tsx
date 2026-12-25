'use client'

import Link from 'next/link'
import { useState } from 'react'
import useSWR from 'swr'
import {
  ArrowRight,
  CheckCircle2,
  Clock3,
  Compass,
  Flame,
  Heart,
  IndianRupee,
  LoaderCircle,
  Plus,
  Sparkles,
  Star,
} from 'lucide-react'
import { DietaryBadge, EmptyState, SafetyShield } from '@/components/food-ui'
import { formatRupees } from '@/lib/db-types'
import type { CompassCollection, CompassCollectionId, CompassDishResult, TimeContext } from '@/lib/personalization/craving-compass'
import type { TasteMemorySummary } from '@/lib/personalization/taste-memory'

type CompassPayload = {
  ok: true
  ready: boolean
  reason?: string
  generatedAt: string
  formula: string
  time: TimeContext
  tasteMemory: {
    enabled: boolean
    orderCount: number
    summary: TasteMemorySummary | null
    favorites: string[]
  }
  collections: CompassCollection[]
  favourites: CompassDishResult[]
  eligibleCount: number
}

async function fetchCompass(): Promise<CompassPayload | null> {
  const response = await fetch('/api/discover/compass', { cache: 'no-store' })
  if (response.status === 401) return null
  const payload = await response.json().catch(() => ({}))
  if (!response.ok || payload?.ok !== true) throw new Error(payload?.error ?? 'Could not build your Craving Compass right now.')
  return payload as CompassPayload
}

const FACTOR_LABELS: Array<{ key: keyof CompassDishResult['factors']; label: string }> = [
  { key: 'cuisineRelevance', label: 'Cuisine relevance' },
  { key: 'spicePreference', label: 'Spice preference' },
  { key: 'budgetFit', label: 'Budget fit' },
  { key: 'deliveryEta', label: 'Delivery ETA' },
  { key: 'restaurantRating', label: 'Restaurant rating' },
  { key: 'previousPreference', label: 'Previous orders' },
  { key: 'timeOfDay', label: 'Time of day' },
]

function SpiceMeter({ level }: { level: number }) {
  return (
    <span className="inline-flex items-center gap-1 text-muted-foreground" title={`Spice level ${level} of 5`}>
      <Flame aria-hidden="true" className="size-3.5" />
      <span className="font-mono text-[11px]">{level}/5</span>
    </span>
  )
}

function DishCard({
  dish,
  onFavorite,
  onAdd,
  favoriteBusy,
  addBusy,
}: {
  dish: CompassDishResult
  onFavorite: (dish: CompassDishResult) => void
  onAdd: (dish: CompassDishResult) => void
  favoriteBusy: boolean
  addBusy: boolean
}) {
  return (
    <article className="flex flex-col rounded-2xl border border-border bg-card p-5 transition-shadow hover:shadow-[var(--shadow-soft)]">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-balance font-serif text-lg font-semibold leading-snug tracking-tight">{dish.name}</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            {dish.restaurant.name} · {dish.restaurant.cuisine}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <p className="text-sm font-semibold">{formatRupees(dish.price_inr)}</p>
          <button
            type="button"
            onClick={() => onFavorite(dish)}
            disabled={favoriteBusy}
            aria-pressed={dish.favourite}
            aria-label={dish.favourite ? `Remove ${dish.name} from favourites` : `Save ${dish.name} to favourites`}
            className={`grid size-8 place-items-center rounded-full border transition-colors disabled:opacity-45 ${dish.favourite ? 'border-primary bg-primary text-primary-foreground' : 'border-border hover:bg-secondary'}`}
          >
            <Heart aria-hidden="true" className={`size-3.5 ${dish.favourite ? 'fill-current' : ''}`} />
          </button>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
        <DietaryBadge type={dish.veg_type} jainFriendly={dish.jain_friendly} />
        <span className="inline-flex items-center gap-1"><Star aria-hidden="true" className="size-3.5" />{dish.restaurant.rating != null ? dish.restaurant.rating.toFixed(1) : '—'}</span>
        <span className="inline-flex items-center gap-1"><Clock3 aria-hidden="true" className="size-3.5" />{dish.eta_minutes} min</span>
        <SpiceMeter level={dish.spice_level} />
      </div>

      {dish.explanations.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Why this was recommended">
          {dish.explanations.slice(0, 4).map((reason) => (
            <li key={reason} className="inline-flex items-center gap-1 rounded-full bg-secondary px-2.5 py-1 text-[11px] font-medium text-foreground/90">
              <CheckCircle2 aria-hidden="true" className="size-3 text-[var(--success)]" />
              {reason}
            </li>
          ))}
        </ul>
      )}

      <details className="group mt-3 text-xs">
        <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 text-muted-foreground hover:text-foreground">
          <Compass aria-hidden="true" className="size-3.5" />
          Why this match · <span className="font-semibold text-foreground">{dish.score.toFixed(1)}/100</span>
        </summary>
        <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 rounded-xl border border-border bg-background/60 p-3">
          {FACTOR_LABELS.map((factor) => (
            <div key={factor.key} className="flex items-center justify-between gap-2">
              <dt className="text-muted-foreground">{factor.label}</dt>
              <dd className="font-mono text-[11px]">{dish.factors[factor.key].toFixed(1)}</dd>
            </div>
          ))}
        </dl>
      </details>

      <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">
        <button
          type="button"
          onClick={() => onAdd(dish)}
          disabled={addBusy}
          className="inline-flex h-10 items-center gap-1.5 rounded-full bg-foreground px-4 text-xs font-semibold text-background transition-colors hover:opacity-90 disabled:opacity-45"
        >
          {addBusy ? <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" /> : <Plus aria-hidden="true" className="size-3.5" />}
          Add to basket
        </button>
        <Link href={`/restaurants/${dish.restaurant.id}`} className="inline-flex h-10 items-center gap-1.5 rounded-full border border-border px-4 text-xs font-semibold hover:bg-secondary">
          View restaurant <ArrowRight aria-hidden="true" className="size-3.5" />
        </Link>
      </div>
    </article>
  )
}

export function CompassPage() {
  const { data, error, isLoading, mutate } = useSWR<CompassPayload | null>('craving-compass', fetchCompass, { revalidateOnFocus: true })
  const [activeCollection, setActiveCollection] = useState<CompassCollectionId | null>(null)
  const [notice, setNotice] = useState('')
  const [actionError, setActionError] = useState('')
  const [favoriteBusy, setFavoriteBusy] = useState<string | null>(null)
  const [addBusy, setAddBusy] = useState<string | null>(null)

  if (isLoading) return <p role="status" className="p-8 text-sm text-muted-foreground">Reading your profile and the live menu…</p>
  if (data === null) {
    return (
      <EmptyState
        title="Sign in to open Craving Compass"
        detail="Recommendations use your saved food profile, completed orders and favourites, so they stay private to your account."
        action={<Link href="/login?next=/compass" className="rounded-full bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">Sign in</Link>}
      />
    )
  }
  if (error || !data) {
    return <p role="alert" className="p-8 text-sm text-primary">{error instanceof Error ? error.message : 'Could not build your Craving Compass right now.'}</p>
  }

  async function toggleFavorite(dish: CompassDishResult) {
    if (favoriteBusy) return
    setFavoriteBusy(dish.id)
    setActionError('')
    try {
      const response = await fetch('/api/favorites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dishId: dish.id, favorite: !dish.favourite }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok || payload?.ok !== true) throw new Error(payload?.error ?? 'Could not update favourites.')
      await mutate()
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : 'Could not update favourites.')
    } finally {
      setFavoriteBusy(null)
    }
  }

  async function addToBasket(dish: CompassDishResult) {
    if (addBusy) return
    setAddBusy(dish.id)
    setActionError('')
    setNotice('')
    try {
      const response = await fetch('/api/cart/items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dishId: dish.id, action: 'add', quantity: 1 }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok || payload?.ok !== true) throw new Error(payload?.error ?? 'Could not add this dish. Check your basket or food profile.')
      setNotice(`${dish.name} added to your basket. Review it in Genie before ordering.`)
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : 'Could not add this dish.')
    } finally {
      setAddBusy(null)
    }
  }

  const collections = data.collections
  const selected = collections.find((collection) => collection.id === activeCollection) ?? collections[0] ?? null

  return (
    <section className="mx-auto max-w-6xl px-5 py-8 sm:px-8 sm:py-12">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl">
          <p className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.16em] text-primary">
            <Sparkles aria-hidden="true" className="size-3" /> Craving Compass
          </p>
          <h1 className="mt-2 text-balance font-serif text-3xl font-semibold tracking-[-0.05em] sm:text-4xl">Food that fits you, right now.</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            Every dish here passed a hard safety filter first — your saved diet, every saved allergen, your city, open restaurants and your budget. Then a documented, deterministic formula ranked what is left.
          </p>
        </div>
        <Link href="/taste-memory" className="inline-flex h-10 items-center gap-2 rounded-full border border-border px-4 text-xs font-semibold hover:bg-secondary">
          <Heart aria-hidden="true" className="size-3.5" /> Taste Memory
        </Link>
      </div>

      <div className="mt-6 grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Local time · {data.time.city ?? 'your city'}</p>
          <p className="mt-1.5 font-serif text-xl font-semibold tracking-tight">{data.time.localTime}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{data.time.timezone} · best for {data.time.mealLabel}</p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Eligible right now</p>
          <p className="mt-1.5 font-serif text-xl font-semibold tracking-tight">{data.eligibleCount} dishes</p>
          <p className="mt-0.5 text-xs text-muted-foreground">Safety filters run before any score is calculated</p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Taste Memory</p>
          <p className="mt-1.5 font-serif text-xl font-semibold tracking-tight">
            {data.tasteMemory.enabled ? (data.tasteMemory.orderCount ? `${data.tasteMemory.orderCount} completed order${data.tasteMemory.orderCount === 1 ? '' : 's'}` : 'Learning from your first order') : 'Turned off'}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {data.tasteMemory.enabled ? 'Only completed orders are learned from' : 'Your order history is not used in ranking'}
          </p>
        </div>
      </div>

      <div className="mt-6">
        <SafetyShield compact profileReady blockedItems={0} />
      </div>

      {!data.ready ? (
        <EmptyState
          title="A few details first"
          detail={data.reason ?? 'Complete your food profile before using Craving Compass.'}
          action={<Link href="/onboarding" className="rounded-full bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">Set food preferences</Link>}
        />
      ) : (
        <>
          {notice && <p role="status" className="mt-5 rounded-xl border border-border bg-secondary/60 px-4 py-3 text-sm">{notice}</p>}
          {actionError && <p role="alert" className="mt-5 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-sm text-primary">{actionError}</p>}

          {data.favourites.length > 0 && (
            <div className="mt-8">
              <div className="flex items-end justify-between gap-3">
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary">Saved by you</p>
                  <h2 className="mt-1 font-serif text-2xl font-semibold tracking-tight">Favourites</h2>
                </div>
              </div>
              <div className="mt-4 grid gap-4 md:grid-cols-2">
                {data.favourites.slice(0, 4).map((dish) => (
                  <DishCard
                    key={`fav-${dish.id}`}
                    dish={dish}
                    onFavorite={(item) => void toggleFavorite(item)}
                    onAdd={(item) => void addToBasket(item)}
                    favoriteBusy={favoriteBusy === dish.id}
                    addBusy={addBusy === dish.id}
                  />
                ))}
              </div>
            </div>
          )}

          <div className="mt-9">
            <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary">Discovery collections</p>
            <h2 className="mt-1 font-serif text-2xl font-semibold tracking-tight">Where to start</h2>
            <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="Discovery collections">
              {collections.map((collection) => {
                const active = selected?.id === collection.id
                return (
                  <button
                    key={collection.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveCollection(collection.id)}
                    className={`rounded-full border px-3.5 py-2 text-xs font-medium transition-colors ${active ? 'border-foreground bg-foreground text-background' : 'border-border hover:bg-secondary'}`}
                  >
                    {collection.title}
                    <span className="ml-1.5 font-mono text-[10px] opacity-70">{collection.dishes.length}</span>
                  </button>
                )
              })}
            </div>

            {selected && (
              <div className="mt-5" role="tabpanel" aria-label={selected.title}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="font-serif text-xl font-semibold tracking-tight">{selected.title}</h3>
                  <p className="text-xs text-muted-foreground">{selected.subtitle}</p>
                </div>
                {selected.dishes.length === 0 ? (
                  <div className="mt-4 rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
                    {selected.id === 'your-usuals'
                      ? 'Complete an order and the dishes and restaurants you enjoyed will appear here. No history is invented.'
                      : 'No eligible dishes match this collection with your current profile right now.'}
                  </div>
                ) : (
                  <div className="mt-4 grid gap-4 md:grid-cols-2">
                    {selected.dishes.map((dish) => (
                      <DishCard
                        key={dish.id}
                        dish={dish}
                        onFavorite={(item) => void toggleFavorite(item)}
                        onAdd={(item) => void addToBasket(item)}
                        favoriteBusy={favoriteBusy === dish.id}
                        addBusy={addBusy === dish.id}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <p className="mt-8 flex items-start gap-2 rounded-2xl border border-border bg-secondary/40 p-4 text-xs leading-relaxed text-muted-foreground">
            <IndianRupee aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            <span>
              Ranking formula: <span className="font-mono text-[11px] text-foreground/80">{data.formula}</span>. Weather data is not connected, so no weather claims are made. Allergen tags are catalogue declarations and cannot verify kitchen cross-contact.
            </span>
          </p>
        </>
      )}
    </section>
  )
}
