'use client'

import Link from 'next/link'
import { useState } from 'react'
import useSWR from 'swr'
import { Brain, CheckCircle2, Clock3, Flame, IndianRupee, LoaderCircle, ShieldCheck, Trash2, UtensilsCrossed } from 'lucide-react'
import { EmptyState } from '@/components/food-ui'
import type { TasteMemorySummary } from '@/lib/personalization/taste-memory'

type TasteMemoryPayload = {
  ok: true
  enabled: boolean
  clearedBefore: string | null
  summary: TasteMemorySummary | null
  favoriteDishIds: string[]
  favoriteDishNames: string[]
}

async function fetchTasteMemory(): Promise<TasteMemoryPayload | null> {
  const response = await fetch('/api/taste-memory', { cache: 'no-store' })
  if (response.status === 401) return null
  const payload = await response.json().catch(() => ({}))
  if (!response.ok || payload?.ok !== true) throw new Error(payload?.error ?? 'Could not load your Taste Memory right now.')
  return payload as TasteMemoryPayload
}

function rupees(value: number) {
  return `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(value)}`
}

function formatDate(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}

export function TasteMemoryPage() {
  const { data, error, isLoading, mutate } = useSWR<TasteMemoryPayload | null>('taste-memory', fetchTasteMemory, { revalidateOnFocus: true })
  const [busy, setBusy] = useState<'toggle' | 'clear' | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const [notice, setNotice] = useState('')
  const [actionError, setActionError] = useState('')

  if (isLoading) return <p role="status" className="p-8 text-sm text-muted-foreground">Opening your Taste Memory…</p>
  if (data === null) {
    return (
      <EmptyState
        title="Sign in to inspect Taste Memory"
        detail="Taste Memory is learned only from your own completed orders and stays private to your account."
        action={<Link href="/login?next=/taste-memory" className="rounded-full bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">Sign in</Link>}
      />
    )
  }
  if (error || !data) {
    return <p role="alert" className="p-8 text-sm text-primary">{error instanceof Error ? error.message : 'Could not load your Taste Memory right now.'}</p>
  }

  async function toggleEnabled() {
    if (!data || busy) return
    setBusy('toggle')
    setNotice('')
    setActionError('')
    try {
      const response = await fetch('/api/taste-memory', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !data.enabled }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok || payload?.ok !== true) throw new Error(payload?.error ?? 'Could not update Taste Memory.')
      setNotice(!data.enabled ? 'Taste Memory is on again. Recommendations will use your completed orders.' : 'Taste Memory is off. Your order history is no longer used for recommendations or Genie context.')
      await mutate()
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : 'Could not update Taste Memory.')
    } finally {
      setBusy(null)
    }
  }

  async function clearMemory() {
    if (busy) return
    setBusy('clear')
    setNotice('')
    setActionError('')
    try {
      const response = await fetch('/api/taste-memory', { method: 'DELETE' })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok || payload?.ok !== true) throw new Error(payload?.error ?? 'Could not clear Taste Memory.')
      setConfirmClear(false)
      setNotice('Taste Memory was cleared. Earlier orders will not be used; only orders completed after this moment will be learned from.')
      await mutate()
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : 'Could not clear Taste Memory.')
    } finally {
      setBusy(null)
    }
  }

  const summary = data.summary
  const hasMemory = Boolean(data.enabled && summary && summary.orderCount > 0)

  return (
    <section className="mx-auto max-w-5xl px-5 py-8 sm:px-8 sm:py-12">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl">
          <p className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.16em] text-primary">
            <Brain aria-hidden="true" className="size-3" /> Taste Memory
          </p>
          <h1 className="mt-2 text-balance font-serif text-3xl font-semibold tracking-[-0.05em] sm:text-4xl">What Twiggy remembers about your food.</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            Taste Memory is built only from your own completed (delivered) orders. You can inspect it here, switch it off or clear it at any time. It never infers anything beyond food facts — dishes, restaurants, cuisines, spice and typical spend — and it can never loosen your saved diet or allergen restrictions.
          </p>
        </div>
        <Link href="/compass" className="inline-flex h-10 items-center gap-2 rounded-full border border-border px-4 text-xs font-semibold hover:bg-secondary">
          Open Craving Compass
        </Link>
      </div>

      {notice && <p role="status" className="mt-5 rounded-xl border border-border bg-secondary/60 px-4 py-3 text-sm">{notice}</p>}
      {actionError && <p role="alert" className="mt-5 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-sm text-primary">{actionError}</p>}

      <div className="mt-6 grid gap-4 md:grid-cols-[minmax(0,1fr)_260px]">
        <div className="rounded-2xl border border-border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-semibold">Memory status</h2>
            <span className={`rounded-full px-3 py-1 text-xs font-medium ${data.enabled ? 'bg-[var(--success)]/10 text-[var(--success)]' : 'bg-secondary text-muted-foreground'}`}>
              {data.enabled ? 'On — learning from completed orders' : 'Off — order history ignored'}
            </span>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            {data.enabled
              ? 'Completed orders after your last clear are summarised into the food facts below. Incomplete or cancelled orders are never used.'
              : 'Taste Memory is disabled. Your order history and learned preferences are not used by Craving Compass or the Genie agent. Explicitly saved favourites remain available.'}
          </p>
          {data.clearedBefore && (
            <p className="mt-2 text-xs text-muted-foreground">Memory cleared on {formatDate(data.clearedBefore)} — only orders completed after that are considered.</p>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void toggleEnabled()}
              disabled={busy !== null}
              aria-pressed={data.enabled}
              className="inline-flex h-10 items-center gap-2 rounded-full bg-foreground px-4 text-xs font-semibold text-background hover:opacity-90 disabled:opacity-45"
            >
              {busy === 'toggle' && <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" />}
              {data.enabled ? 'Disable Taste Memory' : 'Enable Taste Memory'}
            </button>
            {!confirmClear ? (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                disabled={busy !== null}
                className="inline-flex h-10 items-center gap-2 rounded-full border border-primary px-4 text-xs font-semibold text-primary hover:bg-primary/5 disabled:opacity-45"
              >
                <Trash2 aria-hidden="true" className="size-3.5" /> Clear memory
              </button>
            ) : (
              <span className="inline-flex flex-wrap items-center gap-2 rounded-full border border-primary/40 bg-primary/5 py-1 pl-3 pr-1 text-xs">
                Clear all learned preferences?
                <button type="button" onClick={() => void clearMemory()} disabled={busy !== null} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-3 text-xs font-semibold text-primary-foreground disabled:opacity-45">
                  {busy === 'clear' && <LoaderCircle aria-hidden="true" className="size-3 animate-spin" />} Clear
                </button>
                <button type="button" onClick={() => setConfirmClear(false)} disabled={busy !== null} className="inline-flex h-8 items-center rounded-full border border-border bg-background px-3 text-xs font-semibold">Cancel</button>
              </span>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-secondary/40 p-5">
          <p className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
            <ShieldCheck aria-hidden="true" className="size-3.5 text-[var(--success)]" /> Guardrails
          </p>
          <ul className="mt-3 flex flex-col gap-2 text-xs leading-relaxed text-muted-foreground">
            <li>Saved diet and allergen rules are applied first and cannot be overridden by memory.</li>
            <li>No sensitive traits are inferred from food choices.</li>
            <li>Favourites: {data.favoriteDishNames.length ? `${data.favoriteDishNames.length} saved` : 'none saved yet'}.</li>
          </ul>
        </div>
      </div>

      {!data.enabled ? (
        <div className="mt-6 rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          Taste Memory is switched off, so no learned summary is shown or used. Enable it whenever you want recommendations informed by your completed orders.
        </div>
      ) : !hasMemory || !summary ? (
        <div className="mt-6 rounded-2xl border border-dashed border-border p-8 text-center">
          <p className="font-serif text-xl font-semibold tracking-tight">Nothing learned yet</p>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">
            Taste Memory only learns from completed orders. Once an order is delivered, the dishes and restaurants you chose will be summarised here — nothing is invented beforehand.
          </p>
          <Link href="/compass" className="mt-4 inline-block rounded-full border border-border px-4 py-2.5 text-sm font-semibold hover:bg-secondary">Browse Craving Compass</Link>
        </div>
      ) : (
        <>
          <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-border bg-card p-4">
              <p className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground"><UtensilsCrossed aria-hidden="true" className="size-3.5" /> Completed orders</p>
              <p className="mt-1.5 font-serif text-2xl font-semibold tracking-tight">{summary.orderCount}</p>
              {summary.lastOrderedAt && <p className="mt-0.5 text-xs text-muted-foreground">Last: {formatDate(summary.lastOrderedAt)}</p>}
            </div>
            <div className="rounded-2xl border border-border bg-card p-4">
              <p className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground"><Flame aria-hidden="true" className="size-3.5" /> Spice preference</p>
              <p className="mt-1.5 font-serif text-2xl font-semibold tracking-tight">{summary.preferredSpice != null ? `${summary.preferredSpice}/5` : '—'}</p>
              <p className="mt-0.5 text-xs capitalize text-muted-foreground">{summary.spiceLabel ? `${summary.spiceLabel} leaning` : 'Not enough data yet'}</p>
            </div>
            <div className="rounded-2xl border border-border bg-card p-4">
              <p className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground"><IndianRupee aria-hidden="true" className="size-3.5" /> Typical spend</p>
              <p className="mt-1.5 font-serif text-2xl font-semibold tracking-tight">{summary.typicalSpend ? rupees(summary.typicalSpend.median_inr) : '—'}</p>
              {summary.typicalSpend && <p className="mt-0.5 text-xs text-muted-foreground">Median · usual range {rupees(summary.typicalSpend.min_inr)}–{rupees(summary.typicalSpend.max_inr)}</p>}
            </div>
            <div className="rounded-2xl border border-border bg-card p-4">
              <p className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground"><CheckCircle2 aria-hidden="true" className="size-3.5" /> Saved favourites</p>
              <p className="mt-1.5 font-serif text-2xl font-semibold tracking-tight">{data.favoriteDishNames.length}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">Explicit saves, kept separate from learning</p>
            </div>
          </div>

          <div className="mt-6 grid gap-5 lg:grid-cols-3">
            <div className="rounded-2xl border border-border bg-card p-5">
              <h2 className="font-semibold">Frequently ordered dishes</h2>
              {summary.topDishes.length ? (
                <ol className="mt-4 flex flex-col gap-3">
                  {summary.topDishes.map((dish, index) => (
                    <li key={`${dish.dish_id}-${dish.dish_name}`} className="flex items-start justify-between gap-3 text-sm">
                      <span><span className="font-mono text-[11px] text-muted-foreground">{index + 1}.</span> {dish.dish_name}</span>
                      <span className="shrink-0 text-right text-xs text-muted-foreground">{dish.quantity} ordered<br />{dish.orders} order{dish.orders === 1 ? '' : 's'}</span>
                    </li>
                  ))}
                </ol>
              ) : <p className="mt-3 text-sm text-muted-foreground">No dishes recorded yet.</p>}
            </div>
            <div className="rounded-2xl border border-border bg-card p-5">
              <h2 className="font-semibold">Restaurants you return to</h2>
              {summary.topRestaurants.length ? (
                <ol className="mt-4 flex flex-col gap-3">
                  {summary.topRestaurants.slice(0, 5).map((restaurant) => (
                    <li key={restaurant.restaurant_id} className="flex items-start justify-between gap-3 text-sm">
                      <span>{restaurant.restaurant_name}<span className="block text-xs text-muted-foreground">{restaurant.cuisine ?? 'Cuisine not listed'}</span></span>
                      <span className="shrink-0 text-xs text-muted-foreground">{restaurant.orders} order{restaurant.orders === 1 ? '' : 's'}</span>
                    </li>
                  ))}
                </ol>
              ) : <p className="mt-3 text-sm text-muted-foreground">No restaurants recorded yet.</p>}
            </div>
            <div className="rounded-2xl border border-border bg-card p-5">
              <h2 className="font-semibold">Cuisine mix</h2>
              {summary.cuisines.length ? (
                <ul className="mt-4 flex flex-col gap-3">
                  {summary.cuisines.slice(0, 6).map((cuisine) => (
                    <li key={cuisine.cuisine} className="text-sm">
                      <div className="flex justify-between gap-3"><span>{cuisine.cuisine}</span><span className="font-mono text-[11px] text-muted-foreground">{Math.round(cuisine.share * 100)}%</span></div>
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-secondary" aria-hidden="true">
                        <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(4, Math.round(cuisine.share * 100))}%` }} />
                      </div>
                    </li>
                  ))}
                </ul>
              ) : <p className="mt-3 text-sm text-muted-foreground">No cuisine data yet.</p>}
              <p className="mt-4 flex items-center gap-1.5 text-[11px] text-muted-foreground"><Clock3 aria-hidden="true" className="size-3.5" /> Computed from completed orders only</p>
            </div>
          </div>

          {data.favoriteDishNames.length > 0 && (
            <div className="mt-6 rounded-2xl border border-border bg-card p-5">
              <h2 className="font-semibold">Saved favourites</h2>
              <div className="mt-3 flex flex-wrap gap-2">
                {data.favoriteDishNames.map((name) => (
                  <span key={name} className="rounded-full bg-secondary px-3 py-1.5 text-xs font-medium">{name}</span>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  )
}
